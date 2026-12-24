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
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/users"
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
	return auth.RoleHasAnyPermission(claims.Role, perms...), nil
}

type stubOverviewRepo struct{}

func (stubOverviewRepo) GetOverview(_ context.Context, _ string) (overview.Payload, error) {
	return overview.DefaultOverview(), nil
}

type stubAdminRepo struct{}

func (stubAdminRepo) GetMe(_ context.Context, userID string) (admin.MeResponse, error) {
	return admin.MeResponse{
		UserID:          userID,
		InstitutionName: "AcadIQ University",
		FullName:        "Test User",
		Email:           "user@christuniversity.in",
		Role:            "admin",
		IsAdmin:         true,
		Active:          true,
		Permissions:     []admin.PermissionDTO{{Action: "read", Resource: "report"}},
	}, nil
}

func (stubAdminRepo) GetControlState(_ context.Context, _ string) (admin.AcadIQControlState, error) {
	return admin.DefaultControlState(), nil
}

func (stubAdminRepo) UpsertControlState(_ context.Context, _ string, s admin.AcadIQControlState) (admin.AcadIQControlState, error) {
	return s, nil
}

func (stubAdminRepo) CreateObservation(_ context.Context, _ string, input admin.CreateObservationInput) (admin.ObservationRecord, error) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	return admin.ObservationRecord{
		ID:            "44444444-4444-4444-4444-444444444444",
		Severity:      input.Severity,
		Title:         input.Title,
		Description:   input.Description,
		FrameworkTags: input.FrameworkTags,
		OwningUnit:    input.OwningUnit,
		Status:        input.Status,
		CreatedAt:     now,
		UpdatedAt:     now,
	}, nil
}

func (stubAdminRepo) UpdateObservation(_ context.Context, _, id string, patch admin.UpdateObservationPatch) (admin.ObservationRecord, error) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	sev := "warning"
	if patch.Severity != nil {
		sev = *patch.Severity
	}
	title := "Updated Observation"
	if patch.Title != nil {
		title = *patch.Title
	}
	status := "open"
	if patch.Status != nil {
		status = *patch.Status
	}
	return admin.ObservationRecord{
		ID:        id,
		Severity:  sev,
		Title:     title,
		Status:    status,
		CreatedAt: now,
		UpdatedAt: now,
	}, nil
}

func (stubAdminRepo) DeleteObservation(_ context.Context, _, _ string) error {
	return nil
}

