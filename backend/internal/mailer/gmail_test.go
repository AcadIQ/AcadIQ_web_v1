package mailer

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net"
	"net/http/httptest"
	"net/mail"
	"net/textproto"
	"strings"
	"testing"
	"time"
)

type fakeSMTP struct {
	addr   string
	client *tls.Config
	got    chan []string // the commands, then the message
}

// startFakeSMTP serves one SMTP conversation, using the certificate of an httptest server.
func startFakeSMTP(t *testing.T, offerTLS bool, authReply string) fakeSMTP {
	t.Helper()
	web := httptest.NewTLSServer(nil)
	cert := web.TLS.Certificates[0]
	roots := x509.NewCertPool()
	roots.AddCert(web.Certificate())
	web.Close()

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	t.Cleanup(func() { listener.Close() })
	got := make(chan []string, 1)

	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
		var seen []string
		defer func() { got <- seen }()

		text := textproto.NewConn(conn)
		_ = text.PrintfLine("220 test")
		for {
			line, err := text.ReadLine()
			if err != nil {
				return
			}
			verb := strings.ToUpper(strings.Fields(line + " x")[0])
			seen = append(seen, verb)
			switch verb {
			case "EHLO":
				if offerTLS {
					_ = text.PrintfLine("250-test")
					_ = text.PrintfLine("250-STARTTLS")
				}
				_ = text.PrintfLine("250 AUTH PLAIN")
			case "STARTTLS":
				if !offerTLS {
					_ = text.PrintfLine("502 not supported")
					continue
				}
				_ = text.PrintfLine("220 go ahead")
				text = textproto.NewConn(tls.Server(conn, &tls.Config{Certificates: []tls.Certificate{cert}}))
			case "AUTH":
				_ = text.PrintfLine("%s", authReply)
			case "DATA":
				_ = text.PrintfLine("354 go ahead")
				data, _ := io.ReadAll(text.DotReader())
				seen = append(seen, string(data))
				_ = text.PrintfLine("250 queued")
			case "QUIT":
				_ = text.PrintfLine("221 bye")
				return
			default:
				_ = text.PrintfLine("250 ok")
			}
		}
	}()

	return fakeSMTP{
		addr:   listener.Addr().String(),
		client: &tls.Config{ServerName: "127.0.0.1", RootCAs: roots, MinVersion: tls.VersionTLS12},
		got:    got,
	}
}

func testGmail(server fakeSMTP) *ResendMailer {
	return newGmailMailer(&gmailSender{user: "sender@gmail.com", password: "apppassword", addr: server.addr, tlsConfig: server.client})
}

func testGmailInvite() InviteEmail {
	return InviteEmail{
		UserID: "u-1", InviteSeq: 1, ToEmail: "owner@example.edu", FullName: "Owner One",
		InstitutionName: "AcadIQ University", LoginURL: "https://app.example.edu/login",
		TempPassword: "Fake-Temp-Pass-0000", ExpiresAt: time.Now().Add(time.Hour),
	}
}

func TestGmailMailer_SendsBothBodiesAfterSigningIn(t *testing.T) {
	server := startFakeSMTP(t, true, "235 ok")

	if err := testGmail(server).SendInvite(context.Background(), testGmailInvite()); err != nil {
		t.Fatalf("SendInvite: %v", err)
	}

	seen := <-server.got
	if got := strings.Join(seen[:4], " "); got != "EHLO STARTTLS EHLO AUTH" {
		t.Fatalf("conversation began %q, want sign-in only after TLS", got)
	}
	var raw string
	for i, line := range seen {
		if line == "DATA" {
			raw = seen[i+1]
		}
	}
	message, err := mail.ReadMessage(bufio.NewReader(strings.NewReader(raw)))
	if err != nil {
		t.Fatalf("read message: %v", err)
	}
	if to := message.Header.Get("To"); to != "<owner@example.edu>" {
		t.Errorf("To = %q", to)
	}
	if subject := message.Header.Get("Subject"); subject != inviteEmailSubject {
		t.Errorf("Subject = %q", subject)
	}
	_, params, err := mime.ParseMediaType(message.Header.Get("Content-Type"))
	if err != nil {
		t.Fatalf("content type: %v", err)
	}
	parts := multipart.NewReader(message.Body, params["boundary"])
	for _, kind := range []string{"text/plain", "text/html"} {
		part, err := parts.NextPart() // decodes quoted-printable
		if err != nil {
			t.Fatalf("part %s: %v", kind, err)
		}
		body, _ := io.ReadAll(part)
		if !strings.HasPrefix(part.Header.Get("Content-Type"), kind) || !strings.Contains(string(body), "Fake-Temp-Pass-0000") {
			t.Errorf("%s part is wrong: %q", kind, part.Header.Get("Content-Type"))
		}
	}
}

func TestGmailMailer_Failures(t *testing.T) {
	cases := []struct {
		name     string
		offerTLS bool
		auth     string
		wantSent string
	}{
		{"never signs in without TLS", false, "235 ok", "EHLO STARTTLS"},
		{"wrong app password", true, "535 secret server text", "EHLO STARTTLS EHLO AUTH"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			server := startFakeSMTP(t, tc.offerTLS, tc.auth)

			err := testGmail(server).SendInvite(context.Background(), testGmailInvite())

			if !errors.Is(err, ErrEmailDeliveryFailed) {
				t.Fatalf("err = %v, want ErrEmailDeliveryFailed", err)
			}
			for _, secret := range []string{"apppassword", "Fake-Temp-Pass-0000", "secret server text"} {
				if strings.Contains(err.Error(), secret) {
					t.Fatalf("error leaked %q: %v", secret, err)
				}
			}
			if got := strings.Join(<-server.got, " "); !strings.HasPrefix(got, tc.wantSent) || strings.Contains(got, "DATA") {
				t.Fatalf("conversation = %q", got)
			}
		})
	}
}

func TestNewGmailMailer_RemovesSpacesFromAppPassword(t *testing.T) {
	got := NewGmailMailer(" a@gmail.com ", "abcd efgh ijkl mnop").gmail
	if got.password != "abcdefghijklmnop" || got.user != "a@gmail.com" {
		t.Fatalf("user=%q password length=%d", got.user, len(got.password))
	}
}
