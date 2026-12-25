package admin

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

type mockAdminRepo struct {
	me    MeResponse
	meErr error
}

func (m *mockAdminRepo) GetMe(context.Context, string) (MeResponse, error) {
	return m.me, m.meErr
}

func TestGetMeHandler(t *testing.T) {
	claims := auth.Claims{
		UserID: "22222222-2222-2222-2222-222222222222",
		Role:   "admin",
	}

	t.Run("401 without claims", func(t *testing.T) {
		h := NewHandler(&mockAdminRepo{})
		rec := httptest.NewRecorder()
		h.GetMe(rec, httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
	})

	t.Run("403 on ErrAccountInactive", func(t *testing.T) {
		h := NewHandler(&mockAdminRepo{meErr: ErrAccountInactive})
		req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()

		h.GetMe(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want 403; body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("200 matches docs/auth-provisioning/CONTRACT.md 3.4 JSON contract", func(t *testing.T) {
		username := "alice.iqac"
		want := MeResponse{
			UserID:             claims.UserID,
			InstitutionName:    "AcadIQ University",
			FullName:           "Dr. Alice",
			Username:           &username,
			Email:              "alice@christuniversity.in",
			Role:               "admin",
			IsAdmin:            true,
			Active:             true,
			MustChangePassword: false,
			Permissions: []PermissionDTO{
				{Action: "read", Resource: "report"},
				{Action: "manage", Resource: "user"},
			},
		}
		h := NewHandler(&mockAdminRepo{me: want})
		req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()

		h.GetMe(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}

		var raw map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
			t.Fatalf("unmarshal response failed: %v", err)
		}
		expectedKeys := []string{
			"user_id",
			"institution_name",
			"full_name",
			"username",
			"email",
			"role",
			"is_admin",
			"active",
			"must_change_password",
			"permissions",
		}
		for _, k := range expectedKeys {
			if _, ok := raw[k]; !ok {
				t.Errorf("missing expected /api/v1/auth/me key %q", k)
			}
		}

		var got MeResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("unmarshal into MeResponse failed: %v", err)
		}
		if got.UserID != want.UserID || got.InstitutionName != want.InstitutionName || len(got.Permissions) != 2 ||
			got.Username == nil || *got.Username != username || !got.IsAdmin {
			t.Errorf("decoded MeResponse mismatch: got=%+v want=%+v", got, want)
		}
	})
}

func TestPGRepositoryNilRunnerReturnsUnavailable(t *testing.T) {
	_, err := NewPGRepository(nil, "Test University").GetMe(context.Background(), "22222222-2222-2222-2222-222222222222")
	if !errors.Is(err, db.ErrPoolUnavailable) {
		t.Fatalf("GetMe err = %v, want ErrPoolUnavailable", err)
	}
}