func signTestJWT(t *testing.T, secret, role string) string {
	t.Helper()
	claims := jwt.MapClaims{
		"sub":   "22222222-2222-2222-2222-222222222222",
		"email": role + "@christuniversity.in",
		"exp":   time.Now().Add(10 * time.Minute).Unix(),
		"app_metadata": map[string]any{
			"role": role,
		},
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := tok.SignedString([]byte(secret))
	if err != nil {
		t.Fatalf("SignedString failed: %v", err)
	}
	return signed
}

type stubAuthRepo struct {
	gateState auth.GateState
}

func (s stubAuthRepo) GetGateState(_ context.Context, _ string) (auth.GateState, error) {
	if s.gateState.Exists {
		return s.gateState, nil
	}
	return auth.GateState{
		Exists:             true,
		Active:             true,
		MustChangePassword: false,
		TempExpired:        false,
	}, nil
}

func (stubAuthRepo) LookupLoginAccount(_ context.Context, identifier string) (auth.LoginAccount, bool, error) {
	if identifier == "unknown_user" {
		return auth.LoginAccount{}, false, nil
	}
	return auth.LoginAccount{
		UserID:   "22222222-2222-2222-2222-222222222222",
		Email:    "user@christuniversity.in",
		FullName: "Test User",
		Role:     "admin",
		IsAdmin:  true,
		Active:   true,
	}, true, nil
}

func (stubAuthRepo) CountRecentLoginFailures(_ context.Context, _, _ string, _ time.Duration) (int64, int64, error) {
	return 0, 0, nil
}

func (stubAuthRepo) RecordLoginEvent(_ context.Context, _ *string, _, _ string, _ auth.LoginResult) error {
	return nil
}

func (stubAuthRepo) TouchLastLogin(_ context.Context, _ string) error {
	return nil
}

func (stubAuthRepo) GetUserForPasswordChange(_ context.Context, _ string) (string, string, error) {
	return "user@christuniversity.in", "testuser", nil
}

func (stubAuthRepo) ChangePassword(context.Context, string, func(context.Context, auth.GateState) error) error {
	return nil
}

type stubProvisioner struct{}

func (stubProvisioner) CreateUser(_ context.Context, _ auth.CreateAuthUserInput) (string, error) {
	return "22222222-2222-2222-2222-222222222222", nil
}

func (stubProvisioner) DeleteUser(_ context.Context, _ string) error {
	return nil
}

func (stubProvisioner) UpdateUserPassword(_ context.Context, _, _ string) error {
	return nil
}

func (stubProvisioner) SignInWithPassword(_ context.Context, _, password string) (auth.SignInTokenResult, error) {
	if password == "WrongPass!" {
		return auth.SignInTokenResult{}, auth.ErrInvalidCredentials
	}
	if password == "NewValidPass123!" {
		return auth.SignInTokenResult{}, auth.ErrInvalidCredentials
	}
	return auth.SignInTokenResult{
		AccessToken:  "fake-access-token",
		RefreshToken: "fake-refresh-token",
		ExpiresIn:    3600,
		TokenType:    "bearer",
	}, nil
}

func (stubProvisioner) LogoutOthers(_ context.Context, _, _ string) error {
	return nil
}

type stubUsersRepo struct{}

func (stubUsersRepo) CheckUserAvailable(_ context.Context, _, _ string, _ *string) error {
	return nil
}

func (stubUsersRepo) CreateUser(_ context.Context, _ string, input users.CreateUserInput) (users.UserRecord, error) {
	return users.UserRecord{
		ID:                    input.UserID,
		FullName:              input.FullName,
		Username:              input.Username,
		Email:                 input.Email,
		Role:                  input.Role,
		IsAdmin:               input.Role == "admin",
		Active:                true,
		MustChangePassword:    true,
		TempPasswordExpiresAt: &input.TempPasswordExpiresAt,
		InviteStatus:          "pending",
		InviteSeq:             1,
	}, nil
}

func (stubUsersRepo) UpdateInviteStatus(_ context.Context, _, _ string, _ int, _ string) error {
	return nil
}

func (stubUsersRepo) ListUsers(_ context.Context, _ string, _ users.ListUsersFilter) (users.ListUsersResponse, error) {
	return users.ListUsersResponse{Items: []users.UserRecord{}}, nil
}

func (stubUsersRepo) UpdateUser(_ context.Context, _, userID string, _ users.UpdateUserPatch) (users.UserRecord, error) {
	return users.UserRecord{
		ID:       userID,
		FullName: "Updated User",
		Email:    "updated@example.edu",
		Role:     "viewer",
		Active:   true,
	}, nil
}

func (stubUsersRepo) GetUser(_ context.Context, _, userID string) (users.UserRecord, error) {
	return users.UserRecord{
		ID:                 userID,
		FullName:           "Pending User",
		Email:              "pending@example.edu",
		Role:               "viewer",
		Active:             true,
		MustChangePassword: true,
		InviteStatus:       "sent",
		InviteSeq:          1,
	}, nil
}

func (stubUsersRepo) PrepareResendInvite(ctx context.Context, _, userID string, expiresAt time.Time, onLocked func(context.Context) error) (users.UserRecord, error) {
	if onLocked != nil {
		if err := onLocked(ctx); err != nil {
			return users.UserRecord{}, err
		}
	}
	return users.UserRecord{
		ID:                    userID,
		FullName:              "Pending User",
		Email:                 "pending@example.edu",
		Role:                  "viewer",
		Active:                true,
		MustChangePassword:    true,
		TempPasswordExpiresAt: &expiresAt,
		InviteStatus:          "pending",
		InviteSeq:             2,
	}, nil
}

type stubUsersMailer struct{}

func (stubUsersMailer) SendInvite(_ context.Context, _ users.InviteMessage) error {
	return nil
}

type stubSubmissionsRepo struct{}

func (stubSubmissionsRepo) List(_ context.Context, _ string, _ submissions.ListFilter) (submissions.ListResult, error) {
	records := []submissions.SubmissionRecord{
		{
			ID:              "33333333-3333-3333-3333-333333333333",
			SubmittedBy:     "22222222-2222-2222-2222-222222222222",
			SubmittedByName: "Test Owner",
			FrameworkCode:   "NAAC",
			ElementCode:     "2.2.2",
			MetricLabel:     "Student Teacher Ratio",
			MetricValue:     "14.5",
			ReportingPeriod: "2025-26",
			Status:          "submitted",
			CreatedAt:       time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC),
		},
	}
	return submissions.ListResult{
		Items: records,
		Total: len(records),
	}, nil
}

