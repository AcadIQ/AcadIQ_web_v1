package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// resetStore imitates the reset token table, including rollback of a failed claim.
type resetStore struct {
	mu          sync.Mutex
	account     *PasswordResetAccount
	createErr   error
	createPanic any
	block       chan struct{}
	requests    []PasswordResetRequest

	tokens      map[string]PasswordResetClaim
	completeErr error
	completed   int
	inTx        bool
}

func (m *mockAuthRepo) CreatePasswordReset(ctx context.Context, req PasswordResetRequest) (PasswordResetAccount, bool, error) {
	s := &m.reset
	if s.block != nil {
		select {
		case <-s.block:
		case <-ctx.Done():
			return PasswordResetAccount{}, false, ctx.Err()
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.requests = append(s.requests, req)
	if s.createPanic != nil {
		panic(s.createPanic)
	}
	if s.createErr != nil {
		return PasswordResetAccount{}, false, s.createErr
	}
	if s.account == nil {
		return PasswordResetAccount{}, false, nil
	}
	return *s.account, true, nil
}

func (m *mockAuthRepo) ResetPassword(ctx context.Context, tokenHash string, onClaimed func(context.Context, PasswordResetClaim) error) error {
	s := &m.reset
	s.mu.Lock()
	defer s.mu.Unlock()
	claim, ok := s.tokens[tokenHash]
	if !ok {
		return ErrInvalidResetToken
	}
	s.inTx = true
	defer func() { s.inTx = false }()
	if err := onClaimed(ctx, claim); err != nil {
		return err
	}
	if s.completeErr != nil {
		return s.completeErr
	}
	delete(s.tokens, tokenHash)
	s.completed++
	return nil
}

type fakeResetMailer struct {
	mu   sync.Mutex
	sent []PasswordResetMessage
	err  error
}

func (f *fakeResetMailer) SendPasswordReset(ctx context.Context, msg PasswordResetMessage) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := ctx.Deadline(); !ok {
		return errors.New("no deadline")
	}
	f.sent = append(f.sent, msg)
	return f.err
}

func waitBackground(t *testing.T, h *Handler) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := h.WaitBackground(ctx); err != nil {
		t.Fatalf("WaitBackground: %v", err)
	}
}

func postJSON(handler http.HandlerFunc, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	req.RemoteAddr = "192.0.2.10:5555"
	rec := httptest.NewRecorder()
	handler(rec, req)
	return rec
}

const (
	forgotPath = "/api/v1/auth/forgot-password"
	resetPath  = "/api/v1/auth/reset-password"
	forgotBody = `{"email":" Alice@ChristUniversity.in ","turnstile_token":"ok"}`
)

func aliceResetAccount() *PasswordResetAccount {
	return &PasswordResetAccount{UserID: testUserID, Email: "alice@christuniversity.in", FullName: "Alice Doe"}
}

