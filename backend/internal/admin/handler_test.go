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
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

type mockAdminRepo struct {
	me        MeResponse
	meErr     error
	state     AcadIQControlState
	getErr    error
	upserted  AcadIQControlState
	upsertErr error
	gotState  AcadIQControlState

	createObsInput CreateObservationInput
	createObsResp  ObservationRecord
	createObsErr   error

	updateObsID    string
	updateObsPatch UpdateObservationPatch
	updateObsResp  ObservationRecord
	updateObsErr   error

	deleteObsID  string
	deleteObsErr error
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

func (m *mockAdminRepo) CreateObservation(_ context.Context, _ string, input CreateObservationInput) (ObservationRecord, error) {
	m.createObsInput = input
	if m.createObsErr != nil {
		return ObservationRecord{}, m.createObsErr
	}
	if m.createObsResp.ID != "" {
		return m.createObsResp, nil
	}
	now := time.Now().UTC()
	return ObservationRecord{
		ID:            "11111111-1111-1111-1111-111111111111",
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

func (m *mockAdminRepo) UpdateObservation(_ context.Context, _ string, id string, patch UpdateObservationPatch) (ObservationRecord, error) {
	m.updateObsID = id
	m.updateObsPatch = patch
	if m.updateObsErr != nil {
		return ObservationRecord{}, m.updateObsErr
	}
	if m.updateObsResp.ID != "" {
		return m.updateObsResp, nil
	}
	now := time.Now().UTC()
	return ObservationRecord{
		ID:            id,
		Severity:      "warning",
		Title:         "Updated observation",
		FrameworkTags: []string{},
		Status:        "resolved",
		CreatedAt:     now,
		UpdatedAt:     now,
	}, nil
}

func (m *mockAdminRepo) DeleteObservation(_ context.Context, _ string, id string) error {
	m.deleteObsID = id
	return m.deleteObsErr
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

func TestPGRepositoryNilRunnerReturnsUnavailable(t *testing.T) {
	repo := NewPGRepository(nil, "Test University")
	ctx := context.Background()
	userID := "22222222-2222-2222-2222-222222222222"
	obsID := "33333333-3333-3333-3333-333333333333"

	if _, err := repo.GetControlState(ctx, userID); !errors.Is(err, db.ErrPoolUnavailable) {
		t.Fatalf("GetControlState err = %v, want ErrPoolUnavailable", err)
	}
	if _, err := repo.UpsertControlState(ctx, userID, DefaultControlState()); !errors.Is(err, db.ErrPoolUnavailable) {
		t.Fatalf("UpsertControlState err = %v, want ErrPoolUnavailable", err)
	}
	if _, err := repo.CreateObservation(ctx, userID, CreateObservationInput{
		Severity: "warning", Title: "Missing proofs", Status: "open",
	}); !errors.Is(err, db.ErrPoolUnavailable) {
		t.Fatalf("CreateObservation err = %v, want ErrPoolUnavailable", err)
	}
	if _, err := repo.UpdateObservation(ctx, userID, obsID, UpdateObservationPatch{}); !errors.Is(err, db.ErrPoolUnavailable) {
		t.Fatalf("UpdateObservation err = %v, want ErrPoolUnavailable", err)
	}
	if err := repo.DeleteObservation(ctx, userID, obsID); !errors.Is(err, db.ErrPoolUnavailable) {
		t.Fatalf("DeleteObservation err = %v, want ErrPoolUnavailable", err)
	}
}

func TestObservationHandlers(t *testing.T) {
	claims := auth.Claims{
		UserID: "22222222-2222-2222-2222-222222222222",
		Role:   "admin",
	}
	obsID := "44444444-4444-4444-4444-444444444444"

	withObservationIDParam := func(req *http.Request, id string) *http.Request {
		rctx := chi.NewRouteContext()
		rctx.URLParams.Add("id", id)
		return req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
	}

	t.Run("POST /api/v1/admin/observations 201 created", func(t *testing.T) {
		repo := &mockAdminRepo{}
		h := NewHandler(repo)
		body := `{"severity":"critical","title":"Criterion 3 evidence overdue","description":"Grant proofs pending","framework_tags":["NAAC","AQAR"],"owning_unit":"Research Cell"}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/observations", strings.NewReader(body))
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()

		h.CreateObservation(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want 201; body=%s", rec.Code, rec.Body.String())
		}
		if repo.createObsInput.Status != "open" || repo.createObsInput.Severity != "critical" {
			t.Fatalf("unexpected input: %+v", repo.createObsInput)
		}
		var got ObservationRecord
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("unmarshal response failed: %v", err)
		}
		if got.Title != "Criterion 3 evidence overdue" || len(got.FrameworkTags) != 2 {
			t.Fatalf("unexpected response record: %+v", got)
		}
	})

	t.Run("POST /api/v1/admin/observations error paths", func(t *testing.T) {
		hNoClaims := NewHandler(&mockAdminRepo{})
		rec401 := httptest.NewRecorder()
		hNoClaims.CreateObservation(rec401, httptest.NewRequest(http.MethodPost, "/api/v1/admin/observations", strings.NewReader(`{}`)))
		if rec401.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec401.Code)
		}

		hNil := NewHandler(nil)
		req503 := httptest.NewRequest(http.MethodPost, "/api/v1/admin/observations", strings.NewReader(`{}`))
		req503 = req503.WithContext(auth.WithClaims(req503.Context(), claims))
		rec503 := httptest.NewRecorder()
		hNil.CreateObservation(rec503, req503)
		if rec503.Code != http.StatusServiceUnavailable {
			t.Fatalf("status = %d, want 503", rec503.Code)
		}

		h := NewHandler(&mockAdminRepo{})
		oversized := bytes.Repeat([]byte("a"), int(MaxObservationBodyBytes)+10)
		req413 := httptest.NewRequest(http.MethodPost, "/api/v1/admin/observations", bytes.NewReader(oversized))
		req413 = req413.WithContext(auth.WithClaims(req413.Context(), claims))
		rec413 := httptest.NewRecorder()
		h.CreateObservation(rec413, req413)
		if rec413.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("status = %d, want 413", rec413.Code)
		}

		req400 := httptest.NewRequest(http.MethodPost, "/api/v1/admin/observations", strings.NewReader(`{"severity":"positive","title":"Bad"}`))
		req400 = req400.WithContext(auth.WithClaims(req400.Context(), claims))
		rec400 := httptest.NewRecorder()
		h.CreateObservation(rec400, req400)
		if rec400.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want 400; body=%s", rec400.Code, rec400.Body.String())
		}
	})

	t.Run("PATCH /api/v1/admin/observations/{id}", func(t *testing.T) {
		repo := &mockAdminRepo{}
		h := NewHandler(repo)

		req := httptest.NewRequest(http.MethodPatch, "/api/v1/admin/observations/"+obsID, strings.NewReader(`{"status":"resolved","severity":"info"}`))
		req = withObservationIDParam(req, obsID)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()
		h.UpdateObservation(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		if repo.updateObsID != obsID || repo.updateObsPatch.Status == nil || *repo.updateObsPatch.Status != "resolved" {
			t.Fatalf("unexpected update call: id=%q patch=%+v", repo.updateObsID, repo.updateObsPatch)
		}

		reqBadID := httptest.NewRequest(http.MethodPatch, "/api/v1/admin/observations/not-a-uuid", strings.NewReader(`{"status":"resolved"}`))
		reqBadID = withObservationIDParam(reqBadID, "not-a-uuid")
		reqBadID = reqBadID.WithContext(auth.WithClaims(reqBadID.Context(), claims))
		recBadID := httptest.NewRecorder()
		h.UpdateObservation(recBadID, reqBadID)
		if recBadID.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want 400", recBadID.Code)
		}

		h404 := NewHandler(&mockAdminRepo{updateObsErr: ErrObservationNotFound})
		req404 := httptest.NewRequest(http.MethodPatch, "/api/v1/admin/observations/"+obsID, strings.NewReader(`{"status":"resolved"}`))
		req404 = withObservationIDParam(req404, obsID)
		req404 = req404.WithContext(auth.WithClaims(req404.Context(), claims))
		rec404 := httptest.NewRecorder()
		h404.UpdateObservation(rec404, req404)
		if rec404.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want 404", rec404.Code)
		}
	})

	t.Run("DELETE /api/v1/admin/observations/{id}", func(t *testing.T) {
		repo := &mockAdminRepo{}
		h := NewHandler(repo)

		req := httptest.NewRequest(http.MethodDelete, "/api/v1/admin/observations/"+obsID, nil)
		req = withObservationIDParam(req, obsID)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()
		h.DeleteObservation(rec, req)
		if rec.Code != http.StatusNoContent {
			t.Fatalf("status = %d, want 204; body=%s", rec.Code, rec.Body.String())
		}
		if repo.deleteObsID != obsID {
			t.Fatalf("deleteObsID = %q, want %q", repo.deleteObsID, obsID)
		}

		reqBadID := httptest.NewRequest(http.MethodDelete, "/api/v1/admin/observations/bad", nil)
		reqBadID = withObservationIDParam(reqBadID, "bad")
		reqBadID = reqBadID.WithContext(auth.WithClaims(reqBadID.Context(), claims))
		recBadID := httptest.NewRecorder()
		h.DeleteObservation(recBadID, reqBadID)
		if recBadID.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want 400", recBadID.Code)
		}

		h404 := NewHandler(&mockAdminRepo{deleteObsErr: ErrObservationNotFound})
		req404 := httptest.NewRequest(http.MethodDelete, "/api/v1/admin/observations/"+obsID, nil)
		req404 = withObservationIDParam(req404, obsID)
		req404 = req404.WithContext(auth.WithClaims(req404.Context(), claims))
		rec404 := httptest.NewRecorder()
		h404.DeleteObservation(rec404, req404)
		if rec404.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want 404", rec404.Code)
		}
	})
}
