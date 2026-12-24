package mailer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const (
	testFakeAPIKey       = "re_fake_test_key_0000"
	testFakeFromEmail    = "no-reply@acadiq.example.test"
	testFakeTempPassword = "Fake-Temp-Pass-0000"
	testFakeLoginURL     = "https://app.acadiq.example.test/login"
)

func sampleInvite() InviteEmail {
	ist := time.FixedZone("IST", 5*3600+30*60)
	expires := time.Date(2026, 12, 12, 19, 30, 0, 0, ist) // 14:00 UTC
	return InviteEmail{
		UserID:          "11111111-2222-3333-4444-555555555555",
		InviteSeq:       2,
		ToEmail:         "alice@example.edu",
		FullName:        "Alice Doe",
		InstitutionName: "Christ University",
		LoginURL:        testFakeLoginURL,
		TempPassword:    testFakeTempPassword,
		ExpiresAt:       expires,
	}
}

func TestResendMailer_SendInvite_SuccessAndPayload(t *testing.T) {
	t.Parallel()

	var (
		gotMethod         string
		gotAuth           string
		gotContentType    string
		gotIdempotencyKey string
		gotBody           resendEmailRequest
		requestCount      atomic.Int32
	)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestCount.Add(1)
		gotMethod = r.Method
		gotAuth = r.Header.Get("Authorization")
		gotContentType = r.Header.Get("Content-Type")
		gotIdempotencyKey = r.Header.Get("Idempotency-Key")

		raw, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatalf("read request body: %v", err)
		}
		if err := json.Unmarshal(raw, &gotBody); err != nil {
			t.Fatalf("unmarshal request body: %v", err)
		}

		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"id":"fake_msg_0001"}`))
	}))
	defer srv.Close()

	m := NewResendMailerWithOptions(ResendOptions{
		APIKey:    testFakeAPIKey,
		FromEmail: testFakeFromEmail,
		Endpoint:  srv.URL,
	})

	msg := sampleInvite()
	if err := m.SendInvite(context.Background(), msg); err != nil {
		t.Fatalf("SendInvite returned unexpected error: %v", err)
	}

	if requestCount.Load() != 1 {
		t.Fatalf("expected 1 HTTP request, got %d", requestCount.Load())
	}
	if gotMethod != http.MethodPost {
		t.Fatalf("expected POST, got %q", gotMethod)
	}
	if gotAuth != "Bearer "+testFakeAPIKey {
		t.Fatalf("unexpected Authorization header: %q", gotAuth)
	}
	if gotContentType != "application/json" {
		t.Fatalf("unexpected Content-Type header: %q", gotContentType)
	}
	wantIdem := "invite-11111111-2222-3333-4444-555555555555-2"
	if gotIdempotencyKey != wantIdem {
		t.Fatalf("expected Idempotency-Key %q, got %q", wantIdem, gotIdempotencyKey)
	}

	if gotBody.From != testFakeFromEmail {
		t.Fatalf("expected from %q, got %q", testFakeFromEmail, gotBody.From)
	}
	if len(gotBody.To) != 1 || gotBody.To[0] != msg.ToEmail {
		t.Fatalf("expected to [%q], got %#v", msg.ToEmail, gotBody.To)
	}
	if gotBody.Subject != "Your AcadIQ access is ready" {
		t.Fatalf("unexpected subject: %q", gotBody.Subject)
	}

	// Verify required copy in both HTML and plain text.
	wantSubstrings := []string{
		"Hello Alice Doe,",
		"Christ University",
		msg.LoginURL,
		msg.ToEmail,
		msg.TempPassword,
		"2026-12-12 14:00 UTC",
		"valid for 24 hours",
		"You will be asked to create a new password at first sign-in",
		"If you did not expect this email, ignore it and contact your administrator",
	}
	for _, want := range wantSubstrings {
		if !strings.Contains(gotBody.HTML, want) {
			t.Errorf("HTML body missing %q", want)
		}
		if !strings.Contains(gotBody.Text, want) {
			t.Errorf("text body missing %q", want)
		}
	}

	// Temp password must be inside monospace block (<pre> and <code>) in HTML.
	monospacePattern := regexp.MustCompile(`(?s)<pre[^>]*>\s*<code>` + regexp.QuoteMeta(msg.TempPassword) + `</code>\s*</pre>`)
	if !monospacePattern.MatchString(gotBody.HTML) {
		t.Errorf("HTML body missing temp password inside <pre><code> block")
	}

	// Zero tracking pixels / images / scripts.
	lowerHTML := strings.ToLower(gotBody.HTML)
	if strings.Contains(lowerHTML, "<img") {
		t.Errorf("HTML body must not contain <img> tags")
	}
	if strings.Contains(lowerHTML, "<script") {
		t.Errorf("HTML body must not contain <script> tags")
	}

	// Only LoginURL link allowed in HTML and text.
	hrefPattern := regexp.MustCompile(`(?i)href\s*=\s*"([^"]*)"`)
	hrefMatches := hrefPattern.FindAllStringSubmatch(gotBody.HTML, -1)
	if len(hrefMatches) != 1 || hrefMatches[0][1] != msg.LoginURL {
		t.Fatalf("expected exactly 1 href matching %q, got %#v", msg.LoginURL, hrefMatches)
	}
	urlPattern := regexp.MustCompile(`https?://[^\s<>"']+`)
	for _, found := range urlPattern.FindAllString(gotBody.HTML, -1) {
		if found != msg.LoginURL {
			t.Errorf("unexpected URL in HTML body: %q", found)
		}
	}
	for _, found := range urlPattern.FindAllString(gotBody.Text, -1) {
		if found != msg.LoginURL {
			t.Errorf("unexpected URL in text body: %q", found)
		}
	}
}

