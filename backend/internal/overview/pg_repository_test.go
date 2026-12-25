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

	noRunnerRepo := NewPGRepository(nil, "AcadIQ University", "")
	if _, err := noRunnerRepo.GetOverview(context.Background(), "user-1"); !errors.Is(err, db.ErrPoolUnavailable) {
		t.Fatalf("nil runner error = %v, want ErrPoolUnavailable", err)
	}
}

func TestSummarizeEmptyWorkspace(t *testing.T) {
	now := time.Date(2026, 4, 10, 12, 0, 0, 0, time.UTC)

	got := summarize(nil, now)

	if got.LastUpdated != "2026-04-10T12:00:00Z" || got.KeyObservations == nil || len(got.KeyObservations) != 0 {
		t.Errorf("LastUpdated=%q KeyObservations=%#v", got.LastUpdated, got.KeyObservations)
	}
	if len(got.KPIs) != 3 || got.KPIs[0].Value != 0.0 || got.KPIs[0].DeltaTone != "neutral" || got.KPIs[1].Value != int64(0) || got.KPIs[2].Value != int64(0) {
		t.Errorf("KPIs=%+v", got.KPIs)
	}
	if len(got.FrameworkReadiness) != 6 || len(got.DataConfidenceMix) != 4 {
		t.Fatalf("%d frameworks, %d segments", len(got.FrameworkReadiness), len(got.DataConfidenceMix))
	}
	for _, segment := range got.DataConfidenceMix {
		if segment.Percentage != 0 {
			t.Errorf("segment=%+v", segment)
		}
	}
	naac := got.FrameworkReadiness[0]
	if naac.ShortCode != "NAAC" || naac.OpenGapsCount != 12 || naac.Status != "at_risk" || naac.LastSyncedAt != "" {
		t.Errorf("naac=%+v", naac)
	}
	raw, err := json.Marshal(got.ToDTO())
	if err != nil || !strings.Contains(string(raw), `"verified_count":0`) || !strings.Contains(string(raw), `"target_elements":12`) {
		t.Errorf("zero counts must stay in the JSON: %s (%v)", raw, err)
	}
}

func TestSummarizeCounts(t *testing.T) {
	at := func(hour int) time.Time { return time.Date(2026, 4, 12, hour, 0, 0, 0, time.UTC) }

	got := summarize([]entryCount{
		{"NAAC", "verified", 12, 10, at(9), at(9)}, // two of the twelve are newer versions of the same item
		{"NAAC", "submitted", 4, 4, at(8), at(11)},
		{"NAAC", "rejected", 1, 1, at(7), at(7)},
		{"NIRF", "verified", 11, 11, at(6), at(6)}, // more than the target of 10
		{"ESG", "needs_review", 3, 3, at(5), at(5)},
	}, at(23))

	naac, nirf, esg := got.FrameworkReadiness[0], got.FrameworkReadiness[1], got.FrameworkReadiness[2]
	if naac.ScorePct != 83.3 || naac.Status != "on_track" || naac.OpenGapsCount != 2 || naac.SharedElementsCount != 17 ||
		*naac.VerifiedCount != 12 || *naac.PendingCount != 4 || naac.LastSyncedAt != "2026-04-12T09:00:00Z" {
		t.Errorf("naac=%+v", naac)
	}
	if nirf.ScorePct != 100 || nirf.OpenGapsCount != 0 {
		t.Errorf("nirf=%+v", nirf)
	}
	if esg.ScorePct != 0 || *esg.PendingCount != 3 {
		t.Errorf("esg=%+v", esg)
	}
	// (83.3*25 + 100*20) / 100
	if got.KPIs[0].Value != 40.8 || got.KPIs[0].DeltaTone != "negative" {
		t.Errorf("readiness=%+v", got.KPIs[0])
	}
	if got.KPIs[1].Value != int64(23) || got.KPIs[1].Unit != "/ 31" || got.KPIs[2].Value != int64(7) || got.KPIs[2].DeltaTone != "negative" {
		t.Errorf("KPIs=%+v", got.KPIs)
	}
	// 23, 4, 3 and 0 of the 30 that are not rejected
	for i, want := range []float64{76.7, 13.3, 10, 0} {
		if got.DataConfidenceMix[i].Percentage != want {
			t.Errorf("segment %d=%+v, want %v%%", i, got.DataConfidenceMix[i], want)
		}
	}
	if got.LastUpdated != "2026-04-12T11:00:00Z" {
		t.Errorf("LastUpdated=%q", got.LastUpdated)
	}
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
				queryFn: func(string) (pgx.Rows, error) { return nil, tc.queryErr },
			}
			repo := NewPGRepository(&fakeTxRunner{tx: tx, err: tc.runnerErr}, "AcadIQ University", "AY 2025-26")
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
		tx := &fakeOverviewTx{queryFn: func(string) (pgx.Rows, error) {
			return &fakeRows{records: [][]any{{"NAAC", "verified", int64(9), int64(9), now, now}}}, nil
		}}

		h := NewHandler(NewPGRepository(&fakeTxRunner{tx: tx}, "", "AY 2026-27"))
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
		if dto.InstitutionName != DefaultInstitutionName || dto.ReportingCycle != "AY 2026-27" || dto.LastUpdated != "2026-04-12T11:00:00Z" {
			t.Fatalf("unexpected header: %+v", dto)
		}
		if len(dto.FrameworkReadiness) != 6 || *dto.FrameworkReadiness[0].VerifiedCount != 9 || dto.FrameworkReadiness[0].ScorePct != 75 {
			t.Fatalf("unexpected FrameworkReadiness: %+v", dto.FrameworkReadiness)
		}
	})
}