func (stubSubmissionsRepo) Create(_ context.Context, userID string, input submissions.ValidatedSubmission) (submissions.SubmissionRecord, error) {
	status := input.Status
	if status == "" {
		status = "submitted"
	}
	return submissions.SubmissionRecord{
		ID:              "33333333-3333-3333-3333-333333333333",
		SubmittedBy:     userID,
		SubmittedByName: "Test Owner",
		FrameworkCode:   input.FrameworkCode,
		ElementCode:     input.ElementCode,
		MetricLabel:     input.MetricLabel,
		MetricValue:     input.MetricValue,
		Unit:            input.Unit,
		ReportingPeriod: input.ReportingPeriod,
		EvidenceNote:    input.EvidenceNote,
		Status:          status,
		CreatedAt:       time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC),
	}, nil
}

func (stubSubmissionsRepo) UpdateStatus(_ context.Context, _ string, input submissions.UpdateStatusInput) (submissions.SubmissionRecord, error) {
	now := time.Date(2026, 12, 10, 12, 5, 0, 0, time.UTC)
	return submissions.SubmissionRecord{
		ID:              input.ID,
		SubmittedBy:     "22222222-2222-2222-2222-222222222222",
		SubmittedByName: "Test Owner",
		FrameworkCode:   "NAAC",
		ElementCode:     "2.2.2",
		MetricLabel:     "Student Teacher Ratio",
		MetricValue:     "14.5",
		ReportingPeriod: "2025-26",
		ReviewNote:      input.ReviewNote,
		Status:          input.Status,
		VerifiedAt:      &now,
		CreatedAt:       time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC),
	}, nil
}

func newTestRouter(pinger DBPinger, jwtSecret string) http.Handler {
	return newTestRouterWithGate(pinger, jwtSecret, stubAuthRepo{})
}

