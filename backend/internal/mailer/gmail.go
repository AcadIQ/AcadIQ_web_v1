package mailer

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"net/textproto"
	"strings"
	"time"
)

const (
	gmailHost = "smtp.gmail.com"
	// Port 587 upgrades to TLS with STARTTLS. Hosts such as Vercel block only port 25.
	gmailAddr    = gmailHost + ":587"
	gmailTimeout = 8 * time.Second
)

type gmailSender struct {
	user      string
	password  string
	addr      string
	tlsConfig *tls.Config
}

// NewGmailMailer sends the same emails through a Gmail account, signed in with an app
// password. It needs no domain, and Gmail limits how many emails it sends each day.
func NewGmailMailer(user, appPassword string) *ResendMailer {
	// Google shows app passwords in groups of four with spaces between them.
	return newGmailMailer(&gmailSender{
		user:      strings.TrimSpace(user),
		password:  strings.ReplaceAll(appPassword, " ", ""),
		addr:      gmailAddr,
		tlsConfig: &tls.Config{ServerName: gmailHost, MinVersion: tls.VersionTLS12},
	})
}

func newGmailMailer(s *gmailSender) *ResendMailer {
	return &ResendMailer{apiKey: s.password, fromEmail: s.user, gmail: s}
}

// send delivers one email. Like the Resend path, its errors never contain the message,
// the password or the server's reply text.
func (s *gmailSender) send(ctx context.Context, to, subject, htmlBody, textBody string) error {
	message, err := buildMessage(s.user, to, subject, htmlBody, textBody)
	if err != nil {
		return &DeliveryError{Reason: "build message"}
	}

	if ctx == nil {
		ctx = context.Background()
	}
	ctx, cancel := context.WithTimeout(ctx, gmailTimeout)
	defer cancel()

	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", s.addr)
	if err != nil {
		return &DeliveryError{Reason: "gmail: could not connect"}
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		return &DeliveryError{Reason: "gmail: could not connect"}
	}

	client, err := smtp.NewClient(conn, s.tlsConfig.ServerName)
	if err != nil {
		return &DeliveryError{Reason: "gmail: no greeting"}
	}
	defer client.Close()
	// Never send the password unless the connection has been encrypted.
	if err := client.StartTLS(s.tlsConfig); err != nil {
		return &DeliveryError{Reason: "gmail: could not secure the connection"}
	}
	if err := client.Auth(smtp.PlainAuth("", s.user, s.password, s.tlsConfig.ServerName)); err != nil {
		return &DeliveryError{Reason: "gmail: sign-in refused, check GMAIL_USER and GMAIL_APP_PASSWORD"}
	}
	if err := client.Mail(s.user); err != nil {
		return &DeliveryError{Reason: "gmail: sender refused"}
	}
	if err := client.Rcpt(to); err != nil {
		return &DeliveryError{Reason: "gmail: recipient refused"}
	}
	w, err := client.Data()
	if err != nil {
		return &DeliveryError{Reason: "gmail: message refused"}
	}
	if _, err := w.Write(message); err != nil {
		return &DeliveryError{Reason: "gmail: send failed"}
	}
	if err := w.Close(); err != nil {
		return &DeliveryError{Reason: "gmail: message refused"}
	}
	// The message is accepted at this point, so a failed goodbye is not a failed delivery.
	_ = client.Quit()
	return nil
}

// buildMessage writes an email with a plain-text and an HTML version of the same body.
func buildMessage(from, to, subject, htmlBody, textBody string) ([]byte, error) {
	recipient, err := mail.ParseAddress(to)
	if err != nil || recipient.Address != to {
		return nil, ErrEmailDeliveryFailed
	}

	var body bytes.Buffer
	parts := multipart.NewWriter(&body)
	// The last part is the one a mail program prefers.
	for _, part := range []struct{ kind, content string }{{"text/plain", textBody}, {"text/html", htmlBody}} {
		w, err := parts.CreatePart(textproto.MIMEHeader{
			"Content-Type":              {part.kind + "; charset=UTF-8"},
			"Content-Transfer-Encoding": {"quoted-printable"},
		})
		if err != nil {
			return nil, err
		}
		encoded := quotedprintable.NewWriter(w)
		if _, err := encoded.Write([]byte(part.content)); err != nil {
			return nil, err
		}
		if err := encoded.Close(); err != nil {
			return nil, err
		}
	}
	if err := parts.Close(); err != nil {
		return nil, err
	}

	var msg bytes.Buffer
	header := func(name, value string) { msg.WriteString(name + ": " + value + "\r\n") }
	header("From", (&mail.Address{Name: "AcadIQ", Address: from}).String())
	header("To", (&mail.Address{Address: to}).String())
	header("Subject", mime.QEncoding.Encode("UTF-8", subject))
	header("Date", time.Now().UTC().Format(time.RFC1123Z))
	header("Message-ID", "<"+rand.Text()+"@acadiq.mail>")
	header("MIME-Version", "1.0")
	header("Content-Type", `multipart/alternative; boundary="`+parts.Boundary()+`"`)
	msg.WriteString("\r\n")
	msg.Write(body.Bytes())
	return msg.Bytes(), nil
}
