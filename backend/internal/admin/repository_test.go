package admin

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/overview"
)

type recordedExec struct {
	sql  string
	args []any
}

type fakeRow struct {
	vals []any
	err  error
}

func (r fakeRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	return assignScanValues(r.vals, dest)
}

type fakeRows struct {
	pgx.Rows
	rows [][]any
	idx  int
	err  error
}

func (r *fakeRows) Close()                                       {}
func (r *fakeRows) Err() error                                   { return r.err }
func (r *fakeRows) CommandTag() pgconn.CommandTag                { return pgconn.CommandTag{} }
func (r *fakeRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (r *fakeRows) RawValues() [][]byte                          { return nil }
func (r *fakeRows) Conn() *pgx.Conn                              { return nil }

func (r *fakeRows) Next() bool {
	if r.idx >= len(r.rows) {
		return false
	}
	r.idx++
	return true
}

func (r *fakeRows) Scan(dest ...any) error {
	return assignScanValues(r.rows[r.idx-1], dest)
}

func (r *fakeRows) Values() ([]any, error) {
	return r.rows[r.idx-1], nil
}

func assignScanValues(src []any, dest []any) error {
	if len(src) != len(dest) {
		return errors.New("scan column count mismatch")
	}
	for i := range src {
		v := src[i]
		switch d := dest[i].(type) {
		case *string:
			*d = v.(string)
		case **string:
			if v == nil {
				*d = nil
			} else if ptr, ok := v.(*string); ok {
				*d = ptr
			} else {
				s := v.(string)
				*d = &s
			}
		case *bool:
			*d = v.(bool)
		case *int:
			*d = v.(int)
		case *int64:
			*d = v.(int64)
		case *float64:
			*d = v.(float64)
		case *time.Time:
			*d = v.(time.Time)
		case **time.Time:
			if v == nil {
				*d = nil
			} else if ptr, ok := v.(*time.Time); ok {
				*d = ptr
			} else {
				t := v.(time.Time)
				*d = &t
			}
		case *[]string:
			if v == nil {
				*d = nil
			} else {
				*d = v.([]string)
			}
		case *[]byte:
			if v == nil {
				*d = nil
			} else {
				*d = v.([]byte)
			}
		default:
			return errors.New("unsupported scan destination type")
		}
	}
	return nil
}

type fakeTx struct {
	pgx.Tx
	queryRowFn func(ctx context.Context, sql string, args ...any) pgx.Row
	queryFn    func(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	execFn     func(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	execs      []recordedExec
}

func (f *fakeTx) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	if f.queryRowFn != nil {
		return f.queryRowFn(ctx, sql, args...)
	}
	return fakeRow{err: pgx.ErrNoRows}
}

func (f *fakeTx) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	if f.queryFn != nil {
		return f.queryFn(ctx, sql, args...)
	}
	return &fakeRows{}, nil
}

func (f *fakeTx) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	f.execs = append(f.execs, recordedExec{sql: sql, args: args})
	if f.execFn != nil {
		return f.execFn(ctx, sql, args...)
	}
	return pgconn.NewCommandTag("UPDATE 1"), nil
}

type fakeRunner struct {
	tx      *fakeTx
	calls   int
	lastUID string
}

func (r *fakeRunner) WithUserTx(_ context.Context, userID string, fn func(pgx.Tx) error) error {
	r.calls++
	r.lastUID = userID
	if !db.IsValidUUID(userID) {
		return db.ErrInvalidContextID
	}
	return fn(r.tx)
}