func newTestRouterWithGate(pinger DBPinger, jwtSecret string, authRepo auth.AuthRepository) http.Handler {
	prov := stubProvisioner{}
	return NewRouter(Dependencies{
		Logger:            slog.New(slog.NewTextHandler(io.Discard, nil)),
		AllowedOrigins:    []string{"http://localhost:3000"},
		Pinger:            pinger,
		Verifier:          auth.NewVerifier(auth.VerifierOptions{JWTSecret: jwtSecret}),
		GateRepo:          authRepo,
		PermissionChecker: contractPermChecker{},
		AuthHandler: auth.NewHandler(auth.HandlerOptions{
			Repo:        authRepo,
			Turnstile:   auth.NewTurnstileVerifier("", "development"),
			Provisioner: prov,
			DummyWork:   func(context.Context) {},
		}),
		OverviewHandler: overview.NewHandler(stubOverviewRepo{}),
		AdminHandler:    admin.NewHandler(stubAdminRepo{}),
		UsersHandler: users.NewHandler(users.HandlerOptions{
			Repo:            stubUsersRepo{},
			AuthAdmin:       usersAuthAdminAdapter{provisioner: prov},
			Mailer:          stubUsersMailer{},
			InstitutionName: "AcadIQ University",
			LoginURL:        "http://localhost:3000/login",
		}),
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

	t.Run("public POST /api/v1/auth/login works without JWT and removed legacy auth endpoints return 404/405", func(t *testing.T) {
		reqLogin := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(`{"identifier":"user@christuniversity.in","password":"Fake-Temp-Pass-0000"}`))
		recLogin := httptest.NewRecorder()
		router.ServeHTTP(recLogin, reqLogin)
		if recLogin.Code != http.StatusOK {
			t.Fatalf("login status = %d, want 200; body=%s", recLogin.Code, recLogin.Body.String())
		}
		if got := recLogin.Header().Get("Cache-Control"); got != "no-store" {
			t.Errorf("Cache-Control = %q, want no-store", got)
		}
		if got := recLogin.Header().Get("X-Content-Type-Options"); got != "nosniff" {
			t.Errorf("X-Content-Type-Options = %q, want nosniff", got)
		}

		for _, removedPath := range []string{"/api/v1/auth/" + "resolve-" + "login", "/api/v1/auth/" + "signup"} {
			req := httptest.NewRequest(http.MethodPost, removedPath, bytes.NewBufferString(`{}`))
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != http.StatusNotFound && rec.Code != http.StatusMethodNotAllowed {
				t.Fatalf("removed endpoint %s returned status = %d, want 404/405", removedPath, rec.Code)
			}
		}
	})

	t.Run("gated session allows /auth/me and /auth/change-password, blocks other routes with 403", func(t *testing.T) {
		gatedRouter := newTestRouterWithGate(mockPinger{}, secret, stubAuthRepo{
			gateState: auth.GateState{
				Exists:             true,
				Active:             true,
				MustChangePassword: true,
				TempExpired:        false,
			},
		})

		reqOverview := httptest.NewRequest(http.MethodGet, "/api/v1/institutional/overview", nil)
		reqOverview.Header.Set("Authorization", "Bearer "+adminTok)
		recOverview := httptest.NewRecorder()
		gatedRouter.ServeHTTP(recOverview, reqOverview)
		if recOverview.Code != http.StatusForbidden {
			t.Fatalf("gated overview status = %d, want 403; body=%s", recOverview.Code, recOverview.Body.String())
		}

		reqMe := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
		reqMe.Header.Set("Authorization", "Bearer "+adminTok)
		recMe := httptest.NewRecorder()
		gatedRouter.ServeHTTP(recMe, reqMe)
		if recMe.Code != http.StatusOK {
			t.Fatalf("gated /auth/me status = %d, want 200; body=%s", recMe.Code, recMe.Body.String())
		}

		reqChange := httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", bytes.NewBufferString(`{"new_password":"NewValidPass123!"}`))
		reqChange.Header.Set("Authorization", "Bearer "+adminTok)
		recChange := httptest.NewRecorder()
		gatedRouter.ServeHTTP(recChange, reqChange)
		if recChange.Code != http.StatusNoContent {
			t.Fatalf("gated /auth/change-password status = %d, want 204; body=%s", recChange.Code, recChange.Body.String())
		}
	})

	t.Run("admin users endpoints enforce admin role and allow PATCH in CORS", func(t *testing.T) {
		reqCORS := httptest.NewRequest(http.MethodOptions, "/api/v1/admin/users/33333333-3333-3333-3333-333333333333", nil)
		reqCORS.Header.Set("Origin", "http://localhost:3000")
		recCORS := httptest.NewRecorder()
		router.ServeHTTP(recCORS, reqCORS)
		if recCORS.Code != http.StatusNoContent {
			t.Fatalf("CORS OPTIONS status = %d, want 204", recCORS.Code)
		}

		reqViewer := httptest.NewRequest(http.MethodGet, "/api/v1/admin/users", nil)
		reqViewer.Header.Set("Authorization", "Bearer "+viewerTok)
		recViewer := httptest.NewRecorder()
		router.ServeHTTP(recViewer, reqViewer)
		if recViewer.Code != http.StatusForbidden {
			t.Fatalf("viewer GET /admin/users status = %d, want 403", recViewer.Code)
		}

		reqAdmin := httptest.NewRequest(http.MethodGet, "/api/v1/admin/users", nil)
		reqAdmin.Header.Set("Authorization", "Bearer "+adminTok)
		recAdmin := httptest.NewRecorder()
		router.ServeHTTP(recAdmin, reqAdmin)
		if recAdmin.Code != http.StatusOK {
			t.Fatalf("admin GET /admin/users status = %d, want 200; body=%s", recAdmin.Code, recAdmin.Body.String())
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

func (stubUsersRepo) BulkUpdateUsers(context.Context, string, []string, users.UpdateUserPatch) ([]users.UserRecord, error) {
	return nil, errors.New("not faked: see TestFullStackModule1")
}

func (stubUsersRepo) ListRecentSignIns(context.Context, string, string, int) ([]users.SignInEvent, error) {
	return nil, errors.New("not faked: see TestFullStackModule1")
}

func (stubAuthRepo) CreatePasswordReset(context.Context, auth.PasswordResetRequest) (auth.PasswordResetAccount, bool, error) {
	return auth.PasswordResetAccount{}, false, errors.New("not faked: see TestFullStackModule1")
}

func (stubAuthRepo) ResetPassword(context.Context, string, func(context.Context, auth.PasswordResetClaim) error) error {
	return errors.New("not faked: see TestFullStackModule1")
}
