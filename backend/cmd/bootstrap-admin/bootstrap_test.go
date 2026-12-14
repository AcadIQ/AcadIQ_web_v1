package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

func baseTestEnv() map[string]string {
	return map[string]string{
		"DATABASE_URL":              "postgres://ssdf_app:fake-db-pass-0000@localhost:5432/acadiq?sslmode=disable",
		"SUPABASE_URL":              "https://example.supabase.co",
		"SUPABASE_SERVICE_ROLE_KEY": "fake-service-role-key-0000",
		"BOOTSTRAP_ADMIN_EMAIL":     "Admin@ChristUniversity.IN",
		"BOOTSTRAP_ADMIN_PASSWORD":  "Fake-Temp-Pass-0000",
		"BOOTSTRAP_ADMIN_FULL_NAME": "Apex Admin",
		"BOOTSTRAP_ADMIN_USERNAME":  "apex.admin",
	}
}

func mapGetenv(env map[string]string) func(string) string {
	return func(k string) string {
		return env[k]
	}
}

type fakeAuthClient struct {
	createUserID    string
	createErr       error
	findUserID      string
	findErr         error
	updateErr       error
	createCalls     int
	findCalls       int
	updateCalls     int
	lastCreated     [4]string // email, password, fullName, username
	lastFoundEmail  string
	lastUpdatedUser string
	lastUpdatedPass string
}

func (f *fakeAuthClient) CreateUser(_ context.Context, email, password, fullName, username string) (string, error) {
	f.createCalls++
	f.lastCreated = [4]string{email, password, fullName, username}
	if f.createErr != nil {
		return "", f.createErr
	}
	return f.createUserID, nil
}

func (f *fakeAuthClient) FindUserByEmail(_ context.Context, email string) (string, error) {
	f.findCalls++
	f.lastFoundEmail = email
	if f.findErr != nil {
		return "", f.findErr
	}
	return f.findUserID, nil
}

func (f *fakeAuthClient) UpdateUserPassword(_ context.Context, userID, password string) error {
	f.updateCalls++
	f.lastUpdatedUser = userID
	f.lastUpdatedPass = password
	return f.updateErr
}

type fakeBootstrapDB struct {
	calls        int
	err          error
	lastUserID   string
	lastFullName string
	lastEmail    string
	lastUsername string
}

func (f *fakeBootstrapDB) BootstrapFirstAdmin(_ context.Context, userID, fullName, email, username string) error {
	f.calls++
	f.lastUserID = userID
	f.lastFullName = fullName
	f.lastEmail = email
	f.lastUsername = username
	return f.err
}

