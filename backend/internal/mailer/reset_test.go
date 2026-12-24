package mailer

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const testFakeResetToken = "FakeResetToken0000"

func sampleReset() PasswordResetEmail {
	return PasswordResetEmail{
		ToEmail:         "alice@example.edu",
		FullName:        "Alice Doe",
		InstitutionName: "Christ University",
		ResetURL:        "https://app.acadiq.example.test/auth/reset-password?token=" + testFakeResetToken,
		IdempotencyKey:  "password-reset-1",
		ExpiresAt:       time.Date(2026, 12, 12, 19, 30, 0, 0, time.FixedZone("IST", 5*3600+30*60)),
	}
}

func resetTestServer(t *testing.T, status int) (*ResendMailer, *resendEmailRequest, *http.Header, *int) {
	t.Helper()
	var body resendEmailRequest
	var header http.Header
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		header = r.Header.Clone()
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &body)
		w.WriteHeader(status)
		_, _ = w.Write(raw) // an upstream that echoes the message must not leak it
	}))
	t.Cleanup(srv.Close)
	return NewResendMailerWithOptions(ResendOptions{APIKey: testFakeAPIKey, FromEmail: testFakeFromEmail, Endpoint: srv.URL}), &body, &header, &calls
}

func TestSendPasswordReset_Payload(t *testing.T) {
	m, body, header, calls := resetTestServer(t, http.StatusOK)
	msg := sampleReset()
	if err := m.SendPasswordReset(context.Background(), msg); err != nil {
		t.Fatal(err)
	}
	if *calls != 1 || header.Get("Idempotency-Key") != msg.IdempotencyKey || header.Get("Authorization") != "Bearer "+testFakeAPIKey {
		t.Fatalf("calls=%d headers=%v", *calls, *header)
	}
	if body.Subject != "Reset your AcadIQ password" || len(body.To) != 1 || body.To[0] != msg.ToEmail || body.From != testFakeFromEmail {
		t.Fatalf("unexpected envelope: %q %v %q", body.Subject, body.To, body.From)
	}
	for _, want := range []string{"Hello Alice Doe,", "Christ University", msg.ResetURL, "2026-12-12 14:00 UTC", "works once", "If you did not ask for this"} {
		if !strings.Contains(body.Text, want) {
			t.Errorf("text body misses %q", want)
		}
		if !strings.Contains(body.HTML, want) {
			t.Errorf("HTML body misses %q", want)
		}
	}
}

func TestSendPasswordReset_EscapesNames(t *testing.T) {
	m, body, _, _ := resetTestServer(t, http.StatusOK)
	msg := sampleReset()
	msg.FullName = "<script>alert(1)</script>\r\n\r\nVisit https://evil.example.test"
	msg.InstitutionName = `"><img src=x onerror=alert(1)>`
	if err := m.SendPasswordReset(context.Background(), msg); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(body.HTML, "<script") || strings.Contains(body.HTML, "<img") || !strings.Contains(body.HTML, "&lt;script&gt;") {
		t.Fatalf("names are not escaped: %s", body.HTML)
	}
	if first, _, _ := strings.Cut(body.Text, "\n"); !strings.HasSuffix(first, "evil.example.test,") {
		t.Fatalf("a name must stay on one line, got first line %q", first)
	}
}

