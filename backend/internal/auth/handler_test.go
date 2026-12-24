package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

type recordedLoginEvent struct {
	UserID   *string
	Email    string
	ClientIP string
	Result   LoginResult
}

type mockAuthRepo struct {
	lockedState   *GateState // state seen under the row lock, when it differs
	account       LoginAccount
	found         bool
	lookupErr     error
	emailFailures int64
	ipFailures    int64
	countErr      error
	recordErr     error
	touchErr      error
	gateState     GateState
	gateErr       error

	pwEmail     string
	pwUsername  string
	pwLookupErr error
	completeErr error

	gotIdent       string
	gotCountEmail  string
	gotCountIP     string
	gotCountWindow time.Duration
	events         []recordedLoginEvent
	touchCalls     int
	completeCalls  int
	gateCalls      int

	reset resetStore
}

var activeGate = GateState{Exists: true, Active: true}

func (m *mockAuthRepo) LookupLoginAccount(_ context.Context, identifier string) (LoginAccount, bool, error) {
	m.gotIdent = identifier
	if m.lookupErr != nil {
		return LoginAccount{}, false, m.lookupErr
	}
	return m.account, m.found, nil
}

func (m *mockAuthRepo) CountRecentLoginFailures(_ context.Context, email, clientIP string, window time.Duration) (int64, int64, error) {
	m.gotCountEmail = email
	m.gotCountIP = clientIP
	m.gotCountWindow = window
	if m.countErr != nil {
		return 0, 0, m.countErr
	}
	return m.emailFailures, m.ipFailures, nil
}

func (m *mockAuthRepo) RecordLoginEvent(_ context.Context, userID *string, email, clientIP string, result LoginResult) error {
	m.events = append(m.events, recordedLoginEvent{
		UserID:   userID,
		Email:    email,
		ClientIP: clientIP,
		Result:   result,
	})
	return m.recordErr
}

func (m *mockAuthRepo) TouchLastLogin(_ context.Context, _ string) error {
	m.touchCalls++
	return m.touchErr
}

func (m *mockAuthRepo) GetGateState(_ context.Context, _ string) (GateState, error) {
	m.gateCalls++
	if m.gateErr != nil {
		return GateState{}, m.gateErr
	}
	return m.gateState, nil
}

func (m *mockAuthRepo) GetUserForPasswordChange(_ context.Context, _ string) (string, string, error) {
	if m.pwLookupErr != nil {
		return "", "", m.pwLookupErr
	}
	return m.pwEmail, m.pwUsername, nil
}

func (m *mockAuthRepo) ChangePassword(ctx context.Context, _ string, onLocked func(context.Context, GateState) error) error {
	state := m.gateState
	if m.lockedState != nil {
		state = *m.lockedState
	}
	if err := onLocked(ctx, state); err != nil {
		return err
	}
	m.completeCalls++
	return m.completeErr
}

type mockProvisioner struct {
	userID    string
	createErr error
	deleteErr error
	updateErr error
	signInRes SignInTokenResult
	signInErr error
	logoutErr error

	createCalls   int
	deleteCalls   int
	updateCalls   int
	signInCalls   int
	logoutCalls   int
	gotInput      CreateAuthUserInput
	deletedID     string
	gotUpdateID   string
	gotUpdatePW   string
	gotSignInMail string
	gotSignInPW   string
	gotLogoutTok  string
	gotLogoutUID  string
}

func (m *mockProvisioner) CreateUser(_ context.Context, input CreateAuthUserInput) (string, error) {
	m.createCalls++
	m.gotInput = input
	if m.createErr != nil {
		return "", m.createErr
	}
	if m.userID != "" {
		return m.userID, nil
	}
	return testUserID, nil
}

func (m *mockProvisioner) DeleteUser(_ context.Context, userID string) error {
	m.deleteCalls++
	m.deletedID = userID
	return m.deleteErr
}

func (m *mockProvisioner) UpdateUserPassword(_ context.Context, userID, newPassword string) error {
	m.updateCalls++
	m.gotUpdateID = userID
	m.gotUpdatePW = newPassword
	return m.updateErr
}

func (m *mockProvisioner) SignInWithPassword(_ context.Context, email, password string) (SignInTokenResult, error) {
	m.signInCalls++
	m.gotSignInMail = email
	m.gotSignInPW = password
	if m.signInErr != nil {
		return SignInTokenResult{}, m.signInErr
	}
	return m.signInRes, nil
}

func (m *mockProvisioner) LogoutOthers(_ context.Context, accessToken, userID string) error {
	m.logoutCalls++
	m.gotLogoutTok = accessToken
	m.gotLogoutUID = userID
	return m.logoutErr
}

type stubTurnstile struct {
	err      error
	calls    int
	gotToken string
	gotIP    string
}

func (s *stubTurnstile) Verify(_ context.Context, token, remoteIP string) error {
	s.calls++
	s.gotToken = token
	s.gotIP = remoteIP
	return s.err
}