func TestResendMailer_HTMLEscapesXSSPayloads(t *testing.T) {
	t.Parallel()

	var gotBody resendEmailRequest
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &gotBody)
		w.WriteHeader(http.StatusAccepted)
	}))
	defer srv.Close()

	m := NewResendMailerWithOptions(ResendOptions{
		APIKey:    testFakeAPIKey,
		FromEmail: testFakeFromEmail,
		Endpoint:  srv.URL,
	})

	msg := sampleInvite()
	msg.FullName = `<script>alert(1)</script>`
	msg.InstitutionName = `<img src=x onerror=alert(1)>Test Org`

	if err := m.SendInvite(context.Background(), msg); err != nil {
		t.Fatalf("SendInvite failed: %v", err)
	}

	if !strings.Contains(gotBody.HTML, `&lt;script&gt;alert(1)&lt;/script&gt;`) {
		t.Errorf("expected escaped <script> payload in HTML, got: %s", gotBody.HTML)
	}
	if !strings.Contains(gotBody.HTML, `&lt;img src=x onerror=alert(1)&gt;Test Org`) {
		t.Errorf("expected escaped <img> payload in HTML, got: %s", gotBody.HTML)
	}
	lowerHTML := strings.ToLower(gotBody.HTML)
	if strings.Contains(lowerHTML, "<script") || strings.Contains(lowerHTML, "<img") {
		t.Errorf("raw HTML injection tags found in HTML body: %s", gotBody.HTML)
	}
}

func TestResendMailer_Non2xxZeroLeakAndNoRetry(t *testing.T) {
	t.Parallel()

	for _, status := range []int{http.StatusUnprocessableEntity, http.StatusInternalServerError} {
		status := status
		t.Run(fmt.Sprintf("status_%d", status), func(t *testing.T) {
			t.Parallel()

			var attempts atomic.Int32
			leakedUpstreamBody := fmt.Sprintf(
				`{"message":"bad request secret_body_marker api_key=%s temp=%s"}`,
				testFakeAPIKey, testFakeTempPassword,
			)

			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				attempts.Add(1)
				w.WriteHeader(status)
				_, _ = w.Write([]byte(leakedUpstreamBody))
			}))
			defer srv.Close()

			m := NewResendMailerWithOptions(ResendOptions{
				APIKey:    testFakeAPIKey,
				FromEmail: testFakeFromEmail,
				Endpoint:  srv.URL,
			})

			err := m.SendInvite(context.Background(), sampleInvite())
			if err == nil {
				t.Fatalf("expected error on status %d, got nil", status)
			}
			if !errors.Is(err, ErrEmailDeliveryFailed) {
				t.Fatalf("expected errors.Is(err, ErrEmailDeliveryFailed), got %v", err)
			}

			var deliveryErr *DeliveryError
			if !errors.As(err, &deliveryErr) || deliveryErr.StatusCode != status {
				t.Fatalf("expected *DeliveryError with StatusCode %d, got %T (%v)", status, err, err)
			}

			if attempts.Load() != 1 {
				t.Fatalf("expected exactly 1 attempt (zero retries), got %d", attempts.Load())
			}

			errStr := err.Error()
			for _, forbidden := range []string{"secret_body_marker", testFakeAPIKey, testFakeTempPassword, "bad request"} {
				if strings.Contains(errStr, forbidden) {
					t.Errorf("error string leaked %q: %q", forbidden, errStr)
				}
			}
		})
	}
}

