package auth

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

type mockAuthRepo struct {
	resolveEmail string
	resolveErr   error
	gotIdent     string
	gotSlug      *string

	tenantID      string
	tenantErr     error
	availErr      error
	createProfile SignupResponse
	createErr     error
	gotProfile    CreateProfileInput
	createCalls   int
}

func (m *mockAuthRepo) ResolveLoginEmail(_ context.Context, identifier string, tenantSlug *string) (string, error) {
	m.gotIdent = identifier
	m.gotSlug = tenantSlug
	if m.resolveErr != nil {
		return "", m.resolveErr
	}
	return m.resolveEmail, nil
}

func (m *mockAuthRepo) LookupActiveTenantForSignup(_ context.Context, _ string) (string, error) {
	if m.tenantErr != nil {
		return "", m.tenantErr
	}
	if m.tenantID == "" {
		return testTenantID, nil
	}
	return m.tenantID, nil
}

func (m *mockAuthRepo) CheckAccountAvailable(_ context.Context, _, _, _ string) error {
	return m.availErr
}

func (m *mockAuthRepo) CreateProfile(_ context.Context, input CreateProfileInput) (SignupResponse, error) {
	m.createCalls++
	m.gotProfile = input
	if m.createErr != nil {
		return SignupResponse{}, m.createErr
	}
	if m.createProfile.UserID != "" {
		return m.createProfile, nil
	}
	return SignupResponse{
		UserID:      input.UserID,
		TenantID:    input.TenantID,
		FullName:    input.FullName,
		Username:    input.Username,
		Email:       input.Email,
		Role:        input.Role,
		IsApexAdmin: input.IsApexAdmin,
		Active:      true,
	}, nil
}