func TestTurnstileVerifier(t *testing.T) {
	t.Run("RequireInProduction enforces secret in all non-development environments", func(t *testing.T) {
		if err := RequireInProduction("production", ""); err == nil {
			t.Fatal("expected error when ENV=production and secret is empty")
		}
		if err := RequireInProduction("PRODUCTION", "   "); err == nil {
			t.Fatal("expected error when ENV=PRODUCTION and secret is whitespace")
		}
		if err := RequireInProduction("staging", ""); err == nil {
			t.Fatal("expected error when ENV=staging and secret is empty")
		}
		if err := RequireInProduction("", ""); err == nil {
			t.Fatal("expected error when ENV is empty and secret is empty")
		}
		if err := RequireInProduction("production", "turnstile-secret"); err != nil {
			t.Fatalf("expected nil when secret is present in production, got %v", err)
		}
		if err := RequireInProduction("staging", "turnstile-secret"); err != nil {
			t.Fatalf("expected nil when secret is present in staging, got %v", err)
		}
		if err := RequireInProduction("development", ""); err != nil {
			t.Fatalf("expected nil in development, got %v", err)
		}
	})

	t.Run("logs WARN and skips cleanly when secret is empty in development", func(t *testing.T) {
		var logBuf bytes.Buffer
		logger := slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn}))
		v := NewTurnstileVerifierWithOptions(TurnstileOptions{
			SecretKey: "",
			Env:       "development",
			Logger:    logger,
		})
		if err := v.Verify(context.Background(), "", "127.0.0.1"); err != nil {
			t.Fatalf("expected nil when secret is empty in development, got %v", err)
		}
		if !strings.Contains(logBuf.String(), "level=WARN") || !strings.Contains(logBuf.String(), "TURNSTILE_SECRET_KEY") {
			t.Fatalf("expected WARN log about empty TURNSTILE_SECRET_KEY, got %q", logBuf.String())
		}
	})

	t.Run("fails closed when secret is empty in production or staging", func(t *testing.T) {
		for _, env := range []string{"production", "staging", ""} {
			v := NewTurnstileVerifier("", env)
			if err := v.Verify(context.Background(), "tok", "127.0.0.1"); !errors.Is(err, ErrTurnstileFailed) {
				t.Fatalf("env=%q expected ErrTurnstileFailed with empty secret, got %v", env, err)
			}
		}
	})

	t.Run("nil verifier fails closed", func(t *testing.T) {
		var v *TurnstileVerifier
		if err := v.Verify(context.Background(), "tok", ""); !errors.Is(err, ErrTurnstileFailed) {
			t.Fatalf("expected ErrTurnstileFailed on nil verifier, got %v", err)
		}
	})

	t.Run("configured verifier rejects empty token without hitting network", func(t *testing.T) {
		var hits atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			hits.Add(1)
			_, _ = w.Write([]byte(`{"success":true}`))
		}))
		defer srv.Close()

		v := NewTurnstileVerifierWithOptions(TurnstileOptions{
			SecretKey:  "turnstile-secret",
			Env:        "production",
			VerifyURL:  srv.URL,
			HTTPClient: srv.Client(),
		})
		if err := v.Verify(context.Background(), "   ", "10.0.0.1"); !errors.Is(err, ErrTurnstileFailed) {
			t.Fatalf("expected ErrTurnstileFailed, got %v", err)
		}
		if hits.Load() != 0 {
			t.Fatalf("expected 0 network calls for empty token, got %d", hits.Load())
		}
	})

	t.Run("configured verifier validates against siteverify endpoint and fails closed on upstream error", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if err := r.ParseForm(); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if r.FormValue("secret") != "turnstile-secret" {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			switch r.FormValue("response") {
			case "good-token":
				_, _ = w.Write([]byte(`{"success":true}`))
			case "upstream-500":
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = w.Write([]byte(`internal-upstream-secret-leak`))
			default:
				_, _ = w.Write([]byte(`{"success":false,"error-codes":["invalid-input-response"]}`))
			}
		}))
		defer srv.Close()

		v := NewTurnstileVerifierWithOptions(TurnstileOptions{
			SecretKey:  "turnstile-secret",
			Env:        "production",
			VerifyURL:  srv.URL,
			HTTPClient: srv.Client(),
		})

		if err := v.Verify(context.Background(), "good-token", "203.0.113.5"); err != nil {
			t.Fatalf("expected valid token to pass, got %v", err)
		}
		if err := v.Verify(context.Background(), "bad-token", "203.0.113.5"); !errors.Is(err, ErrTurnstileFailed) {
			t.Fatalf("expected ErrTurnstileFailed for bad token, got %v", err)
		}
		err500 := v.Verify(context.Background(), "upstream-500", "203.0.113.5")
		if !errors.Is(err500, ErrTurnstileFailed) {
			t.Fatalf("expected ErrTurnstileFailed for 500, got %v", err500)
		}
		if strings.Contains(err500.Error(), "internal-upstream-secret-leak") {
			t.Fatalf("error leaked upstream body: %v", err500)
		}
	})
}

