package admin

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

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
)

type mockAdminRepo struct {
	me        MeResponse
	meErr     error
	state     AcadIQControlState
	getErr    error
	upserted  AcadIQControlState
	upsertErr error
	gotState  AcadIQControlState
}

func (m *mockAdminRepo) GetMe(_ context.Context, _ string) (MeResponse, error) {
	if m.meErr != nil {
		return MeResponse{}, m.meErr
	}
	return m.me, nil
}

func (m *mockAdminRepo) GetControlState(_ context.Context, _ string) (AcadIQControlState, error) {
	if m.getErr != nil {
		return AcadIQControlState{}, m.getErr
	}
	return m.state, nil
}

func (m *mockAdminRepo) UpsertControlState(_ context.Context, _ string, state AcadIQControlState) (AcadIQControlState, error) {
	m.gotState = state
	if m.upsertErr != nil {
		return AcadIQControlState{}, m.upsertErr
	}
	if m.upserted.Version == 0 {
		return state, nil
	}
	return m.upserted, nil
}

func TestDefaultControlStateValidateAndJSONContract(t *testing.T) {
	state := DefaultControlState()
	if err := state.Validate(); err != nil {
		t.Fatalf("DefaultControlState().Validate() failed: %v", err)
	}

	raw, err := json.Marshal(state)
	if err != nil {
		t.Fatalf("json.Marshal failed: %v", err)
	}

	var top map[string]any
	if err := json.Unmarshal(raw, &top); err != nil {
		t.Fatalf("json.Unmarshal failed: %v", err)
	}

	wantKeys := []string{
		"version",
		"autoDeriveKpis",
		"overview",
		"modules",
		"validationGates",
		"connectors",
		"domainOwners",
		"auditLog",
	}
	if len(top) != len(wantKeys) {
		t.Fatalf("top-level key count = %d, want %d; got=%v", len(top), len(wantKeys), top)
	}
	for _, k := range wantKeys {
		if _, ok := top[k]; !ok {
			t.Errorf("missing expected AcadIQControlState key %q", k)
		}
	}
	if v, ok := top["version"].(float64); !ok || v != 1 {
		t.Errorf("version = %v, want 1", top["version"])
	}
	if auto, ok := top["autoDeriveKpis"].(bool); !ok || !auto {
		t.Errorf("autoDeriveKpis = %v, want true", top["autoDeriveKpis"])
	}

	// Round-trip through DecodeAndValidateControlState must succeed.
	decoded, err := DecodeAndValidateControlState(raw)
	if err != nil {
		t.Fatalf("DecodeAndValidateControlState(DefaultControlState) failed: %v", err)
	}
	if len(decoded.Modules) != 15 {
		t.Errorf("len(Modules) = %d, want 15", len(decoded.Modules))
	}
	if len(decoded.ValidationGates) != 5 {
		t.Errorf("len(ValidationGates) = %d, want 5", len(decoded.ValidationGates))
	}
}