func TestPGRepositoryGetControlStateHydration(t *testing.T) {
	userID := "22222222-2222-2222-2222-222222222222"
	now := time.Date(2026, 4, 10, 12, 0, 0, 0, time.UTC)
	fwSync := time.Date(2026, 4, 9, 10, 30, 0, 0, time.UTC)

	connectorsJSON, _ := json.Marshal([]DataConnectorControl{
		{ID: "conn-1", Name: "SIS", Channel: "Direct", SourceSystem: "ERP", Status: "connected", AutoSync: true, LastSyncedAt: "2026-04-08T09:00:00Z", RecordsSynced: 100},
	})
	ownersJSON, _ := json.Marshal([]DomainOwnerControl{
		{ID: "owner-1", Domain: "Student Records", Owner: "Registrar", Channel: "ERP", Verified: true},
	})

	tx := &fakeTx{
		queryRowFn: func(_ context.Context, sql string, _ ...any) pgx.Row {
			switch {
			case strings.Contains(sql, "FROM public.institution_settings"):
				return fakeRow{vals: []any{"AcadIQ University", "Executive Brief", "AY 2025-26", "SSDF LIVE", true, now}}
			case strings.Contains(sql, "FROM public.v_overview_kpis"):
				return fakeRow{vals: []any{76.5, int64(10), int64(16), int64(4), int64(3), int64(1), int64(6)}}
			case strings.Contains(sql, "FROM public.control_state_extensions"):
				return fakeRow{vals: []any{connectorsJSON, ownersJSON, []byte("[]"), []byte("[]")}}
			default:
				return fakeRow{err: pgx.ErrNoRows}
			}
		},
		queryFn: func(_ context.Context, sql string, _ ...any) (pgx.Rows, error) {
			switch {
			case strings.Contains(sql, "FROM public.v_framework_readiness"):
				return &fakeRows{rows: [][]any{
					{"fw-naac", "NAAC", "NAAC Accreditation", "IQAC", 3, 9, 25.0, "at_risk", &fwSync},
				}}, nil
			case strings.Contains(sql, "FROM public.v_data_confidence_mix"):
				return &fakeRows{rows: [][]any{
					{"verified", "Verified Data", 62.5, "#10B981", int64(10)},
					{"submitted", "Submitted Pending Review", 25.0, "#154CB3", int64(4)},
					{"needs_review", "Needs Review", 12.5, "#F59E0B", int64(2)},
					{"draft", "Draft / Unsubmitted", 0.0, "#64748B", int64(0)},
				}}, nil
			case strings.Contains(sql, "FROM public.executive_observations"):
				return &fakeRows{rows: [][]any{
					{"11111111-1111-1111-1111-111111111111", "info", "PhD roster synced", "Synced across HRMS", []string{"NAAC", "NIRF"}, "HR"},
					{"22222222-2222-2222-2222-222222222223", "critical", "Grant proof missing", "", []string{"NAAC"}, "Research"},
				}}, nil
			case strings.Contains(sql, "FROM public.platform_modules"):
				return &fakeRows{rows: [][]any{
					{1, "01", "institutional-overview", "Institutional Overview", "/dashboard", "live", "IQAC", "Live overview"},
				}}, nil
			case strings.Contains(sql, "FROM public.validation_gates"):
				return &fakeRows{rows: [][]any{
					{1, "Format", "Instant", "Schema gate", "Non-numeric", true, "blocking", 99.0},
				}}, nil
			case strings.Contains(sql, "FROM public.audit_log"):
				return &fakeRows{}, nil // Empty audit_log should still yield non-nil slice
			default:
				return &fakeRows{}, nil
			}
		},
	}

	runner := &fakeRunner{tx: tx}
	repo := NewPGRepository(runner, "Configured Test University")

	state, err := repo.GetControlState(context.Background(), userID)
	if err != nil {
		t.Fatalf("GetControlState failed: %v", err)
	}
	if runner.calls != 1 || runner.lastUID != userID {
		t.Fatalf("expected 1 WithUserTx call with %q, got calls=%d uid=%q", userID, runner.calls, runner.lastUID)
	}
	if state.Overview.InstitutionName != "Configured Test University" {
		t.Fatalf("InstitutionName = %q, want Configured Test University fallback", state.Overview.InstitutionName)
	}
	if len(state.Overview.KPIs) != 4 || state.Overview.KPIs[0].ID != "overall-readiness" || state.Overview.KPIs[0].Value != 76.5 {
		t.Fatalf("unexpected KPIs: %+v", state.Overview.KPIs)
	}
	if len(state.Overview.KeyObservations) != 2 || state.Overview.KeyObservations[0].Severity != "positive" {
		t.Fatalf("expected DB info severity mapped to positive, got %+v", state.Overview.KeyObservations)
	}
	if state.AuditLog == nil || len(state.AuditLog) != 0 {
		t.Fatalf("expected non-nil empty AuditLog slice, got %#v", state.AuditLog)
	}
	if err := state.Validate(); err != nil {
		t.Fatalf("hydrated GetControlState failed Validate(): %v", err)
	}
}