func TestLoadConfigValidation(t *testing.T) {
	t.Run("valid config normalizes email and emits no warning for >= 12 char password", func(t *testing.T) {
		env := baseTestEnv()
		var stderr bytes.Buffer

		cfg, err := LoadConfig(mapGetenv(env), &stderr, true)
		if err != nil {
			t.Fatalf("expected valid config, got error: %v", err)
		}
		if cfg.AdminEmail != "admin@christuniversity.in" {
			t.Fatalf("expected lower-cased email, got %q", cfg.AdminEmail)
		}
		if cfg.AdminUsername != "apex.admin" {
			t.Fatalf("expected username apex.admin, got %q", cfg.AdminUsername)
		}
		if !cfg.ResetPassword {
			t.Fatal("expected ResetPassword=true")
		}
		if stderr.Len() != 0 {
			t.Fatalf("expected no stderr output, got %q", stderr.String())
		}
	})

	t.Run("optional username may be empty", func(t *testing.T) {
		env := baseTestEnv()
		env["BOOTSTRAP_ADMIN_USERNAME"] = ""
		var stderr bytes.Buffer

		cfg, err := LoadConfig(mapGetenv(env), &stderr, false)
		if err != nil {
			t.Fatalf("expected valid config without username, got error: %v", err)
		}
		if cfg.AdminUsername != "" {
			t.Fatalf("expected empty username, got %q", cfg.AdminUsername)
		}
	})

	t.Run("missing required env vars fail", func(t *testing.T) {
		required := []string{
			"DATABASE_URL",
			"SUPABASE_URL",
			"SUPABASE_SERVICE_ROLE_KEY",
			"BOOTSTRAP_ADMIN_EMAIL",
			"BOOTSTRAP_ADMIN_PASSWORD",
			"BOOTSTRAP_ADMIN_FULL_NAME",
		}
		for _, key := range required {
			env := baseTestEnv()
			delete(env, key)
			var stderr bytes.Buffer
			if _, err := LoadConfig(mapGetenv(env), &stderr, false); err == nil {
				t.Fatalf("expected error when %s is missing", key)
			}
		}
	})

	t.Run("password shorter than 8 chars fails without leaking password", func(t *testing.T) {
		env := baseTestEnv()
		shortPass := "FakePw7"
		env["BOOTSTRAP_ADMIN_PASSWORD"] = shortPass
		var stderr bytes.Buffer

		_, err := LoadConfig(mapGetenv(env), &stderr, false)
		if err == nil {
			t.Fatal("expected error for short password")
		}
		if strings.Contains(err.Error(), shortPass) || strings.Contains(stderr.String(), shortPass) {
			t.Fatal("short password leaked into error or stderr")
		}
	})

	t.Run("password length 8..11 emits WARN to stderr without leaking password", func(t *testing.T) {
		env := baseTestEnv()
		warnPass := "FakePass10"
		env["BOOTSTRAP_ADMIN_PASSWORD"] = warnPass
		var stderr bytes.Buffer

		_, err := LoadConfig(mapGetenv(env), &stderr, false)
		if err != nil {
			t.Fatalf("expected password length 10 to succeed with warning, got %v", err)
		}
		out := stderr.String()
		if !strings.Contains(out, "WARN") || !strings.Contains(strings.ToLower(out), "rotate") {
			t.Fatalf("expected rotate WARN on stderr, got %q", out)
		}
		if strings.Contains(out, warnPass) {
			t.Fatal("password leaked into stderr warning")
		}
	})

	t.Run("invalid email, username, full name, and url fail", func(t *testing.T) {
		cases := []struct {
			name string
			key  string
			val  string
		}{
			{name: "invalid email no domain dot", key: "BOOTSTRAP_ADMIN_EMAIL", val: "admin@localhost"},
			{name: "invalid email display name", key: "BOOTSTRAP_ADMIN_EMAIL", val: "Admin <admin@example.edu>"},
			{name: "invalid username uppercase", key: "BOOTSTRAP_ADMIN_USERNAME", val: "ApexAdmin"},
			{name: "invalid username too short", key: "BOOTSTRAP_ADMIN_USERNAME", val: "ab"},
			{name: "invalid username bad char", key: "BOOTSTRAP_ADMIN_USERNAME", val: "apex@admin"},
			{name: "invalid full name too short", key: "BOOTSTRAP_ADMIN_FULL_NAME", val: "A"},
			{name: "invalid full name too long", key: "BOOTSTRAP_ADMIN_FULL_NAME", val: strings.Repeat("x", 121)},
			{name: "invalid supabase url", key: "SUPABASE_URL", val: "not-a-url"},
		}
		for _, tc := range cases {
			env := baseTestEnv()
			env[tc.key] = tc.val
			var stderr bytes.Buffer
			if _, err := LoadConfig(mapGetenv(env), &stderr, false); err == nil {
				t.Fatalf("case %s: expected validation error for %s=%q", tc.name, tc.key, tc.val)
			}
		}
	})
}

