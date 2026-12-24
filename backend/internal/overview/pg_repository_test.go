package overview

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

type fakeTxRunner struct {
	tx      pgx.Tx
	err     error
	gotUser string
}

func (f *fakeTxRunner) WithUserTx(_ context.Context, userID string, fn func(pgx.Tx) error) error {
	f.gotUser = userID
	if f.err != nil {
		return f.err
	}
	return fn(f.tx)
}

type fakeRow struct {
	values []any
	err    error
}

func (r fakeRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	return assignValues(r.values, dest)
}

type fakeRows struct {
	records [][]any
	idx     int
	err     error
	closed  bool
}

func (r *fakeRows) Close() {
	r.closed = true
}

func (r *fakeRows) Err() error {
	return r.err
}

func (r *fakeRows) CommandTag() pgconn.CommandTag {
	return pgconn.CommandTag{}
}

func (r *fakeRows) FieldDescriptions() []pgconn.FieldDescription {
	return nil
}

func (r *fakeRows) Next() bool {
	if r.closed || r.err != nil {
		return false
	}
	if r.idx >= len(r.records) {
		r.closed = true
		return false
	}
	r.idx++
	return true
}

func (r *fakeRows) Scan(dest ...any) error {
	if r.idx == 0 || r.idx > len(r.records) {
		return errors.New("scan called without active row")
	}
	return assignValues(r.records[r.idx-1], dest)
}

func (r *fakeRows) Values() ([]any, error) {
	if r.idx == 0 || r.idx > len(r.records) {
		return nil, errors.New("values called without active row")
	}
	return r.records[r.idx-1], nil
}

func (r *fakeRows) RawValues() [][]byte {
	return nil
}

func (r *fakeRows) Conn() *pgx.Conn {
	return nil
}

func (r *fakeRows) TypeMap() *pgtype.Map {
	return nil
}

func assignValues(src []any, dest []any) error {
	if len(src) != len(dest) {
		return fmt.Errorf("column count mismatch: got %d values for %d dests", len(src), len(dest))
	}
	for i, val := range src {
		dv := reflect.ValueOf(dest[i])
		if dv.Kind() != reflect.Ptr || dv.IsNil() {
			return fmt.Errorf("dest[%d] is not a non-nil pointer (%T)", i, dest[i])
		}
		elem := dv.Elem()
		if val == nil {
			elem.Set(reflect.Zero(elem.Type()))
			continue
		}
		sv := reflect.ValueOf(val)
		if sv.Type().AssignableTo(elem.Type()) {
			elem.Set(sv)
			continue
		}
		if sv.Type().ConvertibleTo(elem.Type()) {
			elem.Set(sv.Convert(elem.Type()))
			continue
		}
		return fmt.Errorf("cannot assign %T to %s at col %d", val, elem.Type(), i)
	}
	return nil
}

type fakeOverviewTx struct {
	queriesCalled []string
	queryRowFn    func(sql string) pgx.Row
	queryFn       func(sql string) (pgx.Rows, error)
}

func (t *fakeOverviewTx) Begin(context.Context) (pgx.Tx, error) { return nil, nil }
func (t *fakeOverviewTx) Commit(context.Context) error          { return nil }
func (t *fakeOverviewTx) Rollback(context.Context) error        { return nil }
func (t *fakeOverviewTx) CopyFrom(context.Context, pgx.Identifier, []string, pgx.CopyFromSource) (int64, error) {
	return 0, nil
}
func (t *fakeOverviewTx) SendBatch(context.Context, *pgx.Batch) pgx.BatchResults { return nil }
func (t *fakeOverviewTx) LargeObjects() pgx.LargeObjects                         { return pgx.LargeObjects{} }
func (t *fakeOverviewTx) Prepare(context.Context, string, string) (*pgconn.StatementDescription, error) {
	return nil, nil
}
func (t *fakeOverviewTx) Exec(context.Context, string, ...any) (pgconn.CommandTag, error) {
	return pgconn.CommandTag{}, nil
}
func (t *fakeOverviewTx) Conn() *pgx.Conn { return nil }