func TestPGRepositoryGetControlStateManualOverrides(t *testing.T) {
	userID := "22222222-2222-2222-2222-222222222222"
	now := time.Date(2026, 4, 10, 12, 0, 0, 0, time.UTC)

	overrideKPIsJSON, _ := json.Marshal([]overview.KpiMetric{
		{ID: "manual-kpi", Label: "Manual Score", Value: 91, Accent: "primary", DeltaTone: "positive"},
	})
	overrideFWJSON, _ := json.Marshal([]overview.FrameworkReadinessItem{
		{ID: "naac", Name: "NAAC Manual", ShortCode: "NAAC", ScorePct: 91, Status: "on_track", SharedElementsCount: 12, OpenGapsCount: 1, OwningUnit: "IQAC", LastSyncedAt: "2026-04-10T12:00:00Z"},
	})

	tx := &fakeTx{
		queryRowFn: func(_ context.Context, sql string, _ ...any) pgx.Row {
			switch {
			case strings.Contains(sql, "FROM public.institution_settings"):
				return fakeRow{vals: []any{"Custom College", "Executive Brief", "AY 2025-26", "SSDF LIVE", false, now}}
			case strings.Contains(sql, "FROM public.v_overview_kpis"):
				return fakeRow{vals: []any{10.0, int64(1), int64(2), int64(1), int64(0), int64(0), int64(1)}}
			case strings.Contains(sql, "FROM public.control_state_extensions"):
				return fakeRow{vals: []any{[]byte("[]"), []byte("[]"), overrideKPIsJSON, overrideFWJSON}}
			default:
				return fakeRow{err: pgx.ErrNoRows}
			}
		},
	}

	repo := NewPGRepository(&fakeRunner{tx: tx}, "Configured Test University")
	state, err := repo.GetControlState(context.Background(), userID)
	if err != nil {
		t.Fatalf("GetControlState failed: %v", err)
	}
	if state.AutoDeriveKpis {
		t.Fatalf("expected AutoDeriveKpis=false")
	}
	if state.Overview.InstitutionName != "Custom College" {
		t.Fatalf("InstitutionName = %q, want Custom College", state.Overview.InstitutionName)
	}
	if len(state.Overview.KPIs) != 1 || state.Overview.KPIs[0].ID != "manual-kpi" {
		t.Fatalf("expected manual override KPIs, got %+v", state.Overview.KPIs)
	}
	if len(state.Overview.FrameworkReadiness) != 1 || state.Overview.FrameworkReadiness[0].ScorePct != 91 {
		t.Fatalf("expected manual override frameworks, got %+v", state.Overview.FrameworkReadiness)
	}
}