func TestForgotPassword_SendsLink(t *testing.T) {
	repo := &mockAuthRepo{reset: resetStore{account: aliceResetAccount()}}
	mail := &fakeResetMailer{}
	ts := &stubTurnstile{}
	var logs bytes.Buffer
	h := NewHandler(HandlerOptions{
		Repo: repo, Turnstile: ts, ResetMailer: mail,
		ResetURL: "https://app.example.test/auth/reset-password?lang=en",
		Logger:   slog.New(slog.NewTextHandler(&logs, nil)),
	})

	before := time.Now()
	rec := postJSON(h.ForgotPassword, forgotPath, forgotBody)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("status = %d, want 202; body=%s", rec.Code, rec.Body.String())
	}
	waitBackground(t, h)

	if ts.gotToken != "ok" || ts.gotIP != "192.0.2.10" {
		t.Fatalf("turnstile got token=%q ip=%q", ts.gotToken, ts.gotIP)
	}
	if len(repo.reset.requests) != 1 || len(mail.sent) != 1 {
		t.Fatalf("requests=%d mails=%d, want 1 and 1", len(repo.reset.requests), len(mail.sent))
	}
	stored, msg := repo.reset.requests[0], mail.sent[0]
	if stored.Email != "alice@christuniversity.in" || stored.ClientIP != "192.0.2.10" ||
		stored.TTL != 30*time.Minute || stored.MaxPerHour != 3 {
		t.Fatalf("unexpected stored request: %+v", stored)
	}
	link, err := url.Parse(msg.ResetURL)
	if err != nil {
		t.Fatalf("parse reset link: %v", err)
	}
	if link.Host != "app.example.test" || link.Path != "/auth/reset-password" || link.Query().Get("lang") != "en" {
		t.Fatalf("unexpected reset link host/path/query")
	}
	token := strings.TrimPrefix(link.Fragment, "token=")
	if strings.Contains(link.RawQuery, "token") {
		t.Fatal("the token must not be in the query string")
	}
	if len(token) != 43 {
		t.Fatalf("token length = %d, want 43 (32 bytes base64url)", len(token))
	}
	hash, ok := hashResetToken(token)
	if !ok || hash != stored.TokenHash || len(hash) != 64 {
		t.Fatalf("stored hash does not match the mailed token")
	}
	if strings.Contains(msg.IdempotencyKey, token) || strings.Contains(msg.IdempotencyKey, hash) || msg.IdempotencyKey == "" {
		t.Fatalf("bad idempotency key")
	}
	if d := msg.ExpiresAt.Sub(before); d < 29*time.Minute || d > 31*time.Minute {
		t.Fatalf("expires in %v, want about 30m", d)
	}
	if msg.ToEmail != "alice@christuniversity.in" || msg.FullName != "Alice Doe" {
		t.Fatalf("unexpected recipient: %q %q", msg.ToEmail, msg.FullName)
	}
	if out := rec.Body.String() + logs.String(); strings.Contains(out, token) || strings.Contains(out, hash) {
		t.Fatal("token leaked into response or logs")
	}

	postJSON(h.ForgotPassword, forgotPath, forgotBody)
	waitBackground(t, h)
	if repo.reset.requests[1].TokenHash == stored.TokenHash || mail.sent[1].IdempotencyKey == msg.IdempotencyKey {
		t.Fatal("tokens and idempotency keys must be unique per request")
	}
}

func TestForgotPassword_RevealsNothing(t *testing.T) {
	const secret = "SECRET-IN-ERROR"
	cases := []struct {
		name    string
		reset   *resetStore
		mailErr error
	}{
		{name: "account exists", reset: &resetStore{account: aliceResetAccount()}},
		{name: "no account or not allowed", reset: &resetStore{}},
		{name: "database error", reset: &resetStore{createErr: errors.New(secret)}},
		{name: "postgres error", reset: &resetStore{createErr: &pgconn.PgError{Code: "42883", Message: secret}}},
		{name: "mail error", reset: &resetStore{account: aliceResetAccount()}, mailErr: errors.New(secret)},
		{name: "panic", reset: &resetStore{createPanic: secret}},
	}

	var want string
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var logs bytes.Buffer
			repo := &mockAuthRepo{}
			repo.reset.account, repo.reset.createErr, repo.reset.createPanic = tc.reset.account, tc.reset.createErr, tc.reset.createPanic
			mail := &fakeResetMailer{err: tc.mailErr}
			h := NewHandler(HandlerOptions{
				Repo: repo, Turnstile: &stubTurnstile{}, ResetMailer: mail,
				ResetURL: "https://app.example.test/reset",
				Logger:   slog.New(slog.NewTextHandler(&logs, nil)),
			})
			rec := postJSON(h.ForgotPassword, forgotPath, forgotBody)
			waitBackground(t, h)

			if rec.Code != http.StatusAccepted {
				t.Fatalf("status = %d, want 202", rec.Code)
			}
			if want == "" {
				want = rec.Body.String()
			}
			if rec.Body.String() != want {
				t.Fatalf("body %s differs from %s", rec.Body.String(), want)
			}
			for _, forbidden := range []string{secret, "alice", "app.example.test"} {
				if strings.Contains(strings.ToLower(logs.String()), strings.ToLower(forbidden)) {
					t.Fatalf("log contains %q: %s", forbidden, logs.String())
				}
			}
			if repo.lookupCalled() {
				t.Fatal("forgot-password must not look the account up in the request")
			}
		})
	}
}