func TestSupabaseAuthProvisionerHTTP(t *testing.T) {
	t.Run("fails closed when unconfigured", func(t *testing.T) {
		p := NewSupabaseAuthProvisioner("", "", "", nil)
		if _, err := p.CreateUser(context.Background(), CreateAuthUserInput{Email: "a@b.edu"}); !errors.Is(err, ErrAuthProvisionerUnavailable) {
			t.Fatalf("CreateUser err = %v, want ErrAuthProvisionerUnavailable", err)
		}
		if err := p.DeleteUser(context.Background(), testUserID); !errors.Is(err, ErrAuthProvisionerUnavailable) {
			t.Fatalf("DeleteUser err = %v, want ErrAuthProvisionerUnavailable", err)
		}
		if err := p.UpdateUserPassword(context.Background(), testUserID, "Fake-Temp-Pass-0000"); !errors.Is(err, ErrAuthProvisionerUnavailable) {
			t.Fatalf("UpdateUserPassword err = %v, want ErrAuthProvisionerUnavailable", err)
		}
		if _, err := p.SignInWithPassword(context.Background(), "a@b.edu", "Fake-Temp-Pass-0000"); !errors.Is(err, ErrAuthProvisionerUnavailable) {
			t.Fatalf("SignInWithPassword err = %v, want ErrAuthProvisionerUnavailable", err)
		}
		if err := p.LogoutOthers(context.Background(), "tok", testUserID); !errors.Is(err, ErrAuthProvisionerUnavailable) {
			t.Fatalf("LogoutOthers err = %v, want ErrAuthProvisionerUnavailable", err)
		}
		if _, _, err := p.FindUserByEmail(context.Background(), "a@b.edu"); !errors.Is(err, ErrAuthProvisionerUnavailable) {
			t.Fatalf("FindUserByEmail err = %v, want ErrAuthProvisionerUnavailable", err)
		}
	})

	t.Run("CreateUser, DeleteUser, UpdateUserPassword, FindUserByEmail", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "Bearer svc-secret" || r.Header.Get("apikey") != "svc-secret" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			switch {
			case r.Method == http.MethodPost && r.URL.Path == "/auth/v1/admin/users":
				var body supabaseAdminCreateUserRequest
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				if !body.EmailConfirm {
					t.Errorf("expected email_confirm=true")
				}
				if _, hasRole := body.AppMetadata["role"]; hasRole {
					t.Errorf("app_metadata must NOT contain role at creation")
				}
				if _, hasApex := body.AppMetadata["is_apex_admin"]; hasApex {
					t.Errorf("app_metadata must NOT contain is_apex_admin at creation")
				}
				if _, hasTenant := body.AppMetadata["tenant_id"]; hasTenant {
					t.Errorf("app_metadata must NOT contain tenant_id in single-university schema")
				}
				if body.Email == "dup@christuniversity.in" {
					w.WriteHeader(http.StatusUnprocessableEntity)
					_, _ = w.Write([]byte(`{"msg":"User already registered"}`))
					return
				}
				if body.Email == "boom@christuniversity.in" {
					w.WriteHeader(http.StatusInternalServerError)
					_, _ = w.Write([]byte(`RAW_UPSTREAM_BODY_DO_NOT_LEAK`))
					return
				}
				w.WriteHeader(http.StatusCreated)
				_, _ = w.Write([]byte(`{"id":"` + testUserID + `"}`))

			case r.Method == http.MethodPut && r.URL.Path == "/auth/v1/admin/users/"+testUserID:
				var body supabaseAdminUpdatePasswordRequest
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Password != "Fake-New-Pass-0001" {
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write([]byte(`{"id":"` + testUserID + `"}`))

			case r.Method == http.MethodDelete && r.URL.Path == "/auth/v1/admin/users/"+testUserID:
				w.WriteHeader(http.StatusOK)

			case r.Method == http.MethodGet && r.URL.Path == "/auth/v1/admin/users":
				_, _ = w.Write([]byte(`{"users":[{"id":"` + testUserID + `","email":"Alice@christuniversity.in"}]}`))

			default:
				w.WriteHeader(http.StatusNotFound)
			}
		}))
		defer srv.Close()

		p := NewSupabaseAuthProvisioner(srv.URL, "svc-secret", "anon-key", srv.Client())

		id, err := p.CreateUser(context.Background(), CreateAuthUserInput{
			Email:    "alice@christuniversity.in",
			Password: "Fake-Temp-Pass-0000",
			FullName: "Alice",
			Username: "alice",
		})
		if err != nil || id != testUserID {
			t.Fatalf("CreateUser = (%q, %v), want (%q, nil)", id, err, testUserID)
		}

		_, dupErr := p.CreateUser(context.Background(), CreateAuthUserInput{
			Email:    "dup@christuniversity.in",
			Password: "Fake-Temp-Pass-0000",
		})
		if !errors.Is(dupErr, ErrDuplicateAccount) {
			t.Fatalf("expected ErrDuplicateAccount, got %v", dupErr)
		}

		_, boomErr := p.CreateUser(context.Background(), CreateAuthUserInput{
			Email:    "boom@christuniversity.in",
			Password: "Fake-Temp-Pass-0000",
		})
		if !errors.Is(boomErr, ErrAuthProvisionUpstream) {
			t.Fatalf("expected ErrAuthProvisionUpstream, got %v", boomErr)
		}
		if strings.Contains(boomErr.Error(), "RAW_UPSTREAM_BODY_DO_NOT_LEAK") || strings.Contains(boomErr.Error(), "svc-secret") {
			t.Fatalf("CreateUser error leaked upstream body or secret: %v", boomErr)
		}

		if err := p.UpdateUserPassword(context.Background(), testUserID, "Fake-New-Pass-0001"); err != nil {
			t.Fatalf("UpdateUserPassword failed: %v", err)
		}

		foundID, ok, err := p.FindUserByEmail(context.Background(), "alice@christuniversity.in")
		if err != nil || !ok || foundID != testUserID {
			t.Fatalf("FindUserByEmail = (%q, %v, %v), want (%q, true, nil)", foundID, ok, err, testUserID)
		}
		_, notFound, err := p.FindUserByEmail(context.Background(), "other@christuniversity.in")
		if err != nil || notFound {
			t.Fatalf("FindUserByEmail missing = (%v, %v), want (false, nil)", notFound, err)
		}

		if err := p.DeleteUser(context.Background(), testUserID); err != nil {
			t.Fatalf("DeleteUser failed: %v", err)
		}
	})

	t.Run("SignInWithPassword handles 200, 400/401 invalid_grant, 403 hook inactive, and 5xx", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPost || r.URL.Path != "/auth/v1/token" || r.URL.Query().Get("grant_type") != "password" {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			if r.Header.Get("apikey") != "anon-key" || r.Header.Get("Content-Type") != "application/json" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			var req supabasePasswordGrantRequest
			_ = json.NewDecoder(r.Body).Decode(&req)
			switch req.Email {
			case "ok@christuniversity.in":
				_, _ = w.Write([]byte(`{"access_token":"jwt-tok","refresh_token":"ref-tok","expires_in":3600,"token_type":"bearer"}`))
			case "bad400@christuniversity.in":
				w.WriteHeader(http.StatusBadRequest)
				_, _ = w.Write([]byte(`{"error":"invalid_grant","error_description":"Invalid login credentials"}`))
			case "bad401@christuniversity.in":
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"error":"invalid_grant"}`))
			case "inactive-user@christuniversity.in":
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"error":"access_denied","msg":"Account is not active"}`))
			default:
				w.WriteHeader(http.StatusBadGateway)
				_, _ = w.Write([]byte(`RAW_GATEWAY_SECRET_BODY`))
			}
		}))
		defer srv.Close()

		p := NewSupabaseAuthProvisioner(srv.URL, "svc-secret", "anon-key", srv.Client())

		res, err := p.SignInWithPassword(context.Background(), "ok@christuniversity.in", "Fake-Pass-1234")
		if err != nil {
			t.Fatalf("SignInWithPassword ok failed: %v", err)
		}
		if res.AccessToken != "jwt-tok" || res.RefreshToken != "ref-tok" || res.ExpiresIn != 3600 || res.TokenType != "bearer" {
			t.Fatalf("unexpected SignInTokenResult: %+v", res)
		}

		for _, mail := range []string{"bad400@christuniversity.in", "bad401@christuniversity.in"} {
			if _, err := p.SignInWithPassword(context.Background(), mail, "Fake-Wrong-1234"); !errors.Is(err, ErrInvalidCredentials) {
				t.Fatalf("%s -> err=%v, want ErrInvalidCredentials", mail, err)
			}
		}

		if _, err := p.SignInWithPassword(context.Background(), "inactive-user@christuniversity.in", "Fake-Pass-1234"); !errors.Is(err, ErrHookAccountInactive) {
			t.Fatalf("expected ErrHookAccountInactive, got %v", err)
		}

		_, err502 := p.SignInWithPassword(context.Background(), "5xx@christuniversity.in", "Fake-Pass-1234")
		if !errors.Is(err502, ErrAuthProvisionUpstream) {
			t.Fatalf("expected ErrAuthProvisionUpstream, got %v", err502)
		}
		if strings.Contains(err502.Error(), "RAW_GATEWAY_SECRET_BODY") || strings.Contains(err502.Error(), "anon-key") {
			t.Fatalf("SignInWithPassword error leaked body or key: %v", err502)
		}
	})

	t.Run("LogoutOthers uses scope=others and falls back on 404/405/501", func(t *testing.T) {
		var mode atomic.Int32
		var adminCalls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == http.MethodPost && r.URL.Path == "/auth/v1/logout" && r.URL.Query().Get("scope") == "others" {
				if r.Header.Get("Authorization") != "Bearer caller-jwt" || r.Header.Get("apikey") != "anon-key" {
					w.WriteHeader(http.StatusUnauthorized)
					return
				}
				switch mode.Load() {
				case 0:
					w.WriteHeader(http.StatusNoContent)
				case 1:
					w.WriteHeader(http.StatusNotFound)
				case 2:
					w.WriteHeader(http.StatusMethodNotAllowed)
				case 3:
					w.WriteHeader(http.StatusNotImplemented)
				case 4:
					w.WriteHeader(http.StatusInternalServerError)
				}
				return
			}
			if r.Method == http.MethodPost && r.URL.Path == "/auth/v1/admin/users/"+testUserID+"/logout" {
				if r.Header.Get("Authorization") != "Bearer svc-secret" || r.Header.Get("apikey") != "svc-secret" {
					w.WriteHeader(http.StatusUnauthorized)
					return
				}
				adminCalls.Add(1)
				w.WriteHeader(http.StatusNoContent)
				return
			}
			w.WriteHeader(http.StatusBadRequest)
		}))
		defer srv.Close()

		p := NewSupabaseAuthProvisioner(srv.URL, "svc-secret", "anon-key", srv.Client())

		if err := p.LogoutOthers(context.Background(), "caller-jwt", testUserID); err != nil {
			t.Fatalf("direct LogoutOthers failed: %v", err)
		}
		if adminCalls.Load() != 0 {
			t.Fatalf("expected 0 admin fallback calls on 204, got %d", adminCalls.Load())
		}

		for idx, m := range []int32{1, 2, 3} {
			mode.Store(m)
			if err := p.LogoutOthers(context.Background(), "caller-jwt", testUserID); err != nil {
				t.Fatalf("fallback case %d failed: %v", idx, err)
			}
		}
		if adminCalls.Load() != 3 {
			t.Fatalf("expected 3 admin fallback calls, got %d", adminCalls.Load())
		}

		mode.Store(4)
		if err := p.LogoutOthers(context.Background(), "caller-jwt", testUserID); !errors.Is(err, ErrAuthProvisionUpstream) {
			t.Fatalf("expected ErrAuthProvisionUpstream on 500, got %v", err)
		}
	})

	t.Run("sb_secret_ keys omit Authorization Bearer and send apikey only", func(t *testing.T) {
		const fakeSecretKey = "sb_secret_fake_test_key_0000"
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("apikey") != fakeSecretKey {
				t.Fatalf("expected apikey %q, got %q", fakeSecretKey, r.Header.Get("apikey"))
			}
			if gotAuth := r.Header.Get("Authorization"); gotAuth != "" {
				t.Fatalf("expected empty Authorization header for sb_secret_ key, got %q", gotAuth)
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"id":"` + testUserID + `"}`))
		}))
		defer srv.Close()

		p := NewSupabaseAuthProvisioner(srv.URL, fakeSecretKey, "sb_publishable_fake_0000", srv.Client())
		if err := p.UpdateUserPassword(context.Background(), testUserID, "Fake-New-Pass-9876"); err != nil {
			t.Fatalf("UpdateUserPassword with sb_secret_ failed: %v", err)
		}
	})
}

func TestLoginHandler(t *testing.T) {
	activeAccount := LoginAccount{
		UserID:   testUserID,
		Email:    "alice@christuniversity.in",
		FullName: "Alice Doe",
		Role:     "viewer",
		IsAdmin:  false,
		Active:   true,
	}

	newHandler := func(repo AuthRepository, prov AuthProvisioner, ts HumanVerifier, dummy func(context.Context)) *Handler {
		return NewHandler(HandlerOptions{
			Repo:          repo,
			Turnstile:     ts,
			Provisioner:   prov,
			MaxFailures:   5,
			LockoutWindow: 15 * time.Minute,
			DummyWork:     dummy,
		})
	}

	t.Run("400 and 413 payload validation", func(t *testing.T) {
		h := newHandler(&mockAuthRepo{}, &mockProvisioner{}, &stubTurnstile{}, func(context.Context) {})
		badBodies := []string{
			`[]`,
			`{"identifier":""}`,
			`{"identifier":"admin' OR '1'='1","password":"Fake-Pass-0000"}`,
			`{"identifier":"alice.iqac","password":""}`,
			`{"identifier":"alice.iqac","password":"` + strings.Repeat("a", 129) + `"}`,
			`{"identifier":"alice.iqac","password":"bad\u0000pass"}`,
			`{"identifier":"alice.iqac","password":"Fake-Pass-0000","tenant_slug":"bad slug!"}`,
			`{"identifier":"alice.iqac","password":"Fake-Pass-0000"}{"extra":1}`,
			`{"identifier":"alice.iqac","password":"Fake-Pass-0000"}garbage`,
			`{"identifier":"alice.iqac","password":"Fake-Pass-0000","role":"admin"}`,
		}
		for _, body := range badBodies {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(body))
			rec := httptest.NewRecorder()
			h.Login(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("body=%s -> status=%d, want 400; resp=%s", body, rec.Code, rec.Body.String())
			}
		}

		oversized := `{"identifier":"alice.iqac","password":"` + strings.Repeat("a", 40*1024) + `"}`
		reqBig := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(oversized))
		recBig := httptest.NewRecorder()
		h.Login(recBig, reqBig)
		if recBig.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("oversized status = %d, want 413", recBig.Code)
		}
	})

	t.Run("403 human_verification_failed when Turnstile fails or is nil", func(t *testing.T) {
		prov := &mockProvisioner{}
		ts := &stubTurnstile{err: ErrTurnstileFailed}
		cidrs, _ := ParseTrustedProxyCIDRs("10.0.0.0/8")
		h := NewHandler(HandlerOptions{
			Repo:         &mockAuthRepo{},
			Turnstile:    ts,
			Provisioner:  prov,
			TrustedCIDRs: cidrs,
			DummyWork:    func(context.Context) {},
		})

		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{
			"identifier":"alice.iqac","password":"Fake-Pass-0000","turnstile_token":"bad"
		}`))
		req.RemoteAddr = "10.0.0.5:12345"
		req.Header.Set("X-Forwarded-For", "198.51.100.1, 203.0.113.9")
		rec := httptest.NewRecorder()
		h.Login(rec, req)

		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want 403; body=%s", rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), `"error":"human_verification_failed"`) {
			t.Fatalf("unexpected error body: %s", rec.Body.String())
		}
		if ts.gotIP != "203.0.113.9" {
			t.Fatalf("Turnstile received IP %q, want rightmost untrusted 203.0.113.9", ts.gotIP)
		}
		if prov.signInCalls != 0 {
			t.Fatalf("provisioner must not be called on Turnstile failure")
		}
	})

	t.Run("429 too_many_attempts on email or IP lockout even with valid password", func(t *testing.T) {
		cases := []struct {
			name          string
			emailFailures int64
			ipFailures    int64
		}{
			{"email locked", 5, 0},
			{"ip locked", 0, 50},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				repo := &mockAuthRepo{
					account:       activeAccount,
					found:         true,
					emailFailures: tc.emailFailures,
					ipFailures:    tc.ipFailures,
				}
				prov := &mockProvisioner{
					signInRes: SignInTokenResult{AccessToken: "tok", RefreshToken: "ref", ExpiresIn: 3600, TokenType: "bearer"},
				}
				h := newHandler(repo, prov, &stubTurnstile{}, func(context.Context) {})

				req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{
					"identifier":"alice.iqac","password":"Fake-Valid-Pass-0000","turnstile_token":"ok"
				}`))
				req.RemoteAddr = "192.0.2.10:5555"
				rec := httptest.NewRecorder()
				h.Login(rec, req)

				if rec.Code != http.StatusTooManyRequests {
					t.Fatalf("status = %d, want 429; body=%s", rec.Code, rec.Body.String())
				}
				var out tooManyAttemptsErrorBody
				if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
					t.Fatalf("unmarshal 429 body failed: %v", err)
				}
				if out.Error != "too_many_attempts" || out.RetryAfterSeconds != 900 {
					t.Fatalf("unexpected 429 body: %+v", out)
				}
				if prov.signInCalls != 0 {
					t.Fatalf("SignInWithPassword must NOT be called while locked")
				}
				if len(repo.events) != 1 || repo.events[0].Result != LoginResultLocked {
					t.Fatalf("expected 1 locked login_event, got %+v", repo.events)
				}
			})
		}
	})

	t.Run("anti-enumeration: unknown user runs dummy work and matches wrong-password 401", func(t *testing.T) {
		var dummyCalls int
		repoUnknown := &mockAuthRepo{found: false}
		provUnknown := &mockProvisioner{}
		hUnknown := newHandler(repoUnknown, provUnknown, &stubTurnstile{}, func(context.Context) { dummyCalls++ })

		reqUnknown := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{
			"identifier":"nobody@christuniversity.in","password":"Fake-Wrong-Pass-0000","turnstile_token":"ok"
		}`))
		reqUnknown.RemoteAddr = "192.0.2.20:1111"
		recUnknown := httptest.NewRecorder()
		hUnknown.Login(recUnknown, reqUnknown)

		repoWrong := &mockAuthRepo{account: activeAccount, found: true}
		provWrong := &mockProvisioner{signInErr: ErrInvalidCredentials}
		hWrong := newHandler(repoWrong, provWrong, &stubTurnstile{}, func(context.Context) {})

		reqWrong := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{
			"identifier":"alice.iqac","password":"Fake-Wrong-Pass-0000","turnstile_token":"ok"
		}`))
		reqWrong.RemoteAddr = "192.0.2.20:1111"
		recWrong := httptest.NewRecorder()
		hWrong.Login(recWrong, reqWrong)

		if dummyCalls != 1 {
			t.Fatalf("expected DummyWork to run once for unknown user, got %d", dummyCalls)
		}
		if recUnknown.Code != http.StatusUnauthorized || recWrong.Code != http.StatusUnauthorized {
			t.Fatalf("statuses = (%d, %d), want (401, 401)", recUnknown.Code, recWrong.Code)
		}
		if recUnknown.Body.String() != recWrong.Body.String() {
			t.Fatalf("unknown user body %s != wrong password body %s", recUnknown.Body.String(), recWrong.Body.String())
		}
		if len(repoUnknown.events) != 1 || repoUnknown.events[0].Result != LoginResultFailure || repoUnknown.events[0].UserID != nil {
			t.Fatalf("expected NULL-user failure event for unknown user, got %+v", repoUnknown.events)
		}
	})

	t.Run("anti-enumeration & ordering: wrong password returns 401 even for inactive or expired accounts", func(t *testing.T) {
		inactiveAcc := activeAccount
		inactiveAcc.Active = false
		repo := &mockAuthRepo{
			account:   inactiveAcc,
			found:     true,
			gateState: GateState{Exists: true, Active: false, MustChangePassword: true, TempExpired: true},
		}
		prov := &mockProvisioner{signInErr: ErrInvalidCredentials}
		h := newHandler(repo, prov, &stubTurnstile{}, func(context.Context) {})

		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{
			"identifier":"alice.iqac","password":"Fake-Wrong-Pass-0000","turnstile_token":"ok"
		}`))
		rec := httptest.NewRecorder()
		h.Login(rec, req)

		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401; body=%s", rec.Code, rec.Body.String())
		}
		if repo.gateCalls != 0 {
			t.Fatalf("GetGateState must NOT run when password is invalid")
		}
	})

	t.Run("403 account_inactive after password verification (hook 403 or DB gate)", func(t *testing.T) {
		for _, tc := range []struct {
			name      string
			signInErr error
			gate      GateState
		}{
			{"hook account inactive", ErrHookAccountInactive, GateState{Exists: true, Active: false}},
			{"db inactive with 200 token", nil, GateState{Exists: true, Active: false}},
		} {
			t.Run(tc.name, func(t *testing.T) {
				repo := &mockAuthRepo{
					account:   activeAccount,
					found:     true,
					gateState: tc.gate,
				}
				prov := &mockProvisioner{
					signInRes: SignInTokenResult{AccessToken: "jwt"},
					signInErr: tc.signInErr,
				}
				h := newHandler(repo, prov, &stubTurnstile{}, func(context.Context) {})

				req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{
					"identifier":"alice.iqac","password":"Fake-Right-Pass-0000","turnstile_token":"ok"
				}`))
				rec := httptest.NewRecorder()
				h.Login(rec, req)

				if rec.Code != http.StatusForbidden {
					t.Fatalf("status = %d, want 403; body=%s", rec.Code, rec.Body.String())
				}
				if !strings.Contains(rec.Body.String(), `"error":"account_inactive"`) {
					t.Fatalf("unexpected error body: %s", rec.Body.String())
				}
				if len(repo.events) != 1 || repo.events[0].Result != LoginResultDisabled {
					t.Fatalf("expected disabled event, got %+v", repo.events)
				}
			})
		}
	})

	t.Run("403 temp_password_expired only after password succeeds", func(t *testing.T) {
		repo := &mockAuthRepo{
			account: activeAccount,
			found:   true,
			gateState: GateState{
				Exists:             true,
				Active:             true,
				MustChangePassword: true,
				TempExpired:        true,
			},
		}
		prov := &mockProvisioner{
			signInRes: SignInTokenResult{AccessToken: "jwt", RefreshToken: "ref", ExpiresIn: 3600, TokenType: "bearer"},
		}
		h := newHandler(repo, prov, &stubTurnstile{}, func(context.Context) {})

		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{
			"identifier":"alice.iqac","password":"Fake-Temp-Pass-0000","turnstile_token":"ok"
		}`))
		rec := httptest.NewRecorder()
		h.Login(rec, req)

		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want 403; body=%s", rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), `"error":"temp_password_expired"`) {
			t.Fatalf("unexpected body: %s", rec.Body.String())
		}
		if len(repo.events) != 1 || repo.events[0].Result != LoginResultFailure {
			t.Fatalf("expected failure event, got %+v", repo.events)
		}
		if repo.touchCalls != 0 {
			t.Fatalf("touch_last_login must not run on expired temp password")
		}
	})

	t.Run("200 LoginResponse on valid login (with must_change_password=true and false)", func(t *testing.T) {
		for _, mustChange := range []bool{true, false} {
			repo := &mockAuthRepo{
				account: activeAccount,
				found:   true,
				gateState: GateState{
					Exists:             true,
					Active:             true,
					MustChangePassword: mustChange,
					TempExpired:        false,
				},
			}
			prov := &mockProvisioner{
				signInRes: SignInTokenResult{
					AccessToken:  "access-jwt-123",
					RefreshToken: "refresh-tok-456",
					ExpiresIn:    3600,
					TokenType:    "bearer",
				},
			}
			h := newHandler(repo, prov, &stubTurnstile{}, func(context.Context) {})

			req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{
				"identifier":" Alice.IQAC ","password":"Fake-Valid-Pass-0000","turnstile_token":"ok"
			}`))
			rec := httptest.NewRecorder()
			h.Login(rec, req)

			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
			}
			var out LoginResponse
			if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
				t.Fatalf("unmarshal LoginResponse: %v", err)
			}
			if out.AccessToken != "access-jwt-123" || out.RefreshToken != "refresh-tok-456" ||
				out.ExpiresIn != 3600 || out.TokenType != "bearer" ||
				out.MustChangePassword != mustChange ||
				out.User.ID != testUserID || out.User.Email != "alice@christuniversity.in" {
				t.Fatalf("unexpected LoginResponse: %+v", out)
			}
			if repo.gotIdent != "alice.iqac" {
				t.Fatalf("unexpected lookup normalization: ident=%q", repo.gotIdent)
			}
			if repo.gotCountEmail != "alice@christuniversity.in" {
				t.Fatalf("expected lockout check against resolved email, got %q", repo.gotCountEmail)
			}
			if repo.touchCalls != 1 {
				t.Fatalf("expected 1 TouchLastLogin call, got %d", repo.touchCalls)
			}
			if len(repo.events) != 1 || repo.events[0].Result != LoginResultSuccess {
				t.Fatalf("expected 1 success event, got %+v", repo.events)
			}
		}
	})

	t.Run("502 upstream_error when Supabase SignInWithPassword fails unexpectedly", func(t *testing.T) {
		repo := &mockAuthRepo{account: activeAccount, found: true}
		prov := &mockProvisioner{signInErr: ErrAuthProvisionUpstream}
		h := newHandler(repo, prov, &stubTurnstile{}, func(context.Context) {})

		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{
			"identifier":"alice.iqac","password":"Fake-Valid-Pass-0000","turnstile_token":"ok"
		}`))
		rec := httptest.NewRecorder()
		h.Login(rec, req)

		if rec.Code != http.StatusBadGateway {
			t.Fatalf("status = %d, want 502; body=%s", rec.Code, rec.Body.String())
		}
	})
}