func TestPGRepositoryUpsertControlStatePersistsAndHydratesAuditLog(t *testing.T) {
	userID := "22222222-2222-2222-2222-222222222222"
	existingObsUUID := "55555555-5555-5555-5555-555555555555"
	now := time.Date(2026, 4, 10, 14, 0, 0, 0, time.UTC)

	input := DefaultControlState()
	input.AutoDeriveKpis = false
	input.Overview.InstitutionName = "Updated University"
	input.Overview.KeyObservations = []overview.KeyObservationItem{
		{ID: existingObsUUID, Severity: "positive", Title: "Existing UUID obs", Description: "Kept"},
		{ID: "obs-temp-client-id", Severity: "warning", Title: "Client temp obs", Description: "Gets UUID"},
	}

	tx := &fakeTx{
		queryRowFn: func(_ context.Context, sql string, _ ...any) pgx.Row {
			switch {
			case strings.Contains(sql, "FROM public.institution_settings"):
				return fakeRow{vals: []any{"Updated University", input.Overview.BriefLabel, input.Overview.ReportingCycle, input.Overview.DataLayerStatus, false, now}}
			case strings.Contains(sql, "FROM public.v_overview_kpis"):
				return fakeRow{vals: []any{80.0, int64(5), int64(6), int64(1), int64(2), int64(0), int64(6)}}
			case strings.Contains(sql, "FROM public.control_state_extensions"):
				return fakeRow{vals: []any{[]byte("[]"), []byte("[]"), []byte("[]"), []byte("[]")}}
			default:
				return fakeRow{err: pgx.ErrNoRows}
			}
		},
		queryFn: func(_ context.Context, sql string, _ ...any) (pgx.Rows, error) {
			if strings.Contains(sql, "FROM public.audit_log") {
				return &fakeRows{rows: [][]any{
					{"101", now, "Admin User", "control_state.updated", "control_state:1"},
				}}, nil
			}
			return &fakeRows{}, nil
		},
	}

	runner := &fakeRunner{tx: tx}
	repo := NewPGRepository(runner, defaultInstitutionName)

	got, err := repo.UpsertControlState(context.Background(), userID, input)
	if err != nil {
		t.Fatalf("UpsertControlState failed: %v", err)
	}
	if runner.calls != 1 {
		t.Fatalf("expected single WithUserTx call, got %d", runner.calls)
	}

	var sawSettings, sawModule, sawGate, sawObsUpsert, sawObsPrune, sawExt, sawAudit bool
	var upsertedObsIDs []string
	for _, ex := range tx.execs {
		switch {
		case strings.Contains(ex.sql, "INSERT INTO public.institution_settings"):
			sawSettings = true
		case strings.Contains(ex.sql, "INSERT INTO public.platform_modules"):
			sawModule = true
		case strings.Contains(ex.sql, "INSERT INTO public.validation_gates"):
			sawGate = true
		case strings.Contains(ex.sql, "INSERT INTO public.executive_observations"):
			sawObsUpsert = true
			id := ex.args[0].(string)
			if !db.IsValidUUID(id) {
				t.Fatalf("expected valid UUID passed to executive_observations upsert, got %q", id)
			}
			upsertedObsIDs = append(upsertedObsIDs, id)
		case strings.Contains(ex.sql, "DELETE FROM public.executive_observations"):
			sawObsPrune = true
		case strings.Contains(ex.sql, "INSERT INTO public.control_state_extensions"):
			sawExt = true
		case strings.Contains(ex.sql, "INSERT INTO public.audit_log"):
			sawAudit = true
			if ex.args[1] != "control_state.updated" || ex.args[2] != "control_state" {
				t.Fatalf("unexpected audit_log args: %v", ex.args)
			}
		}
	}

	if !sawSettings || !sawModule || !sawGate || !sawObsUpsert || !sawObsPrune || !sawExt || !sawAudit {
		t.Fatalf("missing expected SQL operations: settings=%v module=%v gate=%v obsUpsert=%v obsPrune=%v ext=%v audit=%v",
			sawSettings, sawModule, sawGate, sawObsUpsert, sawObsPrune, sawExt, sawAudit)
	}
	if len(upsertedObsIDs) != 2 || upsertedObsIDs[0] != existingObsUUID || upsertedObsIDs[1] == "obs-temp-client-id" {
		t.Fatalf("unexpected observation UUID normalization: %v", upsertedObsIDs)
	}
	if len(got.AuditLog) != 1 || got.AuditLog[0].Action != "control_state.updated" {
		t.Fatalf("expected hydrated audit log entry, got %+v", got.AuditLog)
	}
}

