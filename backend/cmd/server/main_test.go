package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/admin"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/overview"
)

type mockPinger struct {
	err error
}

func (m mockPinger) Ping(context.Context) error {
	return m.err
}

// contractPermChecker mirrors the default role_permissions matrix in db/CONTRACT.md section 6.
type contractPermChecker struct{}

func (contractPermChecker) HasAnyPermission(_ context.Context, claims auth.Claims, perms ...auth.Permission) (bool, error) {
	matrix := map[string]map[auth.Permission]bool{
		"admin": {
			{Action: "read", Resource: "report"}:   true,
			{Action: "read", Resource: "snapshot"}: true,
			{Action: "manage", Resource: "user"}:   true,
		},
		"owner": {
			{Action: "read", Resource: "record"}: true,
		},
		"reviewer": {
			{Action: "read", Resource: "report"}:   true,
			{Action: "read", Resource: "snapshot"}: true,
		},
		"viewer": {
			{Action: "read", Resource: "report"}:   true,
			{Action: "read", Resource: "snapshot"}: true,
		},
		"guest": {
			{Action: "read", Resource: "snapshot"}: true,
		},
	}

	rolePerms := matrix[claims.Role]
	for _, p := range perms {
		if rolePerms[p] {
			return true, nil
		}
	}
	return false, nil
}

type stubOverviewRepo struct{}

func (stubOverviewRepo) GetOverview(_ context.Context, _, _ string) (overview.Payload, error) {
	return overview.DefaultOverview(), nil
}

type stubAdminRepo struct{}

func (stubAdminRepo) GetMe(_ context.Context, tenantID, userID string) (admin.MeResponse, error) {
	return admin.MeResponse{
		UserID:       userID,
		TenantID:     tenantID,
		TenantName:   "CHRIST University",
		TenantSlug:   "christ-blr",
		TenantTier:   "standard",
		TenantStatus: "active",
		FullName:     "Test User",
		Email:        "user@christuniversity.in",
		Role:         "admin",
		Active:       true,
		Permissions:  []admin.PermissionDTO{{Action: "read", Resource: "report"}},
	}, nil
}

func (stubAdminRepo) GetControlState(_ context.Context, _, _ string) (admin.AcadIQControlState, error) {
	return admin.DefaultControlState(), nil
}

func (stubAdminRepo) UpsertControlState(_ context.Context, _, _ string, s admin.AcadIQControlState) (admin.AcadIQControlState, error) {
	return s, nil
}

func signTestJWT(t *testing.T, secret, role string) string {
	t.Helper()
	claims := jwt.MapClaims{
		"sub":   "22222222-2222-2222-2222-222222222222",
		"email": role + "@christuniversity.in",
		"exp":   time.Now().Add(10 * time.Minute).Unix(),
		"app_metadata": map[string]any{
			"tenant_id": "11111111-1111-1111-1111-111111111111",
			"role":      role,
		},
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := tok.SignedString([]byte(secret))
	if err != nil {
		t.Fatalf("SignedString failed: %v", err)
	}
	return signed
}

func newTestRouter(pinger DBPinger, jwtSecret string) http.Handler {
	return NewRouter(Dependencies{
		Logger:            slog.New(slog.NewTextHandler(io.Discard, nil)),
		AllowedOrigins:    []string{"http://localhost:3000"},
		Pinger:            pinger,
		Verifier:          auth.NewVerifier(auth.VerifierOptions{JWTSecret: jwtSecret}),
		PermissionChecker: contractPermChecker{},
		OverviewHandler:   overview.NewHandler(stubOverviewRepo{}),
		AdminHandler:      admin.NewHandler(stubAdminRepo{}),
	})
}

func TestNewRouterHealthz(t *testing.T) {
	t.Run("200 when pinger succeeds", func(t *testing.T) {
		router := newTestRouter(mockPinger{}, "test-secret")
		req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
		rec := httptest.NewRecorder()

		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("unmarshal healthz failed: %v", err)
		}
		if body["status"] != "ok" || body["db"] != "ok" {
			t.Errorf("body = %v, want {status:ok db:ok}", body)
		}
	})

	t.Run("503 when pinger fails", func(t *testing.T) {
		router := newTestRouter(mockPinger{err: errors.New("dial failed")}, "test-secret")
		req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
		rec := httptest.NewRecorder()

		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("status = %d, want 503; body=%s", rec.Code, rec.Body.String())
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("unmarshal healthz failed: %v", err)
		}
		if body["status"] != "degraded" || body["db"] != "error" {
			t.Errorf("body = %v, want {status:degraded db:error}", body)
		}
	})

	t.Run("503 when pinger is nil", func(t *testing.T) {
		router := newTestRouter(nil, "test-secret")
		req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
		rec := httptest.NewRecorder()

		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("status = %d, want 503; body=%s", rec.Code, rec.Body.String())
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("unmarshal healthz failed: %v", err)
		}
		if body["status"] != "degraded" || body["db"] != "error" {
			t.Errorf("body = %v, want {status:degraded db:error}", body)
		}
	})
}