func TestDecodeAndValidateControlStateRejectsInvalidInputs(t *testing.T) {
	validBytes, err := json.Marshal(DefaultControlState())
	if err != nil {
		t.Fatalf("marshal default state: %v", err)
	}

	t.Run("rejects version != 1", func(t *testing.T) {
		for _, v := range []int{0, 2, -1} {
			s := DefaultControlState()
			s.Version = v
			b, _ := json.Marshal(s)
			if _, err := DecodeAndValidateControlState(b); err == nil {
				t.Errorf("expected error for version=%d", v)
			}
		}
	})

	t.Run("rejects missing or null top-level keys", func(t *testing.T) {
		for _, key := range []string{"version", "overview", "modules", "validationGates", "connectors", "domainOwners", "auditLog"} {
			var obj map[string]json.RawMessage
			_ = json.Unmarshal(validBytes, &obj)
			delete(obj, key)
			b, _ := json.Marshal(obj)
			if _, err := DecodeAndValidateControlState(b); err == nil {
				t.Errorf("expected error when key %q is missing", key)
			}

			_ = json.Unmarshal(validBytes, &obj)
			obj[key] = json.RawMessage("null")
			bNull, _ := json.Marshal(obj)
			if _, err := DecodeAndValidateControlState(bNull); err == nil {
				t.Errorf("expected error when key %q is null", key)
			}
		}
	})

	t.Run("rejects invalid enums", func(t *testing.T) {
		mutators := []struct {
			name   string
			mutate func(*AcadIQControlState)
		}{
			{"module status", func(s *AcadIQControlState) { s.Modules[0].Status = "deprecated" }},
			{"validation gate mode", func(s *AcadIQControlState) { s.ValidationGates[0].Mode = "strict" }},
			{"connector status", func(s *AcadIQControlState) { s.Connectors[0].Status = "offline" }},
			{"observation severity", func(s *AcadIQControlState) { s.Overview.KeyObservations[0].Severity = "info" }},
			{"kpi accent", func(s *AcadIQControlState) { s.Overview.KPIs[0].Accent = "purple" }},
			{"kpi deltaTone", func(s *AcadIQControlState) { s.Overview.KPIs[0].DeltaTone = "warn" }},
			{"framework status", func(s *AcadIQControlState) { s.Overview.FrameworkReadiness[0].Status = "critical" }},
			{"confidence segment id", func(s *AcadIQControlState) { s.Overview.DataConfidenceMix[0].ID = "unknown" }},
		}

		for _, m := range mutators {
			t.Run(m.name, func(t *testing.T) {
				s := DefaultControlState()
				m.mutate(&s)
				b, _ := json.Marshal(s)
				if _, err := DecodeAndValidateControlState(b); err == nil {
					t.Errorf("expected validation error for invalid %s", m.name)
				}
			})
		}
	})

	t.Run("rejects out-of-range scorePct and passRatePct", func(t *testing.T) {
		for _, score := range []float64{-0.1, 100.1} {
			s := DefaultControlState()
			s.Overview.FrameworkReadiness[0].ScorePct = score
			b, _ := json.Marshal(s)
			if _, err := DecodeAndValidateControlState(b); err == nil {
				t.Errorf("expected error for scorePct=%v", score)
			}
		}

		for _, rate := range []float64{-1, 101} {
			s := DefaultControlState()
			s.ValidationGates[0].PassRatePct = rate
			b, _ := json.Marshal(s)
			if _, err := DecodeAndValidateControlState(b); err == nil {
				t.Errorf("expected error for passRatePct=%v", rate)
			}
		}
	})

	t.Run("rejects trailing JSON garbage and non-object payloads", func(t *testing.T) {
		trailingCases := [][]byte{
			append(append([]byte{}, validBytes...), []byte(`{"extra":true}`)...),
			append(append([]byte{}, validBytes...), []byte(` trailing`)...),
			[]byte(`[]`),
			[]byte(`"string"`),
			[]byte(``),
		}
		for i, payload := range trailingCases {
			if _, err := DecodeAndValidateControlState(payload); err == nil {
				t.Errorf("case %d: expected error for invalid payload", i)
			}
		}
	})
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
			IsApexAdmin:        true,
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
			"is_apex_admin",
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
			got.Username == nil || *got.Username != username || !got.IsApexAdmin {
			t.Errorf("decoded MeResponse mismatch: got=%+v want=%+v", got, want)
		}
	})
}

