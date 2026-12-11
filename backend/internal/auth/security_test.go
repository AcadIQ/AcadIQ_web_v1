package auth

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

func TestValidateNewPassword(t *testing.T) {
	cases := []struct {
		name     string
		pw       string
		email    string
		username string
		want     []string
	}{
		{
			name:     "valid strong password",
			pw:       "Brisk-Maple-Cloud-49!",
			email:    "alice.doe@christuniversity.in",
			username: "alicedoe",
			want:     nil,
		},
		{
			name:     "12 char boundary allowed",
			pw:       "K9#mP2!qZ8@w",
			email:    "bob@example.edu",
			username: "bobby",
			want:     nil,
		},
		{
			name:     "11 chars rejected",
			pw:       "K9#mP2!qZ8@",
			email:    "bob@example.edu",
			username: "bobby",
			want:     []string{"min_length_12"},
		},
		{
			name:     "128 char boundary allowed",
			pw:       strings.Repeat("Xy9!", 32),
			email:    "bob@example.edu",
			username: "bobby",
			want:     nil,
		},
		{
			name:     "129 chars rejected",
			pw:       strings.Repeat("Xy9!", 32) + "Z",
			email:    "bob@example.edu",
			username: "bobby",
			want:     []string{"max_length_128"},
		},
		{
			name:     "NUL and DEL control chars rejected",
			pw:       "Valid-Pass-\x00-1234",
			email:    "bob@example.edu",
			username: "bobby",
			want:     []string{"invalid_control_chars"},
		},
		{
			name:     "newline and DEL rejected",
			pw:       "Valid-Pass-\x7f-1234",
			email:    "bob@example.edu",
			username: "bobby",
			want:     []string{"invalid_control_chars"},
		},
		{
			name:     "email local-part case-insensitive rejected",
			pw:       "Super-Priya.Nair-2026!",
			email:    "Priya.Nair@christuniversity.in",
			username: "pnair",
			want:     []string{"contains_email_local_part"},
		},
		{
			name:     "1-char email local-part ignored",
			pw:       "A-Strong-Random-Pass-99!",
			email:    "a@christuniversity.in",
			username: "alice",
			want:     nil,
		},
		{
			name:     "username case-insensitive rejected",
			pw:       "Strong-DEAN_IQAC-Pass!",
			email:    "officer@christuniversity.in",
			username: "dean_iqac",
			want:     []string{"contains_username"},
		},
		{
			name:     "common password case-insensitive rejected",
			pw:       "Welcome123456",
			email:    "dean@christuniversity.in",
			username: "dean_iqac",
			want:     []string{"common_password"},
		},
		{
			name:     "multiple violations reported together",
			pw:       "al",
			email:    "al@example.edu",
			username: "al",
			want:     []string{"min_length_12", "contains_email_local_part", "contains_username"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := ValidateNewPassword(tc.pw, tc.email, tc.username)
			if !slices.Equal(got, tc.want) {
				t.Fatalf("ValidateNewPassword() = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestTrustedProxyClientIP(t *testing.T) {
	t.Run("ParseTrustedProxyCIDRs validates CIDRs and bare IPs", func(t *testing.T) {
		if cidrs, err := ParseTrustedProxyCIDRs(" , "); err != nil || len(cidrs) != 0 {
			t.Fatalf("empty input = (%v, %v), want (nil, nil)", cidrs, err)
		}
		cidrs, err := ParseTrustedProxyCIDRs("10.0.0.0/8, 127.0.0.1, 2001:db8::/32")
		if err != nil || len(cidrs) != 3 {
			t.Fatalf("ParseTrustedProxyCIDRs failed: len=%d err=%v", len(cidrs), err)
		}
		if _, err := ParseTrustedProxyCIDRs("10.0.0.0/8, invalid-cidr"); err == nil {
			t.Fatal("expected error for invalid CIDR")
		}
	})

	cidrs, err := ParseTrustedProxyCIDRs("10.0.0.0/8, 172.16.0.0/12")
	if err != nil {
		t.Fatalf("ParseTrustedProxyCIDRs: %v", err)
	}

	cases := []struct {
		name   string
		cidrs  []string
		remote string
		xff    []string
		wantIP string
	}{
		{
			name:   "empty trusted CIDRs ignores XFF completely",
			cidrs:  nil,
			remote: "10.0.0.5:4321",
			xff:    []string{"198.51.100.42"},
			wantIP: "10.0.0.5",
		},
		{
			name:   "untrusted peer ignores spoofed XFF",
			cidrs:  []string{"use"},
			remote: "198.51.100.77:5555",
			xff:    []string{"203.0.113.1, 10.0.0.1"},
			wantIP: "198.51.100.77",
		},
		{
			name:   "trusted peer returns rightmost untrusted IP from XFF",
			cidrs:  []string{"use"},
			remote: "10.0.0.5:443",
			xff:    []string{"198.51.100.1, 203.0.113.50, 172.16.0.10"},
			wantIP: "203.0.113.50",
		},
		{
			name:   "trusted peer with multiple XFF headers walks right-to-left",
			cidrs:  []string{"use"},
			remote: "10.0.0.5:443",
			xff:    []string{"198.51.100.9", "203.0.113.7, 10.1.1.1"},
			wantIP: "203.0.113.7",
		},
		{
			name:   "trusted peer with all-trusted XFF falls back to RemoteAddr",
			cidrs:  []string{"use"},
			remote: "10.0.0.5:443",
			xff:    []string{"10.0.0.2, 172.16.1.1"},
			wantIP: "10.0.0.5",
		},
		{
			name:   "trusted peer with malformed rightmost XFF falls back to RemoteAddr",
			cidrs:  []string{"use"},
			remote: "10.0.0.5:443",
			xff:    []string{"203.0.113.7, not-an-ip"},
			wantIP: "10.0.0.5",
		},
		{
			name:   "trusted peer without XFF returns RemoteAddr",
			cidrs:  []string{"use"},
			remote: "10.0.0.5:443",
			wantIP: "10.0.0.5",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", nil)
			req.RemoteAddr = tc.remote
			for _, h := range tc.xff {
				req.Header.Add("X-Forwarded-For", h)
			}
			var useCIDRs = cidrs
			if tc.cidrs == nil {
				useCIDRs = nil
			}
			got := ExtractClientIP(req, useCIDRs)
			if got != tc.wantIP {
				t.Fatalf("ExtractClientIP() = %q, want %q", got, tc.wantIP)
			}

			var ctxIP string
			var ok bool
			ClientIPMiddleware(useCIDRs)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				ctxIP, ok = ClientIPFromContext(r.Context())
			})).ServeHTTP(httptest.NewRecorder(), req)
			if !ok || ctxIP != tc.wantIP {
				t.Fatalf("ClientIPFromContext() = (%q, %v), want (%q, true)", ctxIP, ok, tc.wantIP)
			}
		})
	}
}

func TestSecurityHeadersMiddleware(t *testing.T) {
	okHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	h := SecurityHeaders()(okHandler)

	reqAuth := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", nil)
	recAuth := httptest.NewRecorder()
	h.ServeHTTP(recAuth, reqAuth)

	if recAuth.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("X-Content-Type-Options = %q", recAuth.Header().Get("X-Content-Type-Options"))
	}
	if recAuth.Header().Get("Referrer-Policy") != "no-referrer" {
		t.Errorf("Referrer-Policy = %q", recAuth.Header().Get("Referrer-Policy"))
	}
	if recAuth.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("Cache-Control on auth route = %q, want no-store", recAuth.Header().Get("Cache-Control"))
	}

	reqOther := httptest.NewRequest(http.MethodGet, "/api/v1/submissions", nil)
	recOther := httptest.NewRecorder()
	h.ServeHTTP(recOther, reqOther)
	if recOther.Header().Get("X-Content-Type-Options") != "nosniff" || recOther.Header().Get("Referrer-Policy") != "no-referrer" {
		t.Errorf("missing base security headers on non-auth route")
	}
	if recOther.Header().Get("Cache-Control") != "" {
		t.Errorf("unexpected Cache-Control on non-auth route: %q", recOther.Header().Get("Cache-Control"))
	}
}