func (t *fakeOverviewTx) Query(_ context.Context, sql string, _ ...any) (pgx.Rows, error) {
	t.queriesCalled = append(t.queriesCalled, sql)
	if t.queryFn == nil {
		return &fakeRows{}, nil
	}
	return t.queryFn(sql)
}

func (t *fakeOverviewTx) QueryRow(_ context.Context, sql string, _ ...any) pgx.Row {
	t.queriesCalled = append(t.queriesCalled, sql)
	if t.queryRowFn == nil {
		return fakeRow{err: pgx.ErrNoRows}
	}
	return t.queryRowFn(sql)
}

func TestPGRepositoryNilGuards(t *testing.T) {
	var nilRepo *PGRepository
	if _, err := nilRepo.GetOverview(context.Background(), "user-1"); !errors.Is(err, db.ErrPoolUnavailable) {
		t.Fatalf("nil repo error = %v, want ErrPoolUnavailable", err)
	}

	noRunnerRepo := NewPGRepository(nil, "AcadIQ University")
	if _, err := noRunnerRepo.GetOverview(context.Background(), "user-1"); !errors.Is(err, db.ErrPoolUnavailable) {
		t.Fatalf("nil runner error = %v, want ErrPoolUnavailable", err)
	}
}

func TestPGRepositoryGetOverviewEmptyWorkspace(t *testing.T) {
	settingsUpdated := time.Date(2026, 4, 10, 12, 0, 0, 0, time.UTC)

	tx := &fakeOverviewTx{
		queryRowFn: func(sql string) pgx.Row {
			switch {
			case strings.Contains(sql, "GREATEST("):
				return fakeRow{values: []any{settingsUpdated}}
			case strings.Contains(sql, "FROM public.institution_settings"):
				return fakeRow{values: []any{
					"AcadIQ University",
					"Executive Brief",
					"AY 2025-26",
					"SSDF LIVE",
					true,
					settingsUpdated,
				}}
			case strings.Contains(sql, "FROM public.v_overview_kpis"):
				return fakeRow{values: []any{
					0.0,
					int64(0),
					int64(0),
					int64(0),
					int64(0),
					int64(0),
					int64(6),
				}}
			default:
				return fakeRow{err: fmt.Errorf("unexpected QueryRow SQL: %s", sql)}
			}
		},
		queryFn: func(sql string) (pgx.Rows, error) {
			switch {
			case strings.Contains(sql, "FROM public.v_framework_readiness"):
				return &fakeRows{records: [][]any{
					{
						"11111111-1111-1111-1111-111111111111",
						"NAAC",
						"NAAC Accreditation",
						"IQAC & Academic Affairs",
						12,
						int64(0),
						int64(0),
						int64(0),
						int64(0),
						12,
						0.0,
						"at_risk",
						(*time.Time)(nil),
					},
				}}, nil
			case strings.Contains(sql, "FROM public.v_data_confidence_mix"):
				return &fakeRows{records: [][]any{
					{"verified", "Verified Data", 0.0, "#10B981", int64(0)},
					{"submitted", "Submitted Pending Review", 0.0, "#154CB3", int64(0)},
					{"needs_review", "Needs Review", 0.0, "#F59E0B", int64(0)},
					{"draft", "Draft / Unsubmitted", 0.0, "#64748B", int64(0)},
				}}, nil
			case strings.Contains(sql, "FROM public.executive_observations"):
				return &fakeRows{records: nil}, nil
			default:
				return nil, fmt.Errorf("unexpected Query SQL: %s", sql)
			}
		},
	}

	runner := &fakeTxRunner{tx: tx}
	repo := NewPGRepository(runner, "Northbridge Institute")

	got, err := repo.GetOverview(context.Background(), "22222222-2222-2222-2222-222222222222")
	if err != nil {
		t.Fatalf("GetOverview failed: %v", err)
	}
	if runner.gotUser != "22222222-2222-2222-2222-222222222222" {
		t.Fatalf("WithUserTx userID = %q", runner.gotUser)
	}
	if got.InstitutionName != "Northbridge Institute" {
		t.Errorf("InstitutionName = %q, want Northbridge Institute", got.InstitutionName)
	}
	if got.LastUpdated != "2026-04-10T12:00:00Z" {
		t.Errorf("LastUpdated = %q, want 2026-04-10T12:00:00Z", got.LastUpdated)
	}
	if len(got.KPIs) != 4 {
		t.Fatalf("len(KPIs) = %d, want 4", len(got.KPIs))
	}
	if got.KPIs[0].Value != 0.0 || got.KPIs[1].Value != int64(0) || got.KPIs[2].Value != int64(0) || got.KPIs[3].Value != int64(0) {
		t.Errorf("unexpected zero-workspace KPI values: %+v", got.KPIs)
	}
	if got.KeyObservations == nil || len(got.KeyObservations) != 0 {
		t.Errorf("expected non-nil empty KeyObservations, got %#v", got.KeyObservations)
	}
	if len(got.FrameworkReadiness) != 1 {
		t.Fatalf("len(FrameworkReadiness) = %d, want 1", len(got.FrameworkReadiness))
	}
	fw := got.FrameworkReadiness[0]
	if fw.TargetElements == nil || *fw.TargetElements != 12 {
		t.Errorf("TargetElements = %v, want 12", fw.TargetElements)
	}
	if fw.VerifiedCount == nil || *fw.VerifiedCount != 0 {
		t.Errorf("VerifiedCount = %v, want 0", fw.VerifiedCount)
	}
	if fw.PendingCount == nil || *fw.PendingCount != 0 {
		t.Errorf("PendingCount = %v, want 0", fw.PendingCount)
	}
	if fw.LastSyncedAt != "" {
		t.Errorf("LastSyncedAt = %q, want empty when DB NULL", fw.LastSyncedAt)
	}

	// Ensure zero provenance counts survive JSON serialization on DTO.
	raw, err := json.Marshal(got.ToDTO())
	if err != nil {
		t.Fatalf("json.Marshal failed: %v", err)
	}
	if !strings.Contains(string(raw), `"verified_count":0`) || !strings.Contains(string(raw), `"pending_count":0`) || !strings.Contains(string(raw), `"target_elements":12`) {
		t.Errorf("expected zero provenance fields in JSON, got %s", string(raw))
	}
}