func (m *mockAuthRepo) lookupCalled() bool { return m.gotIdent != "" || m.gotCountEmail != "" }

func TestForgotPassword_AnswersBeforeWorkAndOutlivesRequest(t *testing.T) {
	block := make(chan struct{})
	repo := &mockAuthRepo{reset: resetStore{account: aliceResetAccount(), block: block}}
	mail := &fakeResetMailer{}
	h := NewHandler(HandlerOptions{Repo: repo, Turnstile: &stubTurnstile{}, ResetMailer: mail, ResetURL: "https://a.test/r"})

	ctx, cancel := context.WithCancel(context.Background())
	req := httptest.NewRequest(http.MethodPost, forgotPath, strings.NewReader(forgotBody)).WithContext(ctx)
	rec := httptest.NewRecorder()
	h.ForgotPassword(rec, req) // returns although the repository is blocked
	if rec.Code != http.StatusAccepted {
		t.Fatalf("status = %d, want 202", rec.Code)
	}
	cancel()

	short, cancelShort := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancelShort()
	if err := h.WaitBackground(short); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("WaitBackground = %v, want deadline exceeded while work is pending", err)
	}

	close(block)
	waitBackground(t, h)
	if len(mail.sent) != 1 {
		t.Fatalf("mails = %d, want 1 after the request was canceled", len(mail.sent))
	}
}

func TestForgotPassword_Validation(t *testing.T) {
	valid := func() HandlerOptions {
		return HandlerOptions{Repo: &mockAuthRepo{}, Turnstile: &stubTurnstile{}, ResetMailer: &fakeResetMailer{}, ResetURL: "https://a.test/r"}
	}
	cases := []struct {
		name   string
		change func(*HandlerOptions)
		body   string
		status int
		code   string
	}{
		{"not an object", nil, `[]`, 400, "bad_request"},
		{"unknown field", nil, `{"email":"a@b.edu","x":1}`, 400, "bad_request"},
		{"missing email", nil, `{}`, 400, "bad_request"},
		{"username instead of email", nil, `{"email":"alice"}`, 400, "bad_request"},
		{"header injection", nil, `{"email":"a@b.edu\r\nBcc: c@d.edu"}`, 400, "bad_request"},
		{"oversized", nil, `{"email":"` + strings.Repeat("a", 40*1024) + `"}`, 413, "payload_too_large"},
		{"human verification failed", func(o *HandlerOptions) { o.Turnstile = &stubTurnstile{err: ErrTurnstileFailed} }, `{"email":"a@b.edu"}`, 403, "human_verification_failed"},
		{"no human verifier", func(o *HandlerOptions) { o.Turnstile = nil }, `{"email":"a@b.edu"}`, 403, "human_verification_failed"},
		{"no mailer", func(o *HandlerOptions) { o.ResetMailer = nil }, `{"email":"a@b.edu"}`, 503, "service_unavailable"},
		{"no reset URL", func(o *HandlerOptions) { o.ResetURL = "" }, `{"email":"a@b.edu"}`, 503, "service_unavailable"},
		{"relative reset URL", func(o *HandlerOptions) { o.ResetURL = "/reset" }, `{"email":"a@b.edu"}`, 503, "service_unavailable"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			opts := valid()
			if tc.change != nil {
				tc.change(&opts)
			}
			h := NewHandler(opts)
			rec := postJSON(h.ForgotPassword, forgotPath, tc.body)
			waitBackground(t, h)
			if rec.Code != tc.status || !strings.Contains(rec.Body.String(), `"error":"`+tc.code+`"`) {
				t.Fatalf("got %d %s, want %d %s", rec.Code, rec.Body.String(), tc.status, tc.code)
			}
			if n := len(opts.Repo.(*mockAuthRepo).reset.requests); n != 0 {
				t.Fatalf("stored %d tokens, want 0", n)
			}
		})
	}
}