func TestRunCreationAndExistingUserFlows(t *testing.T) {
	const userID = "11111111-1111-1111-1111-111111111111"

	t.Run("creates new auth user, bootstraps db, and prints non-sensitive confirmation", func(t *testing.T) {
		var stderr, stdout bytes.Buffer
		cfg, err := LoadConfig(mapGetenv(baseTestEnv()), &stderr, false)
		if err != nil {
			t.Fatalf("LoadConfig failed: %v", err)
		}

		authClient := &fakeAuthClient{createUserID: userID}
		store := &fakeBootstrapDB{}

		if err := Run(context.Background(), cfg, authClient, store, &stdout); err != nil {
			t.Fatalf("Run failed: %v", err)
		}
		if authClient.createCalls != 1 || authClient.findCalls != 0 || authClient.updateCalls != 0 {
			t.Fatalf("unexpected auth calls: create=%d find=%d update=%d", authClient.createCalls, authClient.findCalls, authClient.updateCalls)
		}
		if store.calls != 1 {
			t.Fatalf("expected 1 BootstrapFirstAdmin call, got %d", store.calls)
		}
		if store.lastUserID != userID || store.lastEmail != "admin@christuniversity.in" || store.lastUsername != "apex.admin" {
			t.Fatalf("unexpected DB args: %+v", store)
		}

		out := stdout.String()
		if !strings.Contains(out, userID) || !strings.Contains(out, "admin@christuniversity.in") {
			t.Fatalf("stdout missing confirmation fields: %q", out)
		}
		if strings.Contains(out, cfg.AdminPassword) || strings.Contains(out, cfg.SupabaseServiceRoleKey) {
			t.Fatal("secret leaked to stdout")
		}
	})

	t.Run("existing user without --reset-password looks up id and does NOT update password", func(t *testing.T) {
		var stderr, stdout bytes.Buffer
		cfg, err := LoadConfig(mapGetenv(baseTestEnv()), &stderr, false)
		if err != nil {
			t.Fatalf("LoadConfig failed: %v", err)
		}

		authClient := &fakeAuthClient{
			createErr:  ErrUserAlreadyExists,
			findUserID: userID,
		}
		store := &fakeBootstrapDB{}

		if err := Run(context.Background(), cfg, authClient, store, &stdout); err != nil {
			t.Fatalf("Run failed: %v", err)
		}
		if authClient.createCalls != 1 || authClient.findCalls != 1 || authClient.updateCalls != 0 {
			t.Fatalf("expected create=1 find=1 update=0, got create=%d find=%d update=%d", authClient.createCalls, authClient.findCalls, authClient.updateCalls)
		}
		if store.calls != 1 || store.lastUserID != userID {
			t.Fatalf("expected BootstrapFirstAdmin with looked-up userID, got calls=%d id=%q", store.calls, store.lastUserID)
		}
	})

	t.Run("existing user with --reset-password looks up id and DOES update password", func(t *testing.T) {
		var stderr, stdout bytes.Buffer
		cfg, err := LoadConfig(mapGetenv(baseTestEnv()), &stderr, true)
		if err != nil {
			t.Fatalf("LoadConfig failed: %v", err)
		}

		authClient := &fakeAuthClient{
			createErr:  ErrUserAlreadyExists,
			findUserID: userID,
		}
		store := &fakeBootstrapDB{}

		if err := Run(context.Background(), cfg, authClient, store, &stdout); err != nil {
			t.Fatalf("Run failed: %v", err)
		}
		if authClient.createCalls != 1 || authClient.findCalls != 1 || authClient.updateCalls != 1 {
			t.Fatalf("expected create=1 find=1 update=1, got create=%d find=%d update=%d", authClient.createCalls, authClient.findCalls, authClient.updateCalls)
		}
		if authClient.lastUpdatedUser != userID || authClient.lastUpdatedPass != cfg.AdminPassword {
			t.Fatal("UpdateUserPassword called with unexpected userID or password")
		}
		if store.calls != 1 {
			t.Fatalf("expected 1 BootstrapFirstAdmin call, got %d", store.calls)
		}
	})

	t.Run("propagates P0409 conflict error from BootstrapDB", func(t *testing.T) {
		var stderr, stdout bytes.Buffer
		cfg, err := LoadConfig(mapGetenv(baseTestEnv()), &stderr, false)
		if err != nil {
			t.Fatalf("LoadConfig failed: %v", err)
		}

		authClient := &fakeAuthClient{createUserID: userID}
		pgConflict := &pgconn.PgError{
			Code:    "P0409",
			Message: "An active admin already exists",
		}
		store := &fakeBootstrapDB{err: pgConflict}

		err = Run(context.Background(), cfg, authClient, store, &stdout)
		if err == nil {
			t.Fatal("expected P0409 error to propagate")
		}
		var gotPG *pgconn.PgError
		if !errors.As(err, &gotPG) || gotPG.Code != "P0409" {
			t.Fatalf("expected wrapped *pgconn.PgError with P0409, got %v", err)
		}
		if !strings.Contains(err.Error(), "conflict") {
			t.Fatalf("expected conflict context in error, got %v", err)
		}
		if stdout.Len() != 0 {
			t.Fatalf("expected empty stdout on failure, got %q", stdout.String())
		}
	})

	t.Run("execute rejects unexpected positional arguments", func(t *testing.T) {
		var stdout, stderr bytes.Buffer
		err := execute([]string{"--reset-password", "extra-arg"}, mapGetenv(baseTestEnv()), &stdout, &stderr)
		if err == nil {
			t.Fatal("expected error for unexpected positional argument")
		}
	})
}