func TestPGRepositoryGetOverviewAutoDerivedEmpiricalKPIs(t *testing.T) {
	synced := time.Date(2026, 4, 12, 9, 30, 0, 0, time.UTC)
	obsCreated := time.Date(2026, 4, 11, 14, 15, 0, 0, time.UTC)
	latestUpdate := time.Date(2026, 4, 12, 10, 45, 0, 0, time.UTC)

	tx := &fakeOverviewTx{
		queryRowFn: func(sql string) pgx.Row {
			switch {
			case strings.Contains(sql, "GREATEST("):
				return fakeRow{values: []any{latestUpdate}}
			case strings.Contains(sql, "FROM public.institution_settings"):
				return fakeRow{values: []any{
					"Custom Research University",
					"Executive Brief",
					"AY 2025-26",
					"SSDF LIVE",
					true,
					time.Date(2026, 4, 1, 8, 0, 0, 0, time.UTC),
				}}
			case strings.Contains(sql, "FROM public.v_overview_kpis"):
				return fakeRow{values: []any{
					82.5,
					int64(10),
					int64(17),
					int64(6),
					int64(3),
					int64(1),
					int64(6),
				}}
			default:
				return fakeRow{err: fmt.Errorf("unexpected QueryRow SQL: %s", sql)}
			}
		},
		queryFn: func(sql string) (pgx.Rows, error) {
			switch {
			case strings.Contains(sql, "FROM public.v_framework_readiness"):
				return &fakeRows{records: [][]any{
					{
						"fw-naac-uuid",
						"NAAC",
						"NAAC Accreditation",
						"IQAC & Academic Affairs",
						12,
						int64(10),
						int64(1),
						int64(1),
						int64(12),
						2,
						83.3,
						"on_track",
						&synced,
					},
				}}, nil
			case strings.Contains(sql, "FROM public.v_data_confidence_mix"):
				return &fakeRows{records: [][]any{
					{"verified", "Verified Data", 58.8, "#10B981", int64(10)},
					{"submitted", "Submitted Pending Review", 23.5, "#154CB3", int64(4)},
					{"needs_review", "Needs Review", 11.8, "#F59E0B", int64(2)},
					{"draft", "Draft / Unsubmitted", 5.9, "#64748B", int64(1)},
				}}, nil
			case strings.Contains(sql, "FROM public.executive_observations"):
				return &fakeRows{records: [][]any{
					{
						"obs-1",
						"critical",
						"Criterion 3 grant proofs awaiting sign-off",
						"Sanction letters pending verification.",
						[]string{"NAAC", "AQAR"},
						"Office of Research",
						"open",
						obsCreated,
					},
				}}, nil
			default:
				return nil, fmt.Errorf("unexpected Query SQL: %s", sql)
			}
		},
	}

	repo := NewPGRepository(&fakeTxRunner{tx: tx}, "Ignored Default Name")
	got, err := repo.GetOverview(context.Background(), "22222222-2222-2222-2222-222222222222")
	if err != nil {
		t.Fatalf("GetOverview failed: %v", err)
	}

	if got.InstitutionName != "Custom Research University" {
		t.Errorf("InstitutionName = %q, want Custom Research University", got.InstitutionName)
	}
	if got.LastUpdated != "2026-04-12T10:45:00Z" {
		t.Errorf("LastUpdated = %q, want 2026-04-12T10:45:00Z", got.LastUpdated)
	}

	if len(got.KPIs) != 4 {
		t.Fatalf("len(KPIs) = %d, want 4", len(got.KPIs))
	}
	wantIDs := []string{"overall-readiness", "verified-records", "pending-review", "open-observations"}
	for i, wantID := range wantIDs {
		if got.KPIs[i].ID != wantID {
			t.Errorf("KPIs[%d].ID = %q, want %q", i, got.KPIs[i].ID, wantID)
		}
	}
	if got.KPIs[0].Value != 82.5 || got.KPIs[0].DeltaTone != "positive" {
		t.Errorf("overall-readiness = %+v", got.KPIs[0])
	}
	if got.KPIs[1].Value != int64(10) || got.KPIs[1].Unit != "/ 17" || got.KPIs[1].DeltaTone != "positive" {
		t.Errorf("verified-records = %+v", got.KPIs[1])
	}
	if got.KPIs[2].Value != int64(6) || got.KPIs[2].DeltaTone != "negative" {
		t.Errorf("pending-review = %+v", got.KPIs[2])
	}
	if got.KPIs[3].Value != int64(3) || got.KPIs[3].Delta != "1 critical" || got.KPIs[3].DeltaTone != "negative" {
		t.Errorf("open-observations = %+v", got.KPIs[3])
	}

	fw := got.FrameworkReadiness[0]
	if fw.SharedElementsCount != 12 || fw.OpenGapsCount != 2 || fw.ScorePct != 83.3 || fw.Status != "on_track" {
		t.Errorf("unexpected FrameworkReadiness: %+v", fw)
	}
	if *fw.VerifiedCount != 10 || *fw.PendingCount != 2 || *fw.TargetElements != 12 {
		t.Errorf("unexpected FrameworkReadiness provenance: verified=%d pending=%d target=%d", *fw.VerifiedCount, *fw.PendingCount, *fw.TargetElements)
	}
	if fw.LastSyncedAt != "2026-04-12T09:30:00Z" {
		t.Errorf("fw.LastSyncedAt = %q", fw.LastSyncedAt)
	}

	if len(got.DataConfidenceMix) != 4 || got.DataConfidenceMix[0].ID != "verified" || *got.DataConfidenceMix[0].ElementCount != 10 {
		t.Errorf("unexpected DataConfidenceMix: %+v", got.DataConfidenceMix)
	}
	if len(got.KeyObservations) != 1 || got.KeyObservations[0].Status != "open" || got.KeyObservations[0].CreatedAt != "2026-04-11T14:15:00Z" {
		t.Errorf("unexpected KeyObservations: %+v", got.KeyObservations)
	}
}