func TestResendMailer_TimeoutNoRetry(t *testing.T) {
	t.Parallel()

	var attempts atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts.Add(1)
		select {
		case <-time.After(1500 * time.Millisecond):
			w.WriteHeader(http.StatusOK)
		case <-r.Context().Done():
		}
	}))
	defer srv.Close()

	m := NewResendMailerWithOptions(ResendOptions{
		APIKey:     testFakeAPIKey,
		FromEmail:  testFakeFromEmail,
		Endpoint:   srv.URL,
		HTTPClient: &http.Client{Timeout: 500 * time.Millisecond},
	})

	err := m.SendInvite(context.Background(), sampleInvite())
	if err == nil {
		t.Fatal("expected timeout error, got nil")
	}
	if !errors.Is(err, ErrEmailDeliveryFailed) {
		t.Fatalf("expected ErrEmailDeliveryFailed, got %v", err)
	}
	if attempts.Load() != 1 {
		t.Fatalf("expected exactly 1 HTTP request on timeout (no retries), got %d", attempts.Load())
	}
	errStr := err.Error()
	if strings.Contains(errStr, testFakeAPIKey) || strings.Contains(errStr, testFakeTempPassword) {
		t.Fatalf("timeout error leaked secret: %q", errStr)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func TestResendMailer_BoundsContextDeadline(t *testing.T) {
	t.Parallel()

	t.Run("caps_long_or_missing_deadline_to_5s", func(t *testing.T) {
		t.Parallel()

		var gotRemaining time.Duration
		client := &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				deadline, ok := r.Context().Deadline()
				if !ok {
					t.Fatal("expected request context to have a deadline")
				}
				gotRemaining = time.Until(deadline)
				return &http.Response{
					StatusCode: http.StatusOK,
					Body:       io.NopCloser(strings.NewReader(`{}`)),
					Header:     make(http.Header),
				}, nil
			}),
		}

		m := NewResendMailerWithOptions(ResendOptions{
			APIKey:     testFakeAPIKey,
			FromEmail:  testFakeFromEmail,
			Endpoint:   "https://resend.example.test/emails",
			HTTPClient: client,
		})

		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if err := m.SendInvite(ctx, sampleInvite()); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if gotRemaining > resendHTTPTimeout+100*time.Millisecond || gotRemaining <= 0 {
			t.Fatalf("expected bounded deadline <= 5s, got %v", gotRemaining)
		}
	})

	t.Run("preserves_shorter_caller_deadline", func(t *testing.T) {
		t.Parallel()

		var gotRemaining time.Duration
		client := &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				deadline, ok := r.Context().Deadline()
				if !ok {
					t.Fatal("expected request context to have a deadline")
				}
				gotRemaining = time.Until(deadline)
				return &http.Response{
					StatusCode: http.StatusOK,
					Body:       io.NopCloser(strings.NewReader(`{}`)),
					Header:     make(http.Header),
				}, nil
			}),
		}

		m := NewResendMailerWithOptions(ResendOptions{
			APIKey:     testFakeAPIKey,
			FromEmail:  testFakeFromEmail,
			Endpoint:   "https://resend.example.test/emails",
			HTTPClient: client,
		})

		ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		defer cancel()
		if err := m.SendInvite(ctx, sampleInvite()); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if gotRemaining > 250*time.Millisecond || gotRemaining <= 0 {
			t.Fatalf("expected caller's shorter deadline to be preserved, got %v", gotRemaining)
		}
	})
}

