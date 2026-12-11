package overview

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

type mockOverviewRepo struct {
	payload Payload
	err     error
	gotUID  string
}

func (m *mockOverviewRepo) GetOverview(_ context.Context, userID string) (Payload, error) {
	m.gotUID = userID
	if m.err != nil {
		return Payload{}, m.err
	}
	return m.payload, nil
}

func TestDefaultOverviewToDTOContract(t *testing.T) {
	dto := DefaultOverview().ToDTO()

	raw, err := json.Marshal(dto)
	if err != nil {
		t.Fatalf("json.Marshal(dto) failed: %v", err)
	}

	var top map[string]any
	if err := json.Unmarshal(raw, &top); err != nil {
		t.Fatalf("json.Unmarshal failed: %v", err)
	}

	expectedTopKeys := []string{
		"institution_name",
		"brief_label",
		"data_layer_status",
		"reporting_cycle",
		"last_updated",
		"kpis",
		"framework_readiness",
		"key_observations",
		"data_confidence_mix",
	}
	if len(top) != len(expectedTopKeys) {
		t.Fatalf("top-level key count = %d, want %d; keys=%v", len(top), len(expectedTopKeys), top)
	}
	for _, key := range expectedTopKeys {
		if _, ok := top[key]; !ok {
			t.Errorf("missing expected snake_case top-level key %q", key)
		}
	}

	// Verify nested snake_case keys and non-null slices.
	kpis, ok := top["kpis"].([]any)
	if !ok || len(kpis) == 0 {
		t.Fatalf("expected non-empty kpis array, got %T (%v)", top["kpis"], top["kpis"])
	}
	firstKPI := kpis[0].(map[string]any)
	for _, key := range []string{"id", "label", "value", "delta_tone", "accent"} {
		if _, exists := firstKPI[key]; !exists {
			t.Errorf("kpi[0] missing key %q", key)
		}
	}

	frameworks, ok := top["framework_readiness"].([]any)
	if !ok || len(frameworks) == 0 {
		t.Fatalf("expected non-empty framework_readiness array, got %T", top["framework_readiness"])
	}
	firstFW := frameworks[0].(map[string]any)
	for _, key := range []string{"id", "name", "short_code", "score_pct", "status", "shared_elements_count", "open_gaps_count", "owning_unit", "last_synced_at"} {
		if _, exists := firstFW[key]; !exists {
			t.Errorf("framework_readiness[0] missing key %q", key)
		}
	}

	obs, ok := top["key_observations"].([]any)
	if !ok || len(obs) == 0 {
		t.Fatalf("expected non-empty key_observations array, got %T", top["key_observations"])
	}
	firstObs := obs[0].(map[string]any)
	for _, key := range []string{"id", "severity", "title", "description", "framework_tags", "owning_unit"} {
		if _, exists := firstObs[key]; !exists {
			t.Errorf("key_observations[0] missing key %q", key)
		}
	}

	mix, ok := top["data_confidence_mix"].([]any)
	if !ok || len(mix) == 0 {
		t.Fatalf("expected non-empty data_confidence_mix array, got %T", top["data_confidence_mix"])
	}
	firstMix := mix[0].(map[string]any)
	for _, key := range []string{"id", "label", "percentage", "color", "element_count"} {
		if _, exists := firstMix[key]; !exists {
			t.Errorf("data_confidence_mix[0] missing key %q", key)
		}
	}
}

func TestPayloadToDTONonNullSlicesAndDerivedStatus(t *testing.T) {
	p := Payload{
		InstitutionName: "Test Univ",
		FrameworkReadiness: []FrameworkReadinessItem{
			{ID: "fw-1", Name: "NAAC", ShortCode: "NAAC", ScorePct: 85},
			{ID: "fw-2", Name: "ESG", ShortCode: "ESG", ScorePct: 65},
			{ID: "fw-3", Name: "Risk", ShortCode: "RSK", ScorePct: 45},
		},
	}

	dto := p.ToDTO()
	if dto.KPIs == nil || dto.KeyObservations == nil || dto.DataConfidenceMix == nil {
		t.Fatalf("expected non-nil slices from ToDTO(), got kpis=%v obs=%v mix=%v", dto.KPIs, dto.KeyObservations, dto.DataConfidenceMix)
	}
	if dto.FrameworkReadiness[0].Status != "on_track" {
		t.Errorf("score 85 status = %q, want on_track", dto.FrameworkReadiness[0].Status)
	}
	if dto.FrameworkReadiness[1].Status != "watch" {
		t.Errorf("score 65 status = %q, want watch", dto.FrameworkReadiness[1].Status)
	}
	if dto.FrameworkReadiness[2].Status != "at_risk" {
		t.Errorf("score 45 status = %q, want at_risk", dto.FrameworkReadiness[2].Status)
	}

	raw, err := json.Marshal(dto)
	if err != nil {
		t.Fatalf("json.Marshal failed: %v", err)
	}
	var decoded map[string]json.RawMessage
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("json.Unmarshal failed: %v", err)
	}
	for _, sliceKey := range []string{"kpis", "framework_readiness", "key_observations", "data_confidence_mix"} {
		if string(decoded[sliceKey]) == "null" {
			t.Errorf("%s serialized as null instead of JSON array", sliceKey)
		}
	}
}