func TestPGRepositoryGetOverviewKPIOverrideAndFallback(t *testing.T) {
	t.Run("uses kpis_override when auto_derive_kpis is false and override is non-empty", func(t *testing.T) {
		overrideJSON, _ := json.Marshal([]KpiMetric{
			{ID: "custom-kpi", Label: "Custom Override", Value: 99, Accent: "primary"},
		})

		vOverviewCalled := false
		tx := &fakeOverviewTx{
			queryRowFn: func(sql string) pgx.Row {
				switch {
				case strings.Contains(sql, "GREATEST("):
					return fakeRow{values: []any{time.Date(2026, 4, 12, 8, 0, 0, 0, time.UTC)}}
				case strings.Contains(sql, "FROM public.institution_settings"):
					return fakeRow{values: []any{
						"AcadIQ University",
						"Executive Brief",
						"AY 2025-26",
						"SSDF LIVE",
						false,
						time.Date(2026, 4, 12, 8, 0, 0, 0, time.UTC),
					}}
				case strings.Contains(sql, "FROM public.control_state_extensions"):
					return fakeRow{values: []any{overrideJSON}}
				case strings.Contains(sql, "FROM public.v_overview_kpis"):
					vOverviewCalled = true
					return fakeRow{err: errors.New("should not query v_overview_kpis")}
				default:
					return fakeRow{err: pgx.ErrNoRows}
				}
			},
		}

		repo := NewPGRepository(&fakeTxRunner{tx: tx}, "")
		got, err := repo.GetOverview(context.Background(), "user-1")
		if err != nil {
			t.Fatalf("GetOverview failed: %v", err)
		}
		if vOverviewCalled {
			t.Fatal("expected v_overview_kpis not to be queried when override is present")
		}
		if len(got.KPIs) != 1 || got.KPIs[0].ID != "custom-kpi" {
			t.Fatalf("KPIs = %+v, want custom-kpi override", got.KPIs)
		}
	})

	t.Run("falls back to derived KPIs when auto_derive_kpis is false and override is empty", func(t *testing.T) {
		tx := &fakeOverviewTx{
			queryRowFn: func(sql string) pgx.Row {
				switch {
				case strings.Contains(sql, "GREATEST("):
					return fakeRow{values: []any{time.Date(2026, 4, 12, 8, 0, 0, 0, time.UTC)}}
				case strings.Contains(sql, "FROM public.institution_settings"):
					return fakeRow{values: []any{
						"AcadIQ University",
						"Executive Brief",
						"AY 2025-26",
						"SSDF LIVE",
						false,
						time.Date(2026, 4, 12, 8, 0, 0, 0, time.UTC),
					}}
				case strings.Contains(sql, "FROM public.control_state_extensions"):
					return fakeRow{values: []any{[]byte(`[]`)}}
				case strings.Contains(sql, "FROM public.v_overview_kpis"):
					return fakeRow{values: []any{75.0, int64(3), int64(5), int64(2), int64(1), int64(0), int64(6)}}
				default:
					return fakeRow{err: pgx.ErrNoRows}
				}
			},
		}

		repo := NewPGRepository(&fakeTxRunner{tx: tx}, "")
		got, err := repo.GetOverview(context.Background(), "user-1")
		if err != nil {
			t.Fatalf("GetOverview failed: %v", err)
		}
		if len(got.KPIs) != 4 || got.KPIs[0].ID != "overall-readiness" || got.KPIs[0].Value != 75.0 {
			t.Fatalf("expected fallback empirical KPIs, got %+v", got.KPIs)
		}
	})
}