func TestSupabaseAdminClientHTTP(t *testing.T) {
	const (
		serviceKey = "fake-service-role-key-0000"
		adminPass  = "Fake-Temp-Pass-0000"
		userID     = "22222222-2222-2222-2222-222222222222"
	)

	t.Run("CreateUser sends expected request and returns userID", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPost || r.URL.Path != "/auth/v1/admin/users" {
				t.Fatalf("unexpected request %s %s", r.Method, r.URL.Path)
			}
			if r.Header.Get("Authorization") != "Bearer "+serviceKey || r.Header.Get("apikey") != serviceKey {
				t.Fatal("missing required service-role headers")
			}

			var body map[string]any
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Fatalf("decode body: %v", err)
			}
			if body["email"] != "admin@example.edu" || body["password"] != adminPass || body["email_confirm"] != true {
				t.Fatalf("unexpected create payload: %v", body)
			}
			meta, _ := body["user_metadata"].(map[string]any)
			if meta["full_name"] != "Apex Admin" || meta["username"] != "apex.admin" {
				t.Fatalf("unexpected user_metadata: %v", meta)
			}

			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(map[string]any{"id": userID})
		}))
		defer srv.Close()

		client := NewSupabaseAdminClient(srv.URL, serviceKey, srv.Client())
		gotID, err := client.CreateUser(context.Background(), "admin@example.edu", adminPass, "Apex Admin", "apex.admin")
		if err != nil {
			t.Fatalf("CreateUser failed: %v", err)
		}
		if gotID != userID {
			t.Fatalf("expected userID %s, got %s", userID, gotID)
		}
	})

	t.Run("CreateUser returns ErrUserAlreadyExists on duplicate response", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusUnprocessableEntity)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": "email_exists",
				"msg":  "A user with this email address has already been registered",
			})
		}))
		defer srv.Close()

		client := NewSupabaseAdminClient(srv.URL, serviceKey, srv.Client())
		_, err := client.CreateUser(context.Background(), "admin@example.edu", adminPass, "Apex Admin", "")
		if !errors.Is(err, ErrUserAlreadyExists) {
			t.Fatalf("expected ErrUserAlreadyExists, got %v", err)
		}
	})

	t.Run("FindUserByEmail paginates and matches case-insensitively", func(t *testing.T) {
		var pagesSeen []string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodGet || r.URL.Path != "/auth/v1/admin/users" {
				t.Fatalf("unexpected request %s %s", r.Method, r.URL.Path)
			}
			if r.URL.Query().Get("per_page") != "100" {
				t.Fatalf("expected per_page=100, got %q", r.URL.Query().Get("per_page"))
			}
			page := r.URL.Query().Get("page")
			pagesSeen = append(pagesSeen, page)

			w.Header().Set("Content-Type", "application/json")
			if page == "1" {
				users := make([]map[string]string, 100)
				for i := range users {
					users[i] = map[string]string{
						"id":    fmt.Sprintf("00000000-0000-0000-0000-%012d", i+1),
						"email": fmt.Sprintf("user%d@example.edu", i+1),
					}
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"users": users})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"users": []map[string]string{
					{"id": userID, "email": "Admin@Example.EDU"},
				},
			})
		}))
		defer srv.Close()

		client := NewSupabaseAdminClient(srv.URL, serviceKey, srv.Client())
		gotID, err := client.FindUserByEmail(context.Background(), "admin@example.edu")
		if err != nil {
			t.Fatalf("FindUserByEmail failed: %v", err)
		}
		if gotID != userID {
			t.Fatalf("expected %s, got %s", userID, gotID)
		}
		if len(pagesSeen) != 2 || pagesSeen[0] != "1" || pagesSeen[1] != "2" {
			t.Fatalf("expected pages [1 2], got %v", pagesSeen)
		}
	})

	t.Run("UpdateUserPassword sends PUT with password payload", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPut || r.URL.Path != "/auth/v1/admin/users/"+userID {
				t.Fatalf("unexpected request %s %s", r.Method, r.URL.Path)
			}
			if r.Header.Get("Authorization") != "Bearer "+serviceKey || r.Header.Get("apikey") != serviceKey {
				t.Fatal("missing required service-role headers")
			}
			var body map[string]string
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Fatalf("decode body: %v", err)
			}
			if body["password"] != adminPass {
				t.Fatal("password mismatch in PUT body")
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"id":"` + userID + `"}`))
		}))
		defer srv.Close()

		client := NewSupabaseAdminClient(srv.URL, serviceKey, srv.Client())
		if err := client.UpdateUserPassword(context.Background(), userID, adminPass); err != nil {
			t.Fatalf("UpdateUserPassword failed: %v", err)
		}
	})

	t.Run("upstream errors never include response body, API key, or password", func(t *testing.T) {
		const secretSentinel = "SUPER_SECRET_BODY_MARKER"
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte(`{"error":"` + secretSentinel + `","key":"` + serviceKey + `","pw":"` + adminPass + `"}`))
		}))
		defer srv.Close()

		client := NewSupabaseAdminClient(srv.URL, serviceKey, srv.Client())

		checkRedacted := func(op string, err error) {
			t.Helper()
			if err == nil {
				t.Fatalf("%s: expected error", op)
			}
			msg := err.Error()
			if strings.Contains(msg, secretSentinel) || strings.Contains(msg, serviceKey) || strings.Contains(msg, adminPass) {
				t.Fatalf("%s: sensitive data leaked in error: %s", op, msg)
			}
			if !errors.Is(err, ErrAuthUpstream) {
				t.Fatalf("%s: expected ErrAuthUpstream, got %v", op, err)
			}
		}

		_, err := client.CreateUser(context.Background(), "admin@example.edu", adminPass, "Apex Admin", "")
		checkRedacted("CreateUser", err)

		_, err = client.FindUserByEmail(context.Background(), "admin@example.edu")
		checkRedacted("FindUserByEmail", err)

		err = client.UpdateUserPassword(context.Background(), userID, adminPass)
		checkRedacted("UpdateUserPassword", err)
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
			_, _ = w.Write([]byte(`{"id":"` + userID + `"}`))
		}))
		defer srv.Close()

		client := NewSupabaseAdminClient(srv.URL, fakeSecretKey, srv.Client())
		if err := client.UpdateUserPassword(context.Background(), userID, adminPass); err != nil {
			t.Fatalf("UpdateUserPassword with sb_secret_ failed: %v", err)
		}
	})
}