func TestForgotPassword_LimitsPerIPSilently(t *testing.T) {
	repo := &mockAuthRepo{}
	h := NewHandler(HandlerOptions{
		Repo: repo, Turnstile: &stubTurnstile{}, ResetMailer: &fakeResetMailer{}, ResetURL: "https://a.test/r", MaxFailuresIP: 2,
	})
	for i := range 5 {
		if rec := postJSON(h.ForgotPassword, forgotPath, forgotBody); rec.Code != http.StatusAccepted {
			t.Fatalf("request %d status = %d, want 202", i, rec.Code)
		}
	}
	waitBackground(t, h)
	if len(repo.reset.requests) != 2 {
		t.Fatalf("processed %d requests, want 2", len(repo.reset.requests))
	}
}

func TestIPLimiter(t *testing.T) {
	now := time.Now()
	l := newIPLimiter(1, time.Minute)
	l.now = func() time.Time { return now }

	steps := []struct {
		ip      string
		advance time.Duration
		want    bool
	}{
		{"192.0.2.1", 0, true},
		{"192.0.2.1", 59 * time.Second, false},
		{"192.0.2.2", 0, true},
		{"192.0.2.1", time.Second, true},
		{"2001:db8:0:1::1", 0, true},
		{"2001:db8:0:1:ffff::2", 0, false}, // same /64
		{"2001:db8:0:2::1", 0, true},
	}
	for i, s := range steps {
		now = now.Add(s.advance)
		if got := l.allow(s.ip); got != s.want {
			t.Fatalf("step %d allow(%s) = %v, want %v", i, s.ip, got, s.want)
		}
	}

	for i := range maxLimiterEntries + 100 {
		l.allow("host-" + time.Duration(i).String())
	}
	if len(l.entries) > maxLimiterEntries {
		t.Fatalf("limiter holds %d entries, want at most %d", len(l.entries), maxLimiterEntries)
	}
}

func TestBackgroundTasksBounded(t *testing.T) {
	b := newBackgroundTasks(slog.New(slog.DiscardHandler))
	release := make(chan struct{})
	var mu sync.Mutex
	running, peak := 0, 0
	task := func(context.Context) {
		mu.Lock()
		running++
		peak = max(peak, running)
		mu.Unlock()
		<-release
		mu.Lock()
		running--
		mu.Unlock()
	}
	for i := range backgroundMaxPending {
		if !b.start(context.Background(), "t", task) {
			t.Fatalf("task %d refused below the limit", i)
		}
	}
	if b.start(context.Background(), "t", task) {
		t.Fatal("task above the pending limit was accepted")
	}
	close(release)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := b.wait(ctx); err != nil {
		t.Fatal(err)
	}
	if peak > backgroundWorkers {
		t.Fatalf("peak concurrency %d, want at most %d", peak, backgroundWorkers)
	}

	b.timeout = time.Millisecond
	var taskErr error
	b.start(context.Background(), "t", func(ctx context.Context) { <-ctx.Done(); taskErr = ctx.Err() })
	if err := b.wait(ctx); err != nil || !errors.Is(taskErr, context.DeadlineExceeded) {
		t.Fatalf("wait=%v taskErr=%v, want nil and deadline exceeded", err, taskErr)
	}
}

// resetProvisioner checks that the password update happens inside the transaction and the
// session clean-up after it.
type resetProvisioner struct {
	mockProvisioner
	store          *resetStore
	updateInTx     bool
	signInInTx     bool
	updateDeadline bool
}

func (p *resetProvisioner) UpdateUserPassword(ctx context.Context, id, pw string) error {
	p.updateInTx = p.store.inTx
	_, p.updateDeadline = ctx.Deadline()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return p.mockProvisioner.UpdateUserPassword(ctx, id, pw)
}

func (p *resetProvisioner) SignInWithPassword(ctx context.Context, email, pw string) (SignInTokenResult, error) {
	p.signInInTx = p.store.inTx
	return p.mockProvisioner.SignInWithPassword(ctx, email, pw)
}