type mockGateRepo struct {
	state GateState
	err   error
}

func (m mockGateRepo) GetGateState(_ context.Context, _ string) (GateState, error) {
	return m.state, m.err
}

func TestRequirePasswordChangedMiddleware(t *testing.T) {
	okHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	claims := Claims{UserID: testUserID, Role: "viewer"}

	run := func(repo GateRepository, method, path string, withClaims bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		if withClaims {
			req = req.WithContext(WithClaims(req.Context(), claims))
		}
		rec := httptest.NewRecorder()
		RequirePasswordChanged(repo)(okHandler).ServeHTTP(rec, req)
		return rec
	}

	assertErrCode := func(t *testing.T, rec *httptest.ResponseRecorder, wantStatus int, wantCode string) {
		t.Helper()
		if rec.Code != wantStatus {
			t.Fatalf("status = %d, want %d; body=%s", rec.Code, wantStatus, rec.Body.String())
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("unmarshal error body: %v", err)
		}
		if body["error"] != wantCode {
			t.Fatalf("error code = %q, want %q", body["error"], wantCode)
		}
	}

	t.Run("missing claims -> 401; nil repo or pool error -> 503", func(t *testing.T) {
		assertErrCode(t, run(mockGateRepo{}, http.MethodGet, "/api/v1/auth/me", false), http.StatusUnauthorized, "unauthorized")
		assertErrCode(t, run(nil, http.MethodGet, "/api/v1/auth/me", true), http.StatusServiceUnavailable, "service_unavailable")
		assertErrCode(t, run(mockGateRepo{err: db.ErrPoolUnavailable}, http.MethodGet, "/api/v1/auth/me", true), http.StatusServiceUnavailable, "service_unavailable")
	})

	t.Run("inactive user or missing user -> 403 account_inactive on ALL routes", func(t *testing.T) {
		inactiveStates := []GateState{
			{Exists: false, Active: false},
			{Exists: true, Active: false},
		}
		for _, st := range inactiveStates {
			repo := mockGateRepo{state: st}
			for _, route := range [][2]string{
				{http.MethodGet, "/api/v1/auth/me"},
				{http.MethodPost, "/api/v1/auth/change-password"},
				{http.MethodGet, "/api/v1/institutional/overview"},
			} {
				assertErrCode(t, run(repo, route[0], route[1], true), http.StatusForbidden, "account_inactive")
			}
		}
	})

	t.Run("expired temp password -> 403 temp_password_expired on ALL routes including allowlist", func(t *testing.T) {
		repo := mockGateRepo{state: GateState{
			Exists: true, Active: true, MustChangePassword: true, TempExpired: true,
		}}
		for _, route := range [][2]string{
			{http.MethodGet, "/api/v1/auth/me"},
			{http.MethodPost, "/api/v1/auth/change-password"},
			{http.MethodGet, "/api/v1/submissions"},
		} {
			assertErrCode(t, run(repo, route[0], route[1], true), http.StatusForbidden, "temp_password_expired")
		}
	})

	t.Run("must_change_password=true and unexpired allows ONLY GET /auth/me and POST /auth/change-password", func(t *testing.T) {
		repo := mockGateRepo{state: GateState{
			Exists: true, Active: true, MustChangePassword: true, TempExpired: false,
		}}

		if rec := run(repo, http.MethodGet, "/api/v1/auth/me", true); rec.Code != http.StatusOK {
			t.Fatalf("GET /api/v1/auth/me status = %d, want 200", rec.Code)
		}
		if rec := run(repo, http.MethodPost, "/api/v1/auth/change-password", true); rec.Code != http.StatusOK {
			t.Fatalf("POST /api/v1/auth/change-password status = %d, want 200", rec.Code)
		}

		blocked := [][2]string{
			{http.MethodPost, "/api/v1/auth/me"},
			{http.MethodGet, "/api/v1/auth/change-password"},
			{http.MethodGet, "/api/v1/institutional/overview"},
			{http.MethodGet, "/api/v1/submissions"},
			{http.MethodPost, "/api/v1/submissions"},
			{http.MethodGet, "/api/v1/admin/users"},
			{http.MethodGet, "/api/v1/admin/control-state"},
		}
		for _, route := range blocked {
			assertErrCode(t, run(repo, route[0], route[1], true), http.StatusForbidden, "password_change_required")
		}
	})

	t.Run("must_change_password=false allows all routes", func(t *testing.T) {
		repo := mockGateRepo{state: GateState{
			Exists: true, Active: true, MustChangePassword: false, TempExpired: false,
		}}
		if rec := run(repo, http.MethodGet, "/api/v1/institutional/overview", true); rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
	})
}