func TestNewRouterCORS(t *testing.T) {
	router := newTestRouter(mockPinger{}, "test-secret")

	t.Run("allowed origin GET sets Access-Control-Allow-Origin", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
		req.Header.Set("Origin", "http://localhost:3000")
		rec := httptest.NewRecorder()

		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "http://localhost:3000" {
			t.Errorf("Access-Control-Allow-Origin = %q, want http://localhost:3000", got)
		}
		if got := rec.Header().Get("Vary"); got != "Origin" {
			t.Errorf("Vary = %q, want Origin", got)
		}
	})

	t.Run("allowed origin OPTIONS returns 204 preflight", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodOptions, "/api/v1/admin/control-state", nil)
		req.Header.Set("Origin", "http://localhost:3000")
		rec := httptest.NewRecorder()

		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusNoContent {
			t.Fatalf("OPTIONS status = %d, want 204", rec.Code)
		}
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "http://localhost:3000" {
			t.Errorf("Access-Control-Allow-Origin = %q, want http://localhost:3000", got)
		}
		if got := rec.Header().Get("Access-Control-Allow-Methods"); got == "" {
			t.Errorf("expected Access-Control-Allow-Methods header")
		}
	})

	t.Run("disallowed origin omits Access-Control-Allow-Origin", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
		req.Header.Set("Origin", "https://evil.example.com")
		rec := httptest.NewRecorder()

		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
			t.Errorf("expected empty Access-Control-Allow-Origin for disallowed origin, got %q", got)
		}
	})
}

func TestNewRouterEndToEndRBAC(t *testing.T) {
	const secret = "router-rbac-test-secret-32-bytes-min"
	router := newTestRouter(mockPinger{}, secret)

	viewerTok := signTestJWT(t, secret, "viewer")
	adminTok := signTestJWT(t, secret, "admin")
	guestTok := signTestJWT(t, secret, "guest")
	validControlPayload, err := json.Marshal(admin.DefaultControlState())
	if err != nil {
		t.Fatalf("marshal DefaultControlState failed: %v", err)
	}

	t.Run("unauthenticated GET /api/v1/institutional/overview -> 401", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/institutional/overview", nil)
		rec := httptest.NewRecorder()

		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401; body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("viewer PUT /api/v1/admin/control-state -> 403", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPut, "/api/v1/admin/control-state", bytes.NewReader(validControlPayload))
		req.Header.Set("Authorization", "Bearer "+viewerTok)
		rec := httptest.NewRecorder()

		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want 403; body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("admin PUT /api/v1/admin/control-state with valid payload -> 200", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPut, "/api/v1/admin/control-state", bytes.NewReader(validControlPayload))
		req.Header.Set("Authorization", "Bearer "+adminTok)
		rec := httptest.NewRecorder()

		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("viewer GET /api/v1/institutional/overview -> 200", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/institutional/overview", nil)
		req.Header.Set("Authorization", "Bearer "+viewerTok)
		rec := httptest.NewRecorder()

		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		var dto overview.GoOverviewResponseDTO
		if err := json.Unmarshal(rec.Body.Bytes(), &dto); err != nil {
			t.Fatalf("unmarshal overview response failed: %v", err)
		}
		if dto.InstitutionName == "" {
			t.Errorf("expected populated institution_name")
		}
	})

	t.Run("guest GET /api/v1/institutional/overview -> 200 and GET /api/v1/admin/control-state -> 403", func(t *testing.T) {
		reqOverview := httptest.NewRequest(http.MethodGet, "/api/v1/institutional/overview", nil)
		reqOverview.Header.Set("Authorization", "Bearer "+guestTok)
		recOverview := httptest.NewRecorder()
		router.ServeHTTP(recOverview, reqOverview)
		if recOverview.Code != http.StatusOK {
			t.Fatalf("guest overview status = %d, want 200", recOverview.Code)
		}

		reqAdmin := httptest.NewRequest(http.MethodGet, "/api/v1/admin/control-state", nil)
		reqAdmin.Header.Set("Authorization", "Bearer "+guestTok)
		recAdmin := httptest.NewRecorder()
		router.ServeHTTP(recAdmin, reqAdmin)
		if recAdmin.Code != http.StatusForbidden {
			t.Fatalf("guest admin control-state status = %d, want 403", recAdmin.Code)
		}
	})
}