func TestResendMailer_UnconfiguredAndInvalidInputsFailClosed(t *testing.T) {
	t.Parallel()

	var requests atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	valid := sampleInvite()

	cases := []struct {
		name   string
		mailer *ResendMailer
		msg    InviteEmail
	}{
		{
			name:   "nil_mailer",
			mailer: nil,
			msg:    valid,
		},
		{
			name:   "empty_api_key",
			mailer: NewResendMailerWithOptions(ResendOptions{FromEmail: testFakeFromEmail, Endpoint: srv.URL}),
			msg:    valid,
		},
		{
			name:   "empty_from_email",
			mailer: NewResendMailerWithOptions(ResendOptions{APIKey: testFakeAPIKey, Endpoint: srv.URL}),
			msg:    valid,
		},
		{
			name:   "empty_to_email",
			mailer: NewResendMailerWithOptions(ResendOptions{APIKey: testFakeAPIKey, FromEmail: testFakeFromEmail, Endpoint: srv.URL}),
			msg:    func() InviteEmail { m := valid; m.ToEmail = ""; return m }(),
		},
		{
			name:   "empty_temp_password",
			mailer: NewResendMailerWithOptions(ResendOptions{APIKey: testFakeAPIKey, FromEmail: testFakeFromEmail, Endpoint: srv.URL}),
			msg:    func() InviteEmail { m := valid; m.TempPassword = ""; return m }(),
		},
		{
			name:   "empty_login_url",
			mailer: NewResendMailerWithOptions(ResendOptions{APIKey: testFakeAPIKey, FromEmail: testFakeFromEmail, Endpoint: srv.URL}),
			msg:    func() InviteEmail { m := valid; m.LoginURL = ""; return m }(),
		},
		{
			name:   "javascript_login_url",
			mailer: NewResendMailerWithOptions(ResendOptions{APIKey: testFakeAPIKey, FromEmail: testFakeFromEmail, Endpoint: srv.URL}),
			msg:    func() InviteEmail { m := valid; m.LoginURL = "javascript:alert(1)"; return m }(),
		},
		{
			name:   "relative_login_url",
			mailer: NewResendMailerWithOptions(ResendOptions{APIKey: testFakeAPIKey, FromEmail: testFakeFromEmail, Endpoint: srv.URL}),
			msg:    func() InviteEmail { m := valid; m.LoginURL = "/login"; return m }(),
		},
		{
			name:   "empty_user_id",
			mailer: NewResendMailerWithOptions(ResendOptions{APIKey: testFakeAPIKey, FromEmail: testFakeFromEmail, Endpoint: srv.URL}),
			msg:    func() InviteEmail { m := valid; m.UserID = ""; return m }(),
		},
		{
			name:   "invite_seq_zero",
			mailer: NewResendMailerWithOptions(ResendOptions{APIKey: testFakeAPIKey, FromEmail: testFakeFromEmail, Endpoint: srv.URL}),
			msg:    func() InviteEmail { m := valid; m.InviteSeq = 0; return m }(),
		},
	}

	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			err := tc.mailer.SendInvite(context.Background(), tc.msg)
			if !errors.Is(err, ErrMailerUnavailable) {
				t.Fatalf("expected ErrMailerUnavailable, got %v", err)
			}
		})
	}

	if requests.Load() != 0 {
		t.Fatalf("expected 0 HTTP requests for fail-closed cases, got %d", requests.Load())
	}
}

func TestFakeMailer_RecordingAndFailureInjection(t *testing.T) {
	t.Parallel()

	fake := NewFakeMailer()
	msg1 := sampleInvite()
	msg2 := sampleInvite()
	msg2.InviteSeq = 3

	// FailNext fails once then clears.
	fake.FailNext = ErrEmailDeliveryFailed
	if err := fake.SendInvite(context.Background(), msg1); !errors.Is(err, ErrEmailDeliveryFailed) {
		t.Fatalf("expected FailNext error, got %v", err)
	}
	if len(fake.SentMessages()) != 0 {
		t.Fatalf("expected 0 recorded messages after FailNext, got %d", len(fake.SentMessages()))
	}

	if err := fake.SendInvite(context.Background(), msg1); err != nil {
		t.Fatalf("expected subsequent send to succeed, got %v", err)
	}

	// FailAlways persists across calls.
	fake.FailAlways = ErrMailerUnavailable
	if err := fake.SendInvite(context.Background(), msg2); !errors.Is(err, ErrMailerUnavailable) {
		t.Fatalf("expected FailAlways error, got %v", err)
	}
	if err := fake.SendInvite(context.Background(), msg2); !errors.Is(err, ErrMailerUnavailable) {
		t.Fatalf("expected FailAlways to persist, got %v", err)
	}
	fake.FailAlways = nil

	if err := fake.SendInvite(context.Background(), msg2); err != nil {
		t.Fatalf("expected send after clearing FailAlways to succeed, got %v", err)
	}

	sent := fake.SentMessages()
	if len(sent) != 2 {
		t.Fatalf("expected 2 recorded messages, got %d", len(sent))
	}
	keys := fake.IdempotencyKeys()
	if len(keys) != 2 || keys[0] != "invite-11111111-2222-3333-4444-555555555555-2" || keys[1] != "invite-11111111-2222-3333-4444-555555555555-3" {
		t.Fatalf("unexpected recorded idempotency keys: %#v", keys)
	}

	// Verify concurrent SendInvite calls are thread-safe.
	fake.Reset()
	var wg sync.WaitGroup
	for i := 1; i <= 20; i++ {
		wg.Add(1)
		go func(seq int) {
			defer wg.Done()
			m := sampleInvite()
			m.InviteSeq = seq
			if err := fake.SendInvite(context.Background(), m); err != nil {
				t.Errorf("concurrent SendInvite(%d) failed: %v", seq, err)
			}
		}(i)
	}
	wg.Wait()

	if len(fake.SentMessages()) != 20 {
		t.Fatalf("expected 20 concurrently recorded messages, got %d", len(fake.SentMessages()))
	}
}