func TestChangePasswordHandler(t *testing.T) {
	claims := Claims{
		UserID: testUserID,
		Role:   "viewer",
		Email:  "alice@christuniversity.in",
	}

	withAuth := func(req *http.Request, token string) *http.Request {
		req = req.WithContext(WithClaims(req.Context(), claims))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		return req
	}

	t.Run("401 when claims or bearer token missing", func(t *testing.T) {
		h := NewHandler(HandlerOptions{Repo: &mockAuthRepo{gateState: activeGate}, Provisioner: &mockProvisioner{}})

		rec1 := httptest.NewRecorder()
		h.ChangePassword(rec1, httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(`{"new_password":"Fake-Strong-Pass-9999"}`)))
		if rec1.Code != http.StatusUnauthorized {
			t.Fatalf("missing claims status = %d, want 401", rec1.Code)
		}

		rec2 := httptest.NewRecorder()
		req2 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(`{"new_password":"Fake-Strong-Pass-9999"}`))
		req2 = req2.WithContext(WithClaims(req2.Context(), claims))
		h.ChangePassword(rec2, req2)
		if rec2.Code != http.StatusUnauthorized {
			t.Fatalf("missing bearer token status = %d, want 401", rec2.Code)
		}
	})

	t.Run("400 weak_password on S2 policy violations before calling provisioner", func(t *testing.T) {
		cases := []struct {
			name       string
			pw         string
			wantReason string
		}{
			{"too short", "Short1!", "min_length_12"},
			{"too long", strings.Repeat("x", 129), "max_length_72"},
			{"control char", "Fake-Good\x00Pass-01", "invalid_control_chars"},
			{"contains email local part", "My-ALICE-Pass-2026!", "contains_email_local_part"},
			{"contains username", "My-IqAc_User-Pass-9!", "contains_username"},
			{"common password", "Password123456", "common_password"},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				repo := &mockAuthRepo{pwEmail: "alice@christuniversity.in", pwUsername: "iqac_user", gateState: activeGate}
				prov := &mockProvisioner{}
				h := NewHandler(HandlerOptions{Repo: repo, Provisioner: prov})

				body, _ := json.Marshal(ChangePasswordRequest{NewPassword: tc.pw})
				req := withAuth(httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", bytes.NewReader(body)), "caller-jwt")
				rec := httptest.NewRecorder()
				h.ChangePassword(rec, req)

				if rec.Code != http.StatusBadRequest {
					t.Fatalf("status = %d, want 400; body=%s", rec.Code, rec.Body.String())
				}
				var out weakPasswordErrorBody
				if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
					t.Fatalf("unmarshal 400: %v", err)
				}
				if out.Error != "weak_password" || !slices.Contains(out.Reasons, tc.wantReason) {
					t.Fatalf("unexpected weak_password body: %+v, want reason %q", out, tc.wantReason)
				}
				if strings.Contains(rec.Body.String(), tc.pw) {
					t.Fatalf("response echoed candidate password")
				}
				if prov.signInCalls != 0 || prov.updateCalls != 0 || repo.completeCalls != 0 {
					t.Fatalf("must not mutate Supabase or DB on weak password")
				}
			})
		}
	})

	t.Run("400 weak_password must_differ_from_current when SignInWithPassword succeeds", func(t *testing.T) {
		repo := &mockAuthRepo{pwEmail: "alice@christuniversity.in", pwUsername: "iqac_user", gateState: activeGate}
		prov := &mockProvisioner{signInErr: nil} // password matched current!
		h := NewHandler(HandlerOptions{Repo: repo, Provisioner: prov})

		req := withAuth(httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(`{"new_password":"Fake-Current-Pass-0001"}`)), "caller-jwt")
		rec := httptest.NewRecorder()
		h.ChangePassword(rec, req)

		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want 400; body=%s", rec.Code, rec.Body.String())
		}
		var out weakPasswordErrorBody
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		if out.Error != "weak_password" || !slices.Contains(out.Reasons, "must_differ_from_current") {
			t.Fatalf("unexpected body: %+v", out)
		}
		if prov.updateCalls != 0 || repo.completeCalls != 0 {
			t.Fatalf("must not update password when same as current")
		}
	})

	t.Run("502 upstream_error on SignInWithPassword or UpdateUserPassword failure", func(t *testing.T) {
		repo := &mockAuthRepo{pwEmail: "alice@christuniversity.in", pwUsername: "iqac_user", gateState: activeGate}
		prov1 := &mockProvisioner{signInErr: ErrAuthProvisionUpstream}
		h1 := NewHandler(HandlerOptions{Repo: repo, Provisioner: prov1})

		req1 := withAuth(httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(`{"new_password":"Fake-Strong-Pass-9999"}`)), "caller-jwt")
		rec1 := httptest.NewRecorder()
		h1.ChangePassword(rec1, req1)
		if rec1.Code != http.StatusBadGateway {
			t.Fatalf("signIn upstream error status = %d, want 502", rec1.Code)
		}

		prov2 := &mockProvisioner{signInErr: ErrInvalidCredentials, updateErr: ErrAuthProvisionUpstream}
		h2 := NewHandler(HandlerOptions{Repo: repo, Provisioner: prov2})
		req2 := withAuth(httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(`{"new_password":"Fake-Strong-Pass-9999"}`)), "caller-jwt")
		rec2 := httptest.NewRecorder()
		h2.ChangePassword(rec2, req2)
		if rec2.Code != http.StatusBadGateway {
			t.Fatalf("update upstream error status = %d, want 502", rec2.Code)
		}
		if repo.completeCalls != 0 {
			t.Fatalf("DB must not be updated when Supabase UpdateUserPassword fails")
		}
	})

	t.Run("500 internal_error and 503 service_unavailable when ChangePassword fails", func(t *testing.T) {
		repo := &mockAuthRepo{
			pwEmail:     "alice@christuniversity.in",
			pwUsername:  "iqac_user",
			gateState:   activeGate,
			completeErr: errors.New("db write error"),
		}
		prov := &mockProvisioner{signInErr: ErrInvalidCredentials}
		h := NewHandler(HandlerOptions{Repo: repo, Provisioner: prov})

		req := withAuth(httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(`{"new_password":"Fake-Strong-Pass-9999"}`)), "caller-jwt")
		rec := httptest.NewRecorder()
		h.ChangePassword(rec, req)

		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500; body=%s", rec.Code, rec.Body.String())
		}
		if prov.logoutCalls != 0 {
			t.Fatalf("LogoutOthers must not run when DB commit fails")
		}

		repo.completeErr = db.ErrPoolUnavailable
		recPool := httptest.NewRecorder()
		reqPool := withAuth(httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(`{"new_password":"Fake-Strong-Pass-9999"}`)), "caller-jwt")
		h.ChangePassword(recPool, reqPool)
		if recPool.Code != http.StatusServiceUnavailable {
			t.Fatalf("pool unavailable status = %d, want 503; body=%s", recPool.Code, recPool.Body.String())
		}
	})

	t.Run("204 No Content updates Supabase, commits DB, and calls LogoutOthers", func(t *testing.T) {
		for _, logoutErr := range []error{nil, ErrAuthProvisionUpstream} {
			repo := &mockAuthRepo{pwEmail: "alice@christuniversity.in", pwUsername: "iqac_user", gateState: activeGate}
			prov := &mockProvisioner{signInErr: ErrInvalidCredentials, logoutErr: logoutErr}
			h := NewHandler(HandlerOptions{Repo: repo, Provisioner: prov})

			req := withAuth(httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(`{"new_password":"Fake-Strong-Pass-9999"}`)), "caller-jwt-token")
			rec := httptest.NewRecorder()
			h.ChangePassword(rec, req)

			if rec.Code != http.StatusNoContent {
				t.Fatalf("status = %d, want 204; body=%s", rec.Code, rec.Body.String())
			}
			if prov.gotUpdateID != testUserID || prov.gotUpdatePW != "Fake-Strong-Pass-9999" {
				t.Fatalf("unexpected UpdateUserPassword args: id=%q", prov.gotUpdateID)
			}
			if repo.completeCalls != 1 {
				t.Fatalf("expected 1 ChangePassword call, got %d", repo.completeCalls)
			}
			if prov.logoutCalls != 1 || prov.gotLogoutTok != "caller-jwt-token" || prov.gotLogoutUID != testUserID {
				t.Fatalf("unexpected LogoutOthers call: calls=%d tok=%q uid=%q", prov.logoutCalls, prov.gotLogoutTok, prov.gotLogoutUID)
			}
		}
	})

	t.Run("400 bad_request on unknown fields or trailing garbage", func(t *testing.T) {
		h := NewHandler(HandlerOptions{Repo: &mockAuthRepo{gateState: activeGate}, Provisioner: &mockProvisioner{}})
		for _, payload := range []string{
			`{"new_password":"Fake-Strong-Pass-9999","extra":true}`,
			`{"new_password":"Fake-Strong-Pass-9999"}garbage`,
			`{"new_password":"Fake-Strong-Pass-9999"}{"more":1}`,
		} {
			req := withAuth(httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(payload)), "caller-jwt")
			rec := httptest.NewRecorder()
			h.ChangePassword(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("payload=%s status = %d, want 400; body=%s", payload, rec.Code, rec.Body.String())
			}
		}
	})

	t.Run("413 payload_too_large on oversized body", func(t *testing.T) {
		h := NewHandler(HandlerOptions{Repo: &mockAuthRepo{gateState: activeGate}, Provisioner: &mockProvisioner{}})
		oversized := `{"new_password":"` + strings.Repeat("a", 40*1024) + `"}`
		req := withAuth(httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(oversized)), "caller-jwt")
		rec := httptest.NewRecorder()
		h.ChangePassword(rec, req)
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("status = %d, want 413", rec.Code)
		}
	})
}

var _ net.IP