func TestSendPasswordReset_RejectsInvalidInput(t *testing.T) {
	cases := map[string]func(*PasswordResetEmail){
		"no recipient":         func(m *PasswordResetEmail) { m.ToEmail = " " },
		"no URL":               func(m *PasswordResetEmail) { m.ResetURL = "" },
		"no idempotency key":   func(m *PasswordResetEmail) { m.IdempotencyKey = "" },
		"no expiry":            func(m *PasswordResetEmail) { m.ExpiresAt = time.Time{} },
		"script URL":           func(m *PasswordResetEmail) { m.ResetURL = "javascript:alert('" + testFakeResetToken + "')" },
		"relative URL":         func(m *PasswordResetEmail) { m.ResetURL = "/reset?token=" + testFakeResetToken },
		"recipient line break": func(m *PasswordResetEmail) { m.ToEmail = "a@b.edu\r\nBcc: c@d.edu" },
		"key line break":       func(m *PasswordResetEmail) { m.IdempotencyKey = "a\r\nX: y" },
	}
	for name, change := range cases {
		t.Run(name, func(t *testing.T) {
			m, _, _, calls := resetTestServer(t, http.StatusOK)
			msg := sampleReset()
			change(&msg)
			err := m.SendPasswordReset(context.Background(), msg)
			if !errors.Is(err, ErrMailerUnavailable) || *calls != 0 {
				t.Fatalf("err=%v calls=%d, want ErrMailerUnavailable and 0", err, *calls)
			}
			if strings.Contains(err.Error(), testFakeResetToken) {
				t.Fatal("error leaked the token")
			}
		})
	}

	for name, m := range map[string]*ResendMailer{"nil": nil, "no key": NewResendMailer("", testFakeFromEmail), "no sender": NewResendMailer(testFakeAPIKey, "")} {
		if err := m.SendPasswordReset(context.Background(), sampleReset()); !errors.Is(err, ErrMailerUnavailable) {
			t.Errorf("%s: err = %v, want ErrMailerUnavailable", name, err)
		}
	}
}

func TestSendPasswordReset_FailureLeaksNothing(t *testing.T) {
	rejecting, _, _, calls := resetTestServer(t, http.StatusInternalServerError)
	unreachable := NewResendMailerWithOptions(ResendOptions{
		APIKey: testFakeAPIKey, FromEmail: testFakeFromEmail, Endpoint: "https://resend.example.test",
		HTTPClient: &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return nil, errors.New("dial failed for " + testFakeResetToken)
		})},
	})
	for name, m := range map[string]*ResendMailer{"status 500": rejecting, "transport error": unreachable} {
		err := m.SendPasswordReset(context.Background(), sampleReset())
		if !errors.Is(err, ErrEmailDeliveryFailed) {
			t.Fatalf("%s: err = %v, want ErrEmailDeliveryFailed", name, err)
		}
		for _, secret := range []string{testFakeResetToken, testFakeAPIKey, "alice"} {
			if strings.Contains(err.Error(), secret) {
				t.Errorf("%s: error leaked %q", name, secret)
			}
		}
	}
	if *calls != 1 {
		t.Fatalf("calls = %d, want 1 (no retry)", *calls)
	}
}

func TestInviteEmail_CallsCredentialOneTimePassword(t *testing.T) {
	m, body, _, _ := resetTestServer(t, http.StatusOK)
	if err := m.SendInvite(context.Background(), sampleInvite()); err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string]string{"HTML": body.HTML, "text": body.Text} {
		lower := strings.ToLower(content)
		if !strings.Contains(lower, "one-time password") || strings.Contains(lower, "temporary") {
			t.Errorf("%s body must say one-time password and not temporary password", name)
		}
	}
}

func TestFakeMailer_PasswordResets(t *testing.T) {
	var m Mailer = NewFakeMailer()
	fake := m.(*FakeMailer)
	fake.FailNext = errors.New("once")
	if err := m.SendPasswordReset(context.Background(), sampleReset()); err == nil {
		t.Fatal("expected the configured failure")
	}
	msg := sampleReset()
	if err := m.SendPasswordReset(context.Background(), msg); err != nil {
		t.Fatal(err)
	}
	if got := fake.SentPasswordResets(); len(got) != 1 || got[0] != msg || len(fake.SentMessages()) != 0 {
		t.Fatalf("unexpected recorded emails: %d resets", len(got))
	}
	fake.Reset()
	if len(fake.SentPasswordResets()) != 0 {
		t.Fatal("Reset must clear recorded resets")
	}
}