func TestPGRepositoryObservationCRUD(t *testing.T) {
	userID := "22222222-2222-2222-2222-222222222222"
	obsID := "66666666-6666-6666-6666-666666666666"
	now := time.Date(2026, 4, 10, 15, 0, 0, 0, time.UTC)

	t.Run("CreateObservation inserts row and writes audit log", func(t *testing.T) {
		tx := &fakeTx{
			queryRowFn: func(_ context.Context, sql string, _ ...any) pgx.Row {
				if strings.Contains(sql, "INSERT INTO public.executive_observations") {
					return fakeRow{vals: []any{
						obsID, "critical", "Missing proofs", "Upload PDF", []string{"NAAC"}, "Research", "open", &userID, nil, nil, now, now,
					}}
				}
				return fakeRow{err: pgx.ErrNoRows}
			},
		}
		repo := NewPGRepository(&fakeRunner{tx: tx}, defaultInstitutionName)

		created, err := repo.CreateObservation(context.Background(), userID, CreateObservationInput{
			Severity:      "critical",
			Title:         "Missing proofs",
			Description:   "Upload PDF",
			FrameworkTags: []string{"NAAC"},
			OwningUnit:    "Research",
			Status:        "open",
		})
		if err != nil {
			t.Fatalf("CreateObservation failed: %v", err)
		}
		if created.ID != obsID || created.Severity != "critical" || created.Status != "open" {
			t.Fatalf("unexpected created record: %+v", created)
		}
		if len(tx.execs) != 1 || !strings.Contains(tx.execs[0].sql, "INSERT INTO public.audit_log") || tx.execs[0].args[1] != "observation.created" {
			t.Fatalf("expected observation.created audit_log insert, got %+v", tx.execs)
		}
	})

	t.Run("UpdateObservation sets resolved_by when resolved and maps ErrNoRows to ErrObservationNotFound", func(t *testing.T) {
		statusResolved := "resolved"
		tx := &fakeTx{
			queryRowFn: func(_ context.Context, sql string, args ...any) pgx.Row {
				if !strings.Contains(sql, "resolved_by =") || !strings.Contains(sql, "resolved_at = now()") {
					t.Fatalf("expected resolved_by and resolved_at in SQL: %s", sql)
				}
				return fakeRow{vals: []any{
					obsID, "warning", "Updated title", "Desc", []string{}, "IQAC", "resolved", &userID, &userID, &now, now, now,
				}}
			},
		}
		repo := NewPGRepository(&fakeRunner{tx: tx}, defaultInstitutionName)

		updated, err := repo.UpdateObservation(context.Background(), userID, obsID, UpdateObservationPatch{
			Status: &statusResolved,
		})
		if err != nil {
			t.Fatalf("UpdateObservation failed: %v", err)
		}
		if updated.Status != "resolved" || updated.ResolvedBy == nil || *updated.ResolvedBy != userID {
			t.Fatalf("unexpected updated observation: %+v", updated)
		}
		if len(tx.execs) != 1 || tx.execs[0].args[1] != "observation.updated" {
			t.Fatalf("expected observation.updated audit_log insert, got %+v", tx.execs)
		}

		notFoundRepo := NewPGRepository(&fakeRunner{tx: &fakeTx{}}, defaultInstitutionName)
		if _, err := notFoundRepo.UpdateObservation(context.Background(), userID, obsID, UpdateObservationPatch{Status: &statusResolved}); !errors.Is(err, ErrObservationNotFound) {
			t.Fatalf("expected ErrObservationNotFound, got %v", err)
		}
		if _, err := notFoundRepo.UpdateObservation(context.Background(), userID, "bad-id", UpdateObservationPatch{Status: &statusResolved}); !errors.Is(err, ErrInvalidObservationID) {
			t.Fatalf("expected ErrInvalidObservationID, got %v", err)
		}
	})

	t.Run("DeleteObservation deletes row, audits, and maps 0 rows to ErrObservationNotFound", func(t *testing.T) {
		tx := &fakeTx{
			execFn: func(_ context.Context, sql string, _ ...any) (pgconn.CommandTag, error) {
				if strings.Contains(sql, "DELETE FROM public.executive_observations") {
					return pgconn.NewCommandTag("DELETE 1"), nil
				}
				return pgconn.NewCommandTag("INSERT 0 1"), nil
			},
		}
		repo := NewPGRepository(&fakeRunner{tx: tx}, defaultInstitutionName)
		if err := repo.DeleteObservation(context.Background(), userID, obsID); err != nil {
			t.Fatalf("DeleteObservation failed: %v", err)
		}
		if len(tx.execs) != 2 || tx.execs[1].args[1] != "observation.deleted" {
			t.Fatalf("expected delete + observation.deleted audit, got %+v", tx.execs)
		}

		zeroTx := &fakeTx{
			execFn: func(_ context.Context, _ string, _ ...any) (pgconn.CommandTag, error) {
				return pgconn.NewCommandTag("DELETE 0"), nil
			},
		}
		zeroRepo := NewPGRepository(&fakeRunner{tx: zeroTx}, defaultInstitutionName)
		if err := zeroRepo.DeleteObservation(context.Background(), userID, obsID); !errors.Is(err, ErrObservationNotFound) {
			t.Fatalf("expected ErrObservationNotFound, got %v", err)
		}
	})
}