func TestResetPassword(t *testing.T) {
	const goodPassword = "Fake-Strong-Pass-9999"
	token, hash := newResetToken()
	otherToken, _ := newResetToken()

	cases := []struct {
		name        string
		token       string
		password    string
		updateErr   error
		completeErr error
		signInErr   error
		logoutErr   error
		status      int
		code        string
		reason      string
		linkUsable  bool
		updates     int
		logouts     int
	}{
		{name: "success", token: token, password: goodPassword, status: 204, updates: 1, logouts: 1},
		{name: "sign-in after commit fails", token: token, password: goodPassword, signInErr: ErrAuthProvisionUpstream, status: 204, updates: 1},
		{name: "logout after commit fails", token: token, password: goodPassword, logoutErr: ErrAuthProvisionUpstream, status: 204, updates: 1, logouts: 1},
		{name: "unknown or used token", token: otherToken, password: goodPassword, status: 400, code: "invalid_reset_token", linkUsable: true},
		{name: "malformed token", token: "abc", password: goodPassword, status: 400, code: "invalid_reset_token", linkUsable: true},
		{name: "empty token", token: "", password: goodPassword, status: 400, code: "invalid_reset_token", linkUsable: true},
		{name: "short password", token: token, password: "Short1!", status: 400, code: "weak_password", reason: "min_length_12", linkUsable: true},
		{name: "password contains username", token: token, password: "My-IqAc_User-Pass-9!", status: 400, code: "weak_password", reason: "contains_username", linkUsable: true},
		{name: "password contains email name", token: token, password: "My-ALICE-Pass-2026!", status: 400, code: "weak_password", reason: "contains_email_local_part", linkUsable: true},
		{name: "supabase update fails", token: token, password: goodPassword, updateErr: ErrAuthProvisionUpstream, status: 502, code: "upstream_error", linkUsable: true, updates: 1},
		{name: "supabase unconfigured", token: token, password: goodPassword, updateErr: ErrAuthProvisionerUnavailable, status: 503, code: "service_unavailable", linkUsable: true, updates: 1},
		{name: "completion fails", token: token, password: goodPassword, completeErr: errors.New("raw db text"), status: 500, code: "internal_error", linkUsable: true, updates: 1},
		{name: "database unavailable", token: token, password: goodPassword, completeErr: db.ErrPoolUnavailable, status: 503, code: "service_unavailable", linkUsable: true, updates: 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var logs bytes.Buffer
			repo := &mockAuthRepo{}
			repo.reset.tokens = map[string]PasswordResetClaim{hash: {UserID: testUserID, Email: "alice@christuniversity.in", Username: "iqac_user"}}
			repo.reset.completeErr = tc.completeErr
			prov := &resetProvisioner{store: &repo.reset, mockProvisioner: mockProvisioner{
				updateErr: tc.updateErr, signInErr: tc.signInErr, logoutErr: tc.logoutErr,
				signInRes: SignInTokenResult{AccessToken: "new-session-jwt"},
			}}
			h := NewHandler(HandlerOptions{Repo: repo, Provisioner: prov, Logger: slog.New(slog.NewTextHandler(&logs, nil))})

			body, _ := json.Marshal(ResetPasswordRequest{Token: tc.token, NewPassword: tc.password})
			rec := postJSON(h.ResetPassword, resetPath, string(body))

			if rec.Code != tc.status {
				t.Fatalf("status = %d, want %d; body=%s", rec.Code, tc.status, rec.Body.String())
			}
			if tc.code != "" {
				var out weakPasswordErrorBody
				if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || out.Error != tc.code {
					t.Fatalf("body = %s, want code %s", rec.Body.String(), tc.code)
				}
				if tc.reason != "" && !slices.Contains(out.Reasons, tc.reason) {
					t.Fatalf("reasons = %v, want %s", out.Reasons, tc.reason)
				}
			}
			if _, usable := repo.reset.tokens[hash]; usable != tc.linkUsable {
				t.Fatalf("link usable = %v, want %v", usable, tc.linkUsable)
			}
			if prov.updateCalls != tc.updates || prov.logoutCalls != tc.logouts {
				t.Fatalf("updates=%d logouts=%d, want %d and %d", prov.updateCalls, prov.logoutCalls, tc.updates, tc.logouts)
			}
			if tc.updates == 1 && (!prov.updateInTx || !prov.updateDeadline || prov.gotUpdateID != testUserID || prov.gotUpdatePW != tc.password) {
				t.Fatal("password update must run inside the transaction, with a deadline, for the claimed user")
			}
			if tc.status == http.StatusNoContent {
				if prov.signInInTx || prov.gotSignInMail != "alice@christuniversity.in" || prov.gotSignInPW != tc.password {
					t.Fatal("sign-in must use the new password after the commit")
				}
			} else if prov.signInCalls != 0 {
				t.Fatal("must not sign in when the reset failed")
			}
			if tc.logouts == 1 && (prov.gotLogoutTok != "new-session-jwt" || prov.gotLogoutUID != testUserID) {
				t.Fatalf("logout got token=%q user=%q", prov.gotLogoutTok, prov.gotLogoutUID)
			}
			out := rec.Body.String() + logs.String()
			for _, forbidden := range []string{hash, tc.token, tc.password, "raw db text", "new-session-jwt"} {
				// "abc" and "" are not secrets.
				if len(forbidden) > 5 && strings.Contains(out, forbidden) {
					t.Fatal("secret leaked into response or logs")
				}
			}
		})
	}
}

