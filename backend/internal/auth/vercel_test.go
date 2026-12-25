package auth

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestVercelClientIPMiddleware(t *testing.T) {
	for name, tc := range map[string]struct{ vercel, forwarded, want string }{
		"uses the Vercel header":               {"203.0.113.7", "198.51.100.1", "203.0.113.7"},
		"ignores X-Forwarded-For without it":   {"", "198.51.100.1", "192.0.2.10"},
		"falls back when the header is broken": {"nonsense", "", "192.0.2.10"},
	} {
		t.Run(name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			req.RemoteAddr = "192.0.2.10:5555"
			req.Header.Set("X-Vercel-Forwarded-For", tc.vercel)
			req.Header.Set("X-Forwarded-For", tc.forwarded)
			var got string
			VercelClientIPMiddleware()(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
				got, _ = ClientIPFromContext(r.Context())
			})).ServeHTTP(httptest.NewRecorder(), req)
			if got != tc.want {
				t.Fatalf("ip = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestForgotPassword_HoldFinishesWorkBeforeReply(t *testing.T) {
	const hold = 60 * time.Millisecond
	for name, tc := range map[string]struct {
		store *resetStore
		mails int
	}{
		"known account":   {&resetStore{account: aliceResetAccount()}, 1},
		"unknown account": {&resetStore{}, 0},
		"database error":  {&resetStore{createErr: errors.New("down")}, 0},
		"panic":           {&resetStore{createPanic: "boom"}, 0},
	} {
		t.Run(name, func(t *testing.T) {
			repo := &mockAuthRepo{}
			repo.reset.account = tc.store.account
			repo.reset.createErr = tc.store.createErr
			repo.reset.createPanic = tc.store.createPanic
			mail := &fakeResetMailer{}
			h := NewHandler(HandlerOptions{
				Repo: repo, Turnstile: &stubTurnstile{}, ResetMailer: mail,
				ResetURL: "https://a.test/r", ResetHold: hold,
			})

			start := time.Now()
			rec := postJSON(h.ForgotPassword, forgotPath, forgotBody)

			if rec.Code != http.StatusAccepted {
				t.Fatalf("status = %d, want 202", rec.Code)
			}
			if took := time.Since(start); took < hold {
				t.Fatalf("replied after %s, want at least %s", took, hold)
			}
			if len(mail.sent) != tc.mails { // no wait: the work must already be done
				t.Fatalf("mails = %d, want %d", len(mail.sent), tc.mails)
			}
		})
	}
}

func TestForgotPassword_HoldWaitsForSlowWorkAndRepliesWhenLimited(t *testing.T) {
	block := make(chan struct{})
	repo := &mockAuthRepo{reset: resetStore{account: aliceResetAccount(), block: block}}
	mail := &fakeResetMailer{}
	h := NewHandler(HandlerOptions{
		Repo: repo, Turnstile: &stubTurnstile{}, ResetMailer: mail,
		ResetURL: "https://a.test/r", ResetHold: time.Millisecond,
	})
	time.AfterFunc(50*time.Millisecond, func() { close(block) })
	postJSON(h.ForgotPassword, forgotPath, forgotBody)
	if len(mail.sent) != 1 {
		t.Fatalf("mails = %d, want 1 before the reply", len(mail.sent))
	}

	h.resetLimiter = newIPLimiter(0, time.Minute)
	if rec := postJSON(h.ForgotPassword, forgotPath, forgotBody); rec.Code != http.StatusAccepted {
		t.Fatalf("limited status = %d, want 202", rec.Code)
	}
}