type mockProvisioner struct {
	userID      string
	createErr   error
	deleteErr   error
	createCalls int
	deleteCalls int
	gotInput    CreateAuthUserInput
	deletedID   string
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

func TestTurnstileVerifier(t *testing.T) {
	t.Run("skips cleanly when secret is empty in development", func(t *testing.T) {
		v := NewTurnstileVerifier("", "development")
		if err := v.Verify(context.Background(), "", "127.0.0.1"); err != nil {
			t.Fatalf("expected nil when secret is empty, got %v", err)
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

	t.Run("configured verifier validates against siteverify endpoint", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if err := r.ParseForm(); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if r.FormValue("secret") != "turnstile-secret" {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if r.FormValue("response") == "good-token" {
				_, _ = w.Write([]byte(`{"success":true}`))
				return
			}
			_, _ = w.Write([]byte(`{"success":false,"error-codes":["invalid-input-response"]}`))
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
	})
}

func TestSupabaseAuthProvisionerHTTP(t *testing.T) {
	t.Run("fails closed when unconfigured", func(t *testing.T) {
		p := NewSupabaseAuthProvisioner("", "", nil)
		_, err := p.CreateUser(context.Background(), CreateAuthUserInput{Email: "a@b.edu"})
		if !errors.Is(err, ErrAuthProvisionerUnavailable) {
			t.Fatalf("expected ErrAuthProvisionerUnavailable, got %v", err)
		}
	})

	t.Run("creates and deletes user via Supabase Auth Admin API", func(t *testing.T) {
		var sawAuthHeader, sawAPIKey string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			sawAuthHeader = r.Header.Get("Authorization")
			sawAPIKey = r.Header.Get("apikey")
			if r.Method == http.MethodPost && r.URL.Path == "/auth/v1/admin/users" {
				var body supabaseAdminCreateUserRequest
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				if body.Email == "dup@christuniversity.in" {
					w.WriteHeader(http.StatusUnprocessableEntity)
					_, _ = w.Write([]byte(`{"msg":"User already registered"}`))
					return
				}
				w.WriteHeader(http.StatusCreated)
				_, _ = w.Write([]byte(`{"id":"` + testUserID + `"}`))
				return
			}
			if r.Method == http.MethodDelete && r.URL.Path == "/auth/v1/admin/users/"+testUserID {
				w.WriteHeader(http.StatusOK)
				return
			}
			w.WriteHeader(http.StatusNotFound)
		}))
		defer srv.Close()

		p := NewSupabaseAuthProvisioner(srv.URL, "svc-secret", srv.Client())
		id, err := p.CreateUser(context.Background(), CreateAuthUserInput{
			Email:       "alice@christuniversity.in",
			Password:    "Password123!",
			FullName:    "Alice",
			Username:    "alice",
			TenantID:    testTenantID,
			Role:        "owner",
			IsApexAdmin: false,
		})
		if err != nil {
			t.Fatalf("CreateUser failed: %v", err)
		}
		if id != testUserID {
			t.Fatalf("userID = %q, want %q", id, testUserID)
		}
		if sawAuthHeader != "Bearer svc-secret" || sawAPIKey != "svc-secret" {
			t.Fatalf("unexpected service role headers: auth=%q apikey=%q", sawAuthHeader, sawAPIKey)
		}

		_, dupErr := p.CreateUser(context.Background(), CreateAuthUserInput{Email: "dup@christuniversity.in"})
		if !errors.Is(dupErr, ErrDuplicateAccount) {
			t.Fatalf("expected ErrDuplicateAccount on 422, got %v", dupErr)
		}

		if err := p.DeleteUser(context.Background(), testUserID); err != nil {
			t.Fatalf("DeleteUser failed: %v", err)
		}
	})
}

func TestResolveLoginHandler(t *testing.T) {
	t.Run("200 resolves username and optional tenant_slug", func(t *testing.T) {
		repo := &mockAuthRepo{resolveEmail: "alice@christuniversity.in"}
		h := NewHandler(HandlerOptions{Repo: repo})

		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/resolve-login", strings.NewReader(`{"identifier":" Alice.IQAC ","tenant_slug":" CHRIST-BLR "}`))
		rec := httptest.NewRecorder()
		h.ResolveLogin(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		if repo.gotIdent != "alice.iqac" || repo.gotSlug == nil || *repo.gotSlug != "christ-blr" {
			t.Fatalf("unexpected normalized args: ident=%q slug=%v", repo.gotIdent, repo.gotSlug)
		}
		var out ResolveLoginResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("unmarshal response: %v", err)
		}
		if out.Email != "alice@christuniversity.in" {
			t.Errorf("email = %q, want alice@christuniversity.in", out.Email)
		}
	})

	t.Run("200 resolves username field fallback", func(t *testing.T) {
		repo := &mockAuthRepo{resolveEmail: "alice@christuniversity.in"}
		h := NewHandler(HandlerOptions{Repo: repo})

		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/resolve-login", strings.NewReader(`{"username":"alice.iqac","tenant_slug":"christ-blr"}`))
		rec := httptest.NewRecorder()
		h.ResolveLogin(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		if repo.gotIdent != "alice.iqac" {
			t.Fatalf("gotIdent = %q, want alice.iqac", repo.gotIdent)
		}
	})

	t.Run("401 invalid_credentials when not found", func(t *testing.T) {
		repo := &mockAuthRepo{resolveErr: ErrInvalidCredentials}
		h := NewHandler(HandlerOptions{Repo: repo})

		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/resolve-login", strings.NewReader(`{"identifier":"unknown_user"}`))
		rec := httptest.NewRecorder()
		h.ResolveLogin(rec, req)

		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401; body=%s", rec.Code, rec.Body.String())
		}
		var body map[string]string
		_ = json.Unmarshal(rec.Body.Bytes(), &body)
		if body["error"] != "invalid_credentials" {
			t.Errorf("error = %q, want invalid_credentials", body["error"])
		}
	})

	t.Run("400 rejects SQLi / unsafe identifier and tenant_slug characters", func(t *testing.T) {
		h := NewHandler(HandlerOptions{Repo: &mockAuthRepo{}})
		badPayloads := []string{
			`{"identifier":""}`,
			`{"identifier":"admin' OR '1'='1"}`,
			`{"identifier":"alice; DROP TABLE profiles;--"}`,
			`{"identifier":"ab"}`,
			`{"identifier":"alice@christuniversity.in","tenant_slug":"bad slug!"}`,
			`{"identifier":"alice@christuniversity.in"}{"extra":true}`,
		}
		for _, payload := range badPayloads {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/resolve-login", strings.NewReader(payload))
			rec := httptest.NewRecorder()
			h.ResolveLogin(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("payload %s -> status %d, want 400; body=%s", payload, rec.Code, rec.Body.String())
			}
		}
	})
}

func TestSignupHandler(t *testing.T) {
	t.Run("201 creates normal user with role=owner and is_apex_admin=false", func(t *testing.T) {
		repo := &mockAuthRepo{}
		prov := &mockProvisioner{}
		h := NewHandler(HandlerOptions{
			Repo:                 repo,
			Turnstile:            NewTurnstileVerifier("", "development"),
			Provisioner:          prov,
			AdminProvisionSecret: "top-secret-admin-code",
		})

		body := `{
			"full_name":"Dr. Priya Nair",
			"username":"Priya.Nair",
			"email":"Priya@christuniversity.in",
			"tenant_slug":"christ-blr",
			"password":"StrongPassword123!",
			"account_type":"user"
		}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/signup", strings.NewReader(body))
		rec := httptest.NewRecorder()
		h.Signup(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want 201; body=%s", rec.Code, rec.Body.String())
		}
		if prov.createCalls != 1 || prov.gotInput.Role != "owner" || prov.gotInput.IsApexAdmin {
			t.Fatalf("unexpected AuthProvisioner input: calls=%d input=%+v", prov.createCalls, prov.gotInput)
		}
		if repo.createCalls != 1 || repo.gotProfile.Role != "owner" || repo.gotProfile.IsApexAdmin {
			t.Fatalf("unexpected profile input: calls=%d input=%+v", repo.createCalls, repo.gotProfile)
		}
	})

	t.Run("admin signup fails closed with 403 and NEVER falls back to normal user", func(t *testing.T) {
		cases := []struct {
			name   string
			secret string
			code   string
		}{
			{"secret unconfigured", "", "anything"},
			{"missing admin_code", "super-admin-code", ""},
			{"wrong admin_code", "super-admin-code", "wrong-code"},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				repo := &mockAuthRepo{}
				prov := &mockProvisioner{}
				h := NewHandler(HandlerOptions{
					Repo:                 repo,
					Turnstile:            NewTurnstileVerifier("", "development"),
					Provisioner:          prov,
					AdminProvisionSecret: tc.secret,
				})

				payload, _ := json.Marshal(SignupRequest{
					FullName:    "Rogue Admin",
					Username:    "rogue_admin",
					Email:       "rogue@christuniversity.in",
					TenantSlug:  "christ-blr",
					Password:    "StrongPassword123!",
					AccountType: "admin",
					AdminCode:   tc.code,
				})
				req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/signup", strings.NewReader(string(payload)))
				rec := httptest.NewRecorder()
				h.Signup(rec, req)

				if rec.Code != http.StatusForbidden {
					t.Fatalf("status = %d, want 403; body=%s", rec.Code, rec.Body.String())
				}
				if !strings.Contains(rec.Body.String(), "Invalid admin authorization code") {
					t.Errorf("expected 'Invalid admin authorization code' in body, got %s", rec.Body.String())
				}
				if prov.createCalls != 0 || repo.createCalls != 0 {
					t.Fatalf("must NEVER provision auth user or profile on failed admin code (prov=%d repo=%d)", prov.createCalls, repo.createCalls)
				}
			})
		}
	})

	t.Run("201 creates verified admin with role=admin and is_apex_admin=true", func(t *testing.T) {
		repo := &mockAuthRepo{}
		prov := &mockProvisioner{}
		h := NewHandler(HandlerOptions{
			Repo:                 repo,
			Turnstile:            NewTurnstileVerifier("", "development"),
			Provisioner:          prov,
			AdminProvisionSecret: "apex-2026-secret",
		})

		payload, _ := json.Marshal(SignupRequest{
			FullName:    "Apex Admin",
			Username:    "apex.admin",
			Email:       "apex@christuniversity.in",
			TenantSlug:  "christ-blr",
			Password:    "StrongPassword123!",
			AccountType: "admin",
			AdminCode:   "apex-2026-secret",
		})
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/signup", strings.NewReader(string(payload)))
		rec := httptest.NewRecorder()
		h.Signup(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want 201; body=%s", rec.Code, rec.Body.String())
		}
		if prov.gotInput.Role != "admin" || !prov.gotInput.IsApexAdmin {
			t.Fatalf("expected admin + is_apex_admin=true, got %+v", prov.gotInput)
		}
		if repo.gotProfile.Role != "admin" || !repo.gotProfile.IsApexAdmin {
			t.Fatalf("expected profile admin + is_apex_admin=true, got %+v", repo.gotProfile)
		}
	})

	t.Run("403 when Turnstile configured and token missing/invalid", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = w.Write([]byte(`{"success":false}`))
		}))
		defer srv.Close()

		prov := &mockProvisioner{}
		h := NewHandler(HandlerOptions{
			Repo: &mockAuthRepo{},
			Turnstile: NewTurnstileVerifierWithOptions(TurnstileOptions{
				SecretKey:  "turnstile-secret",
				Env:        "production",
				VerifyURL:  srv.URL,
				HTTPClient: srv.Client(),
			}),
			Provisioner: prov,
		})

		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/signup", strings.NewReader(`{
			"full_name":"User One","username":"user_one","email":"u1@christuniversity.in",
			"tenant_slug":"christ-blr","password":"Password123!","account_type":"user","turnstile_token":"bad"
		}`))
		rec := httptest.NewRecorder()
		h.Signup(rec, req)

		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want 403; body=%s", rec.Code, rec.Body.String())
		}
		if prov.createCalls != 0 {
			t.Fatalf("provisioner must not run when Turnstile fails")
		}
	})

	t.Run("rolls back Supabase Auth user when profile DB insert fails", func(t *testing.T) {
		repo := &mockAuthRepo{createErr: db.ErrPoolUnavailable}
		prov := &mockProvisioner{userID: testUserID}
		h := NewHandler(HandlerOptions{
			Repo:        repo,
			Turnstile:   NewTurnstileVerifier("", "development"),
			Provisioner: prov,
		})

		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/signup", strings.NewReader(`{
			"full_name":"User Two","username":"user_two","email":"u2@christuniversity.in",
			"tenant_slug":"christ-blr","password":"Password123!","account_type":"user"
		}`))
		rec := httptest.NewRecorder()
		h.Signup(rec, req)

		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("status = %d, want 503; body=%s", rec.Code, rec.Body.String())
		}
		if prov.deleteCalls != 1 || prov.deletedID != testUserID {
			t.Fatalf("expected rollback DeleteUser(%q), got calls=%d id=%q", testUserID, prov.deleteCalls, prov.deletedID)
		}
	})

	t.Run("400 validation errors on bad username, password, tenant_slug, account_type", func(t *testing.T) {
		h := NewHandler(HandlerOptions{
			Repo:        &mockAuthRepo{},
			Turnstile:   NewTurnstileVerifier("", "development"),
			Provisioner: &mockProvisioner{},
		})

		badBodies := []string{
			`{"full_name":"A","username":"user1","email":"u@b.edu","tenant_slug":"christ-blr","password":"Password123!","account_type":"user"}`,
			`{"full_name":"Valid Name","username":"BAD!USER","email":"u@b.edu","tenant_slug":"christ-blr","password":"Password123!","account_type":"user"}`,
			`{"full_name":"Valid Name","username":"user_1","email":"not-an-email","tenant_slug":"christ-blr","password":"Password123!","account_type":"user"}`,
			`{"full_name":"Valid Name","username":"user_1","email":"u@b.edu","tenant_slug":"x","password":"Password123!","account_type":"user"}`,
			`{"full_name":"Valid Name","username":"user_1","email":"u@b.edu","tenant_slug":"christ-blr","password":"short","account_type":"user"}`,
			`{"full_name":"Valid Name","username":"user_1","email":"u@b.edu","tenant_slug":"christ-blr","password":"Password123!","account_type":"superuser"}`,
		}
		for _, b := range badBodies {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/signup", strings.NewReader(b))
			rec := httptest.NewRecorder()
			h.Signup(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("body=%s -> status=%d, want 400; resp=%s", b, rec.Code, rec.Body.String())
			}
		}
	})
}

// Keep unused time import avoided if unused; let's verify timeout constant usage.
var _ = time.Second