func TestGetOverviewHandler(t *testing.T) {
	claims := auth.Claims{
		UserID: "22222222-2222-2222-2222-222222222222",
		Role:   "viewer",
	}

	t.Run("401 without claims", func(t *testing.T) {
		h := NewHandler(&mockOverviewRepo{})
		req := httptest.NewRequest(http.MethodGet, "/api/v1/institutional/overview", nil)
		rec := httptest.NewRecorder()

		h.GetOverview(rec, req)

		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401; body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("503 with nil repository", func(t *testing.T) {
		h := NewHandler(nil)
		req := httptest.NewRequest(http.MethodGet, "/api/v1/institutional/overview", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()

		h.GetOverview(rec, req)

		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("status = %d, want 503; body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("200 returns snake_case DTO from repository", func(t *testing.T) {
		repo := &mockOverviewRepo{payload: DefaultOverview()}
		h := NewHandler(repo)
		req := httptest.NewRequest(http.MethodGet, "/api/v1/institutional/overview", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()

		h.GetOverview(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		if repo.gotUID != claims.UserID {
			t.Errorf("repo called with user=%q, want %q", repo.gotUID, claims.UserID)
		}
		if ct := rec.Header().Get("Content-Type"); ct != "application/json; charset=utf-8" {
			t.Errorf("Content-Type = %q", ct)
		}

		var got GoOverviewResponseDTO
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatalf("unmarshal response failed: %v", err)
		}
		if got.InstitutionName != DefaultOverview().InstitutionName {
			t.Errorf("InstitutionName = %q, want %q", got.InstitutionName, DefaultOverview().InstitutionName)
		}
		if len(got.KPIs) == 0 || len(got.FrameworkReadiness) == 0 {
			t.Errorf("expected populated slices in DTO, got %+v", got)
		}
	})

	t.Run("maps repository PostgreSQL and pool errors", func(t *testing.T) {
		cases := []struct {
			name       string
			err        error
			wantStatus int
		}{
			{
				name:       "P0409 -> 409",
				err:        fmt.Errorf("wrapped: %w", &pgconn.PgError{Code: "P0409", Message: "conflict"}),
				wantStatus: http.StatusConflict,
			},
			{
				name:       "42501 -> 403",
				err:        &pgconn.PgError{Code: "42501"},
				wantStatus: http.StatusForbidden,
			},
			{
				name:       "ErrPoolUnavailable -> 503",
				err:        db.ErrPoolUnavailable,
				wantStatus: http.StatusServiceUnavailable,
			},
			{
				name:       "unknown error -> 500",
				err:        errors.New("boom"),
				wantStatus: http.StatusInternalServerError,
			},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				h := NewHandler(&mockOverviewRepo{err: tc.err})
				req := httptest.NewRequest(http.MethodGet, "/api/v1/institutional/overview", nil)
				req = req.WithContext(auth.WithClaims(req.Context(), claims))
				rec := httptest.NewRecorder()

				h.GetOverview(rec, req)

				if rec.Code != tc.wantStatus {
					t.Fatalf("status = %d, want %d; body=%s", rec.Code, tc.wantStatus, rec.Body.String())
				}
			})
		}
	})
}

func TestMemoryRepositoryGetOverview(t *testing.T) {
	repo := NewMemoryRepository("AcadIQ University")
	got, err := repo.GetOverview(context.Background(), "22222222-2222-2222-2222-222222222222")
	if err != nil {
		t.Fatalf("GetOverview failed: %v", err)
	}
	if got.InstitutionName != "AcadIQ University" {
		t.Fatalf("InstitutionName = %q, want AcadIQ University", got.InstitutionName)
	}

	defaultRepo := NewMemoryRepository("")
	def, err := defaultRepo.GetOverview(context.Background(), "")
	if err != nil {
		t.Fatalf("default GetOverview failed: %v", err)
	}
	if def.InstitutionName != DefaultOverview().InstitutionName {
		t.Fatalf("InstitutionName = %q, want %q", def.InstitutionName, DefaultOverview().InstitutionName)
	}
}