func TestHandlerGetOverviewWithPGRepositoryErrorsAndSuccess(t *testing.T) {
	claims := auth.Claims{
		UserID: "22222222-2222-2222-2222-222222222222",
		Role:   "viewer",
	}

	cases := []struct {
		name       string
		runnerErr  error
		queryErr   error
		wantStatus int
	}{
		{
			name:       "pool unavailable returns 503",
			runnerErr:  db.ErrPoolUnavailable,
			wantStatus: http.StatusServiceUnavailable,
		},
		{
			name:       "rls forbidden returns 403",
			runnerErr:  &pgconn.PgError{Code: "42501"},
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "query error returns 500",
			queryErr:   errors.New("unexpected query failure"),
			wantStatus: http.StatusInternalServerError,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tx := &fakeOverviewTx{
				queryRowFn: func(sql string) pgx.Row {
					if tc.queryErr != nil {
						return fakeRow{err: tc.queryErr}
					}
					return fakeRow{err: pgx.ErrNoRows}
				},
			}
			repo := NewPGRepository(&fakeTxRunner{tx: tx, err: tc.runnerErr}, "AcadIQ University")
			h := NewHandler(repo)

			req := httptest.NewRequest(http.MethodGet, "/api/v1/institutional/overview", nil)
			req = req.WithContext(auth.WithClaims(req.Context(), claims))
			rec := httptest.NewRecorder()

			h.GetOverview(rec, req)

			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d; body=%s", rec.Code, tc.wantStatus, rec.Body.String())
			}
		})
	}

	t.Run("200 returns live PGRepository DTO with provenance fields", func(t *testing.T) {
		now := time.Date(2026, 4, 12, 11, 0, 0, 0, time.UTC)
		tx := &fakeOverviewTx{
			queryRowFn: func(sql string) pgx.Row {
				switch {
				case strings.Contains(sql, "GREATEST("):
					return fakeRow{values: []any{now}}
				case strings.Contains(sql, "FROM public.institution_settings"):
					return fakeRow{values: []any{"AcadIQ University", "Executive Brief", "AY 2025-26", "SSDF LIVE", true, now}}
				case strings.Contains(sql, "FROM public.v_overview_kpis"):
					return fakeRow{values: []any{90.0, int64(9), int64(10), int64(1), int64(1), int64(0), int64(1)}}
				default:
					return fakeRow{err: pgx.ErrNoRows}
				}
			},
			queryFn: func(sql string) (pgx.Rows, error) {
				switch {
				case strings.Contains(sql, "FROM public.v_framework_readiness"):
					return &fakeRows{records: [][]any{
						{"fw-1", "NAAC", "NAAC Accreditation", "IQAC", 10, int64(9), int64(1), int64(0), int64(10), 1, 90.0, "on_track", &now},
					}}, nil
				case strings.Contains(sql, "FROM public.v_data_confidence_mix"):
					return &fakeRows{records: [][]any{
						{"verified", "Verified Data", 90.0, "#10B981", int64(9)},
						{"submitted", "Submitted Pending Review", 10.0, "#154CB3", int64(1)},
						{"needs_review", "Needs Review", 0.0, "#F59E0B", int64(0)},
						{"draft", "Draft / Unsubmitted", 0.0, "#64748B", int64(0)},
					}}, nil
				case strings.Contains(sql, "FROM public.executive_observations"):
					return &fakeRows{records: [][]any{
						{"obs-1", "info", "All good", "Details", []string{"NAAC"}, "IQAC", "acknowledged", now},
					}}, nil
				default:
					return &fakeRows{}, nil
				}
			},
		}

		h := NewHandler(NewPGRepository(&fakeTxRunner{tx: tx}, ""))
		req := httptest.NewRequest(http.MethodGet, "/api/v1/institutional/overview", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()

		h.GetOverview(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		var dto GoOverviewResponseDTO
		if err := json.Unmarshal(rec.Body.Bytes(), &dto); err != nil {
			t.Fatalf("unmarshal failed: %v", err)
		}
		if len(dto.FrameworkReadiness) != 1 || dto.FrameworkReadiness[0].VerifiedCount == nil || *dto.FrameworkReadiness[0].VerifiedCount != 9 {
			t.Fatalf("unexpected FrameworkReadiness provenance: %+v", dto.FrameworkReadiness)
		}
		if len(dto.KeyObservations) != 1 || dto.KeyObservations[0].Status != "acknowledged" || dto.KeyObservations[0].CreatedAt != "2026-04-12T11:00:00Z" {
			t.Fatalf("unexpected KeyObservations provenance: %+v", dto.KeyObservations)
		}
	})
}
