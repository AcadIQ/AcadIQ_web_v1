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
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/submissions"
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
			{Action: "read", Resource: "record"}:   true,
			{Action: "write", Resource: "record"}:  true,
			{Action: "manage", Resource: "user"}:   true,
		},
		"owner": {
			{Action: "read", Resource: "record"}:  true,
			{Action: "write", Resource: "record"}: true,
		},
		"reviewer": {
			{Action: "read", Resource: "report"}:   true,
			{Action: "read", Resource: "snapshot"}: true,
			{Action: "read", Resource: "record"}:   true,
		},
		"viewer": {
			{Action: "read", Resource: "report"}:   true,
			{Action: "read", Resource: "snapshot"}: true,
			{Action: "read", Resource: "record"}:   true,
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

type stubAuthRepo struct{}

func (stubAuthRepo) ResolveLoginEmail(_ context.Context, identifier string, _ *string) (string, error) {
	if identifier == "unknown_user" {
		return "", auth.ErrInvalidCredentials
	}
	return "user@christuniversity.in", nil
}

func (stubAuthRepo) LookupActiveTenantForSignup(_ context.Context, _ string) (string, error) {
	return "11111111-1111-1111-1111-111111111111", nil
}

func (stubAuthRepo) CheckAccountAvailable(_ context.Context, _, _, _ string) error {
	return nil
}

func (stubAuthRepo) CreateProfile(_ context.Context, input auth.CreateProfileInput) (auth.SignupResponse, error) {
	return auth.SignupResponse{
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

type stubProvisioner struct{}

func (stubProvisioner) CreateUser(_ context.Context, _ auth.CreateAuthUserInput) (string, error) {
	return "22222222-2222-2222-2222-222222222222", nil
}

func (stubProvisioner) DeleteUser(_ context.Context, _ string) error {
	return nil
}

type stubSubmissionsRepo struct{}

func (stubSubmissionsRepo) List(_ context.Context, tenantID, userID string) ([]submissions.SubmissionRecord, error) {
	return []submissions.SubmissionRecord{
		{
			ID:              "33333333-3333-3333-3333-333333333333",
			TenantID:        tenantID,
			SubmittedBy:     userID,
			SubmittedByName: "Test Owner",
			FrameworkCode:   "NAAC",
			ElementCode:     "2.2.2",
			MetricLabel:     "Student Teacher Ratio",
			MetricValue:     "14.5",
			ReportingPeriod: "2025-26",
			Status:          "submitted",
			CreatedAt:       time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC),
		},
	}, nil
}

func (stubSubmissionsRepo) Create(_ context.Context, tenantID, userID string, input submissions.ValidatedSubmission) (submissions.SubmissionRecord, error) {
	return submissions.SubmissionRecord{
		ID:              "33333333-3333-3333-3333-333333333333",
		TenantID:        tenantID,
		SubmittedBy:     userID,
		SubmittedByName: "Test Owner",
		FrameworkCode:   input.FrameworkCode,
		ElementCode:     input.ElementCode,
		MetricLabel:     input.MetricLabel,
		MetricValue:     input.MetricValue,
		Unit:            input.Unit,
		ReportingPeriod: input.ReportingPeriod,
		EvidenceNote:    input.EvidenceNote,
		Status:          "submitted",
		CreatedAt:       time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC),
	}, nil
}

func newTestRouter(pinger DBPinger, jwtSecret string) http.Handler {
	return NewRouter(Dependencies{
		Logger:            slog.New(slog.NewTextHandler(io.Discard, nil)),
		AllowedOrigins:    []string{"http://localhost:3000"},
		Pinger:            pinger,
		Verifier:          auth.NewVerifier(auth.VerifierOptions{JWTSecret: jwtSecret}),
		PermissionChecker: contractPermChecker{},
		AuthHandler: auth.NewHandler(auth.HandlerOptions{
			Repo:                 stubAuthRepo{},
			Turnstile:            auth.NewTurnstileVerifier("", "development"),
			Provisioner:          stubProvisioner{},
			AdminProvisionSecret: "test-admin-secret",
		}),
		OverviewHandler:    overview.NewHandler(stubOverviewRepo{}),
		AdminHandler:       admin.NewHandler(stubAdminRepo{}),
		SubmissionsHandler: submissions.NewHandler(stubSubmissionsRepo{}),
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

	t.Run("owner GET /api/v1/institutional/overview -> 200 and GET /api/v1/admin/control-state -> 403", func(t *testing.T) {
		ownerTok := signTestJWT(t, secret, "owner")

		reqOverview := httptest.NewRequest(http.MethodGet, "/api/v1/institutional/overview", nil)
		reqOverview.Header.Set("Authorization", "Bearer "+ownerTok)
		recOverview := httptest.NewRecorder()
		router.ServeHTTP(recOverview, reqOverview)
		if recOverview.Code != http.StatusOK {
			t.Fatalf("owner overview status = %d, want 200", recOverview.Code)
		}

		reqAdmin := httptest.NewRequest(http.MethodGet, "/api/v1/admin/control-state", nil)
		reqAdmin.Header.Set("Authorization", "Bearer "+ownerTok)
		recAdmin := httptest.NewRecorder()
		router.ServeHTTP(recAdmin, reqAdmin)
		if recAdmin.Code != http.StatusForbidden {
			t.Fatalf("owner admin control-state status = %d, want 403", recAdmin.Code)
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

	t.Run("public POST /api/v1/auth/resolve-login and POST /api/v1/auth/signup work without JWT", func(t *testing.T) {
		reqResolve := httptest.NewRequest(http.MethodPost, "/api/v1/auth/resolve-login", bytes.NewBufferString(`{"identifier":"alice.iqac"}`))
		recResolve := httptest.NewRecorder()
		router.ServeHTTP(recResolve, reqResolve)
		if recResolve.Code != http.StatusOK {
			t.Fatalf("resolve-login status = %d, want 200; body=%s", recResolve.Code, recResolve.Body.String())
		}

		reqSignupBadAdmin := httptest.NewRequest(http.MethodPost, "/api/v1/auth/signup", bytes.NewBufferString(`{
			"full_name":"Rogue","username":"rogue_1","email":"rogue@christuniversity.in",
			"tenant_slug":"christ-blr","password":"Password123!","account_type":"admin","admin_code":"wrong"
		}`))
		recSignupBadAdmin := httptest.NewRecorder()
		router.ServeHTTP(recSignupBadAdmin, reqSignupBadAdmin)
		if recSignupBadAdmin.Code != http.StatusForbidden {
			t.Fatalf("bad admin signup status = %d, want 403; body=%s", recSignupBadAdmin.Code, recSignupBadAdmin.Body.String())
		}

		reqSignupUser := httptest.NewRequest(http.MethodPost, "/api/v1/auth/signup", bytes.NewBufferString(`{
			"full_name":"Normal Owner","username":"owner_1","email":"owner@christuniversity.in",
			"tenant_slug":"christ-blr","password":"Password123!","account_type":"user"
		}`))
		recSignupUser := httptest.NewRecorder()
		router.ServeHTTP(recSignupUser, reqSignupUser)
		if recSignupUser.Code != http.StatusCreated {
			t.Fatalf("user signup status = %d, want 201; body=%s", recSignupUser.Code, recSignupUser.Body.String())
		}
	})

	t.Run("submissions RBAC enforces record:read and record:write", func(t *testing.T) {
		ownerTok := signTestJWT(t, secret, "owner")

		reqNoAuth := httptest.NewRequest(http.MethodGet, "/api/v1/submissions", nil)
		recNoAuth := httptest.NewRecorder()
		router.ServeHTTP(recNoAuth, reqNoAuth)
		if recNoAuth.Code != http.StatusUnauthorized {
			t.Fatalf("unauthenticated GET /submissions status = %d, want 401", recNoAuth.Code)
		}

		reqGuestGet := httptest.NewRequest(http.MethodGet, "/api/v1/submissions", nil)
		reqGuestGet.Header.Set("Authorization", "Bearer "+guestTok)
		recGuestGet := httptest.NewRecorder()
		router.ServeHTTP(recGuestGet, reqGuestGet)
		if recGuestGet.Code != http.StatusForbidden {
			t.Fatalf("guest GET /submissions status = %d, want 403", recGuestGet.Code)
		}

		reqViewerPost := httptest.NewRequest(http.MethodPost, "/api/v1/submissions", bytes.NewBufferString(`{
			"framework_code":"NAAC","element_code":"2.2.2","metric_label":"Ratio","metric_value":"14.5","reporting_period":"2025-26"
		}`))
		reqViewerPost.Header.Set("Authorization", "Bearer "+viewerTok)
		recViewerPost := httptest.NewRecorder()
		router.ServeHTTP(recViewerPost, reqViewerPost)
		if recViewerPost.Code != http.StatusForbidden {
			t.Fatalf("viewer POST /submissions status = %d, want 403", recViewerPost.Code)
		}

		reqOwnerGet := httptest.NewRequest(http.MethodGet, "/api/v1/submissions", nil)
		reqOwnerGet.Header.Set("Authorization", "Bearer "+ownerTok)
		recOwnerGet := httptest.NewRecorder()
		router.ServeHTTP(recOwnerGet, reqOwnerGet)
		if recOwnerGet.Code != http.StatusOK {
			t.Fatalf("owner GET /submissions status = %d, want 200; body=%s", recOwnerGet.Code, recOwnerGet.Body.String())
		}

		reqOwnerPost := httptest.NewRequest(http.MethodPost, "/api/v1/submissions", bytes.NewBufferString(`{
			"framework_code":"NAAC","element_code":"2.2.2","metric_label":"Ratio","metric_value":"14.5","reporting_period":"2025-26"
		}`))
		reqOwnerPost.Header.Set("Authorization", "Bearer "+ownerTok)
		recOwnerPost := httptest.NewRecorder()
		router.ServeHTTP(recOwnerPost, reqOwnerPost)
		if recOwnerPost.Code != http.StatusCreated {
			t.Fatalf("owner POST /submissions status = %d, want 201; body=%s", recOwnerPost.Code, recOwnerPost.Body.String())
		}
	})
}