func TestControlStateHandlers(t *testing.T) {
	claims := auth.Claims{
		UserID: "22222222-2222-2222-2222-222222222222",
		Role:   "admin",
	}

	t.Run("GET /api/v1/admin/control-state", func(t *testing.T) {
		hNoClaims := NewHandler(&mockAdminRepo{})
		rec401 := httptest.NewRecorder()
		hNoClaims.GetControlState(rec401, httptest.NewRequest(http.MethodGet, "/api/v1/admin/control-state", nil))
		if rec401.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec401.Code)
		}

		hOK := NewHandler(&mockAdminRepo{state: DefaultControlState()})
		req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/control-state", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec200 := httptest.NewRecorder()
		hOK.GetControlState(rec200, req)
		if rec200.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec200.Code, rec200.Body.String())
		}
		var got AcadIQControlState
		if err := json.Unmarshal(rec200.Body.Bytes(), &got); err != nil {
			t.Fatalf("unmarshal GET response failed: %v", err)
		}
		if got.Version != 1 || len(got.Modules) != 15 {
			t.Errorf("unexpected control state returned: version=%d modules=%d", got.Version, len(got.Modules))
		}
	})

	t.Run("PUT /api/v1/admin/control-state 200 valid update", func(t *testing.T) {
		state := DefaultControlState()
		state.AutoDeriveKpis = false
		body, _ := json.Marshal(state)

		repo := &mockAdminRepo{}
		h := NewHandler(repo)
		req := httptest.NewRequest(http.MethodPut, "/api/v1/admin/control-state", bytes.NewReader(body))
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()

		h.PutControlState(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		if repo.gotState.AutoDeriveKpis != false {
			t.Errorf("expected AutoDeriveKpis=false persisted to repo")
		}
	})

	t.Run("PUT /api/v1/admin/control-state 400 invalid JSON and validation", func(t *testing.T) {
		h := NewHandler(&mockAdminRepo{})

		cases := []struct {
			name string
			body string
		}{
			{"malformed json", `{invalid`},
			{"wrong version", func() string {
				s := DefaultControlState()
				s.Version = 2
				b, _ := json.Marshal(s)
				return string(b)
			}()},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				req := httptest.NewRequest(http.MethodPut, "/api/v1/admin/control-state", strings.NewReader(tc.body))
				req = req.WithContext(auth.WithClaims(req.Context(), claims))
				rec := httptest.NewRecorder()
				h.PutControlState(rec, req)
				if rec.Code != http.StatusBadRequest {
					t.Fatalf("status = %d, want 400; body=%s", rec.Code, rec.Body.String())
				}
			})
		}
	})

	t.Run("PUT /api/v1/admin/control-state 413 payload > 1 MiB", func(t *testing.T) {
		h := NewHandler(&mockAdminRepo{})
		oversized := bytes.Repeat([]byte("a"), int(MaxControlStateBodyBytes)+10)
		req := httptest.NewRequest(http.MethodPut, "/api/v1/admin/control-state", bytes.NewReader(oversized))
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()

		h.PutControlState(rec, req)
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("status = %d, want 413; body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("PUT /api/v1/admin/control-state 409 on P0409", func(t *testing.T) {
		body, _ := json.Marshal(DefaultControlState())
		repo := &mockAdminRepo{
			upsertErr: fmt.Errorf("upsert: %w", &pgconn.PgError{Code: "P0409", Message: "conflict on protected state"}),
		}
		h := NewHandler(repo)
		req := httptest.NewRequest(http.MethodPut, "/api/v1/admin/control-state", bytes.NewReader(body))
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()

		h.PutControlState(rec, req)
		if rec.Code != http.StatusConflict {
			t.Fatalf("status = %d, want 409; body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("PUT /api/v1/admin/control-state 401 without claims and 500 on unknown error", func(t *testing.T) {
		body, _ := json.Marshal(DefaultControlState())
		hNoClaims := NewHandler(&mockAdminRepo{})
		rec401 := httptest.NewRecorder()
		hNoClaims.PutControlState(rec401, httptest.NewRequest(http.MethodPut, "/api/v1/admin/control-state", bytes.NewReader(body)))
		if rec401.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec401.Code)
		}

		hErr := NewHandler(&mockAdminRepo{upsertErr: errors.New("unexpected")})
		req := httptest.NewRequest(http.MethodPut, "/api/v1/admin/control-state", bytes.NewReader(body))
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec500 := httptest.NewRecorder()
		hErr.PutControlState(rec500, req)
		if rec500.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500", rec500.Code)
		}
	})
}

func TestPGRepositoryInMemoryControlState(t *testing.T) {
	repo := NewPGRepository(nil, "Test University")
	ctx := context.Background()
	userID := "22222222-2222-2222-2222-222222222222"

	got, err := repo.GetControlState(ctx, userID)
	if err != nil {
		t.Fatalf("GetControlState failed: %v", err)
	}
	if got.Overview.InstitutionName != "Test University" {
		t.Fatalf("InstitutionName = %q, want Test University", got.Overview.InstitutionName)
	}

	got.AutoDeriveKpis = false
	persisted, err := repo.UpsertControlState(ctx, userID, got)
	if err != nil {
		t.Fatalf("UpsertControlState failed: %v", err)
	}
	if persisted.AutoDeriveKpis {
		t.Fatalf("expected persisted AutoDeriveKpis=false")
	}

	reloaded, err := repo.GetControlState(ctx, userID)
	if err != nil {
		t.Fatalf("GetControlState after upsert failed: %v", err)
	}
	if reloaded.AutoDeriveKpis {
		t.Fatalf("expected reloaded AutoDeriveKpis=false")
	}
}