func TestResetPassword_LinkWorksAgainAfterFailureThenOnce(t *testing.T) {
	token, hash := newResetToken()
	repo := &mockAuthRepo{}
	repo.reset.tokens = map[string]PasswordResetClaim{hash: {UserID: testUserID, Email: "alice@christuniversity.in"}}
	prov := &mockProvisioner{updateErr: ErrAuthProvisionUpstream}
	h := NewHandler(HandlerOptions{Repo: repo, Provisioner: prov})
	body := `{"token":"` + token + `","new_password":"Fake-Strong-Pass-9999"}`

	for i, want := range []int{http.StatusBadGateway, http.StatusNoContent, http.StatusBadRequest} {
		if i == 1 {
			prov.updateErr = nil
		}
		if rec := postJSON(h.ResetPassword, resetPath, body); rec.Code != want {
			t.Fatalf("attempt %d status = %d, want %d", i, rec.Code, want)
		}
	}
}

func TestResetPassword_SurvivesClientDisconnect(t *testing.T) {
	token, hash := newResetToken()
	repo := &mockAuthRepo{}
	repo.reset.tokens = map[string]PasswordResetClaim{hash: {UserID: testUserID, Email: "alice@christuniversity.in"}}
	prov := &resetProvisioner{store: &repo.reset}
	h := NewHandler(HandlerOptions{Repo: repo, Provisioner: prov})

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	req := httptest.NewRequest(http.MethodPost, resetPath, strings.NewReader(`{"token":"`+token+`","new_password":"Fake-Strong-Pass-9999"}`)).WithContext(ctx)
	rec := httptest.NewRecorder()
	h.ResetPassword(rec, req)
	if rec.Code != http.StatusNoContent || repo.reset.completed != 1 || prov.logoutCalls != 1 {
		t.Fatalf("status=%d completed=%d logouts=%d, want 204, 1, 1", rec.Code, repo.reset.completed, prov.logoutCalls)
	}
}

func TestResetPassword_BadRequests(t *testing.T) {
	h := NewHandler(HandlerOptions{Repo: &mockAuthRepo{}, Provisioner: &mockProvisioner{}})
	for body, want := range map[string]int{
		`{"token":"x","new_password":"y","extra":1}`: 400,
		`null`: 400,
		`{"new_password":"` + strings.Repeat("a", 40*1024) + `"}`: 413,
	} {
		if rec := postJSON(h.ResetPassword, resetPath, body); rec.Code != want {
			t.Fatalf("status = %d, want %d", rec.Code, want)
		}
	}
	for name, opts := range map[string]HandlerOptions{
		"no repo":        {Provisioner: &mockProvisioner{}},
		"no provisioner": {Repo: &mockAuthRepo{}},
	} {
		if rec := postJSON(NewHandler(opts).ResetPassword, resetPath, `{}`); rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("%s: status = %d, want 503", name, rec.Code)
		}
	}
}
