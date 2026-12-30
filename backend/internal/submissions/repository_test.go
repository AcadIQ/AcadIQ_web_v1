package submissions

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/ownership"
)

type recordedQuery struct {
	sql  string
	args []any
}

type fakeRow struct {
	values []any
	err    error
}

func (r *fakeRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	return assignScanValues(r.values, dest)
}

type fakeRows struct {
	rows   [][]any
	idx    int
	err    error
	closed bool
}

func (r *fakeRows) Close()                                       { r.closed = true }
func (r *fakeRows) Err() error                                   { return r.err }
func (r *fakeRows) CommandTag() pgconn.CommandTag                { return pgconn.CommandTag{} }
func (r *fakeRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (r *fakeRows) Values() ([]any, error)                       { return nil, nil }
func (r *fakeRows) RawValues() [][]byte                          { return nil }
func (r *fakeRows) Conn() *pgx.Conn                              { return nil }
func (r *fakeRows) TypeMap() *pgtype.Map                         { return nil }

func (r *fakeRows) Next() bool {
	if r.closed || r.idx >= len(r.rows) {
		return false
	}
	r.idx++
	return true
}

func (r *fakeRows) Scan(dest ...any) error {
	if r.idx == 0 || r.idx > len(r.rows) {
		return errors.New("scan called out of bounds")
	}
	return assignScanValues(r.rows[r.idx-1], dest)
}

func assignScanValues(values []any, dest []any) error {
	if len(values) != len(dest) {
		return fmt.Errorf("scan column count mismatch: got %d values for %d dests", len(values), len(dest))
	}
	for i, d := range dest {
		v := values[i]
		switch target := d.(type) {
		case *int:
			val, ok := v.(int)
			if !ok {
				return fmt.Errorf("col %d: expected int, got %T", i, v)
			}
			*target = val
		case *bool:
			val, ok := v.(bool)
			if !ok {
				return fmt.Errorf("col %d: expected bool, got %T", i, v)
			}
			*target = val
		case *string:
			val, ok := v.(string)
			if !ok {
				return fmt.Errorf("col %d: expected string, got %T", i, v)
			}
			*target = val
		case **string:
			if v == nil {
				*target = nil
				continue
			}
			switch s := v.(type) {
			case string:
				cp := s
				*target = &cp
			case *string:
				if s == nil {
					*target = nil
				} else {
					cp := *s
					*target = &cp
				}
			default:
				return fmt.Errorf("col %d: expected *string/string/nil, got %T", i, v)
			}
		case *time.Time:
			val, ok := v.(time.Time)
			if !ok {
				return fmt.Errorf("col %d: expected time.Time, got %T", i, v)
			}
			*target = val
		case **time.Time:
			if v == nil {
				*target = nil
				continue
			}
			switch t := v.(type) {
			case time.Time:
				cp := t
				*target = &cp
			case *time.Time:
				if t == nil {
					*target = nil
				} else {
					cp := *t
					*target = &cp
				}
			default:
				return fmt.Errorf("col %d: expected *time.Time/time.Time/nil, got %T", i, v)
			}
		default:
			return fmt.Errorf("col %d: unsupported dest type %T", i, d)
		}
	}
	return nil
}

type fakeTx struct {
	queries   []recordedQuery
	execCalls []recordedQuery

	queryRowFn func(sql string, args ...any) pgx.Row
	queryFn    func(sql string, args ...any) (pgx.Rows, error)
	execFn     func(sql string, args ...any) (pgconn.CommandTag, error)
}

func (f *fakeTx) Begin(context.Context) (pgx.Tx, error) { return f, nil }
func (f *fakeTx) Commit(context.Context) error          { return nil }
func (f *fakeTx) Rollback(context.Context) error        { return nil }
func (f *fakeTx) CopyFrom(context.Context, pgx.Identifier, []string, pgx.CopyFromSource) (int64, error) {
	return 0, nil
}
func (f *fakeTx) SendBatch(context.Context, *pgx.Batch) pgx.BatchResults { return nil }
func (f *fakeTx) LargeObjects() pgx.LargeObjects                         { return pgx.LargeObjects{} }
func (f *fakeTx) Prepare(context.Context, string, string) (*pgconn.StatementDescription, error) {
	return nil, nil
}
func (f *fakeTx) Conn() *pgx.Conn { return nil }

func (f *fakeTx) Exec(_ context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	f.execCalls = append(f.execCalls, recordedQuery{sql: sql, args: args})
	if f.execFn != nil {
		return f.execFn(sql, args...)
	}
	return pgconn.NewCommandTag("INSERT 0 1"), nil
}

func (f *fakeTx) Query(_ context.Context, sql string, args ...any) (pgx.Rows, error) {
	f.queries = append(f.queries, recordedQuery{sql: sql, args: args})
	if f.queryFn != nil {
		return f.queryFn(sql, args...)
	}
	return &fakeRows{}, nil
}

func (f *fakeTx) QueryRow(_ context.Context, sql string, args ...any) pgx.Row {
	f.queries = append(f.queries, recordedQuery{sql: sql, args: args})
	if f.queryRowFn != nil {
		return f.queryRowFn(sql, args...)
	}
	return &fakeRow{err: pgx.ErrNoRows}
}

type fakeTxRunner struct {
	tx        *fakeTx
	gotUserID string
	txErr     error
}

func (r *fakeTxRunner) WithUserTx(_ context.Context, userID string, fn func(pgx.Tx) error) error {
	r.gotUserID = userID
	if r.txErr != nil {
		return r.txErr
	}
	return fn(r.tx)
}

func submissionToRowValues(rec SubmissionRecord) []any {
	return []any{
		rec.ID,
		rec.SubmittedBy,
		rec.SubmittedByName,
		rec.SubmittedByUsername,
		rec.VerifiedBy,
		rec.VerifiedByName,
		rec.FrameworkCode,
		rec.ElementCode,
		rec.MetricLabel,
		rec.MetricValue,
		rec.Unit,
		rec.ReportingPeriod,
		rec.EvidenceNote,
		rec.ReviewNote,
		rec.Status,
		rec.VerifiedAt,
		rec.CreatedAt,
		rec.UpdatedAt,
	}
}

func TestPGRepository_NilRunner(t *testing.T) {
	repo := NewPGRepository(nil)
	ctx := context.Background()

	if _, err := repo.List(ctx, testOwnerID, ListFilter{}); !errors.Is(err, db.ErrPoolUnavailable) {
		t.Fatalf("List err=%v, want ErrPoolUnavailable", err)
	}
	if _, err := repo.Create(ctx, testOwnerID, ValidatedSubmission{}); !errors.Is(err, db.ErrPoolUnavailable) {
		t.Fatalf("Create err=%v, want ErrPoolUnavailable", err)
	}
	if _, err := repo.UpdateStatus(ctx, testOwnerID, UpdateStatusInput{ID: testSubID, Status: "verified"}); !errors.Is(err, db.ErrPoolUnavailable) {
		t.Fatalf("UpdateStatus err=%v, want ErrPoolUnavailable", err)
	}
}

func TestPGRepository_List(t *testing.T) {
	t.Run("parameterized filtering, total count, and keyset next_cursor", func(t *testing.T) {
		t1 := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
		t2 := time.Date(2026, 12, 14, 9, 0, 0, 0, time.UTC)
		uname := "priya.nair"
		verifierID := testReviewerID
		verifierName := "Dr. Reviewer"

		rec1 := SubmissionRecord{
			ID:                  "11111111-1111-1111-1111-111111111111",
			SubmittedBy:         testOwnerID,
			SubmittedByName:     "Dr. Priya Nair",
			SubmittedByUsername: &uname,
			VerifiedBy:          &verifierID,
			VerifiedByName:      &verifierName,
			FrameworkCode:       "NAAC",
			ElementCode:         "2.4.1",
			MetricLabel:         "PhD Faculty %",
			MetricValue:         "78.4",
			Unit:                "%",
			ReportingPeriod:     "2025-26",
			EvidenceNote:        "HRMS 100% verified",
			ReviewNote:          "Approved",
			Status:              "verified",
			VerifiedAt:          &t1,
			CreatedAt:           t1,
			UpdatedAt:           &t1,
		}
		rec2 := SubmissionRecord{
			ID:              "22222222-2222-2222-2222-222222222222",
			SubmittedBy:     testOwnerID,
			SubmittedByName: "Dr. Priya Nair",
			FrameworkCode:   "NAAC",
			ElementCode:     "2.4.2",
			MetricLabel:     "PhD Guides",
			MetricValue:     "42",
			ReportingPeriod: "2025-26",
			Status:          "verified",
			CreatedAt:       t2,
			UpdatedAt:       &t2,
		}

		tx := &fakeTx{
			queryRowFn: func(sql string, args ...any) pgx.Row {
				return &fakeRow{values: []any{3}}
			},
			queryFn: func(sql string, args ...any) (pgx.Rows, error) {
				// Return limit+1 rows (2 rows when limit=1) to trigger next_cursor generation.
				return &fakeRows{
					rows: [][]any{
						submissionToRowValues(rec1),
						submissionToRowValues(rec2),
					},
				}, nil
			},
		}
		runner := &fakeTxRunner{tx: tx}
		repo := NewPGRepository(runner)

		cursor := encodeCursor(t1.Add(time.Minute), "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
		res, err := repo.List(context.Background(), testOwnerID, ListFilter{
			Framework: "NAAC",
			Status:    "verified",
			Query:     "100%_'; DROP TABLE submissions;--",
			Limit:     1,
			Cursor:    cursor,
		})
		if err != nil {
			t.Fatalf("List failed: %v", err)
		}

		if runner.gotUserID != testOwnerID {
			t.Fatalf("WithUserTx userID=%q, want %q", runner.gotUserID, testOwnerID)
		}
		if res.Total != 3 || len(res.Items) != 1 || res.Items[0].ID != rec1.ID {
			t.Fatalf("unexpected ListResult: %+v", res)
		}
		if res.NextCursor == "" {
			t.Fatalf("expected non-empty NextCursor")
		}
		gotTS, gotID, err := decodeCursor(res.NextCursor)
		if err != nil || !gotTS.Equal(rec1.CreatedAt) || gotID != rec1.ID {
			t.Fatalf("unexpected NextCursor decode: ts=%v id=%s err=%v", gotTS, gotID, err)
		}

		if len(tx.queries) != 2 {
			t.Fatalf("expected 2 queries (COUNT + SELECT), got %d", len(tx.queries))
		}
		countQ := tx.queries[0]
		listQ := tx.queries[1]
		if strings.Contains(countQ.sql, "DROP TABLE") || strings.Contains(listQ.sql, "DROP TABLE") {
			t.Fatalf("user query must never be interpolated into SQL")
		}
		if !strings.Contains(listQ.sql, "LEFT JOIN public.users sub_u") || !strings.Contains(listQ.sql, "LEFT JOIN public.users ver_u") {
			t.Fatalf("expected submitter and verifier user joins in SQL: %s", listQ.sql)
		}
		if !strings.Contains(listQ.sql, "(s.created_at, s.id) <") {
			t.Fatalf("expected keyset cursor predicate in SQL: %s", listQ.sql)
		}
		if len(countQ.args) != 3 || countQ.args[0] != "NAAC" || countQ.args[1] != "verified" || countQ.args[2] != `%100\%\_'; DROP TABLE submissions;--%` {
			t.Fatalf("unexpected count args: %#v", countQ.args)
		}
		if len(listQ.args) != 6 || listQ.args[5] != 2 {
			t.Fatalf("unexpected list args (want limit+1=2 at end): %#v", listQ.args)
		}
	})

	t.Run("empty result returns non-nil slice and invalid cursor returns ErrInvalidCursor", func(t *testing.T) {
		tx := &fakeTx{
			queryRowFn: func(string, ...any) pgx.Row { return &fakeRow{values: []any{0}} },
			queryFn:    func(string, ...any) (pgx.Rows, error) { return &fakeRows{}, nil },
		}
		repo := NewPGRepository(&fakeTxRunner{tx: tx})
		res, err := repo.List(context.Background(), testOwnerID, ListFilter{})
		if err != nil {
			t.Fatalf("List empty failed: %v", err)
		}
		if res.Items == nil || len(res.Items) != 0 || res.Total != 0 || res.NextCursor != "" {
			t.Fatalf("unexpected empty ListResult: %+v", res)
		}

		if _, err := repo.List(context.Background(), testOwnerID, ListFilter{Cursor: "invalid-cursor"}); !errors.Is(err, ErrInvalidCursor) {
			t.Fatalf("expected ErrInvalidCursor, got %v", err)
		}
	})
}

func TestPGRepository_ChangesRunOneFunctionAndReturnTheEntry(t *testing.T) {
	seen := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	record := SubmissionRecord{ID: testSubID, SubmittedBy: testOwnerID, SubmittedByName: "Dr. Owner", FrameworkCode: "NAAC", Status: "draft", CreatedAt: seen}
	refusal := &pgconn.PgError{Code: "P0403", Detail: "ownership_expired", Message: "Save refused."}
	calls := map[string]struct {
		function string
		args     []any
		run      func(*PGRepository) (SubmissionRecord, error)
	}{
		"create": {
			"app.submit_entry(", []any{"NAAC", "2.2.2", "Ratio", "ratio", "2025-26", "14.5", "HRMS", "submitted"},
			func(r *PGRepository) (SubmissionRecord, error) {
				return r.Create(context.Background(), testOwnerID, ValidatedSubmission{
					FrameworkCode: "NAAC", ElementCode: "2.2.2", MetricLabel: "Ratio", MetricValue: "14.5", Unit: "ratio",
					ReportingPeriod: "2025-26", EvidenceNote: "HRMS",
				})
			},
		},
		"update status": {
			"app.set_entry_status(", []any{testSubID, "verified", "ok", &seen},
			func(r *PGRepository) (SubmissionRecord, error) {
				return r.UpdateStatus(context.Background(), testOwnerID, UpdateStatusInput{ID: testSubID, Status: "verified", ReviewNote: "ok", SeenAt: &seen})
			},
		},
	}
	for name, call := range calls {
		for _, refused := range []error{nil, refusal} {
			t.Run(fmt.Sprintf("%s, refused %v", name, refused != nil), func(t *testing.T) {
				// The dictionary is installed and the app's own check, if any, refuses nothing.
				tx := &fakeTx{queryRowFn: func(sql string, _ ...any) pgx.Row {
					switch {
					case strings.Contains(sql, "to_regclass"):
						return &fakeRow{values: []any{true}}
					case strings.Contains(sql, "item_inactive"), strings.Contains(sql, "value_type"):
						return &fakeRow{err: pgx.ErrNoRows}
					case strings.Contains(sql, call.function):
						return &fakeRow{values: []any{testSubID}, err: refused}
					}
					return &fakeRow{values: submissionToRowValues(record)}
				}}
				runner := &fakeTxRunner{tx: tx}
				got, err := call.run(NewPGRepository(runner))
				at := slices.IndexFunc(tx.queries, func(q recordedQuery) bool { return strings.Contains(q.sql, call.function) })
				if at < 0 || !errors.Is(err, refused) || runner.gotUserID != testOwnerID || !slices.Equal(tx.queries[at].args, call.args) {
					t.Fatalf("err=%v user=%q queries=%+v", err, runner.gotUserID, tx.queries)
				}
				after := tx.queries[at+1:]
				if refused == nil && (got.ID != testSubID || got.SubmittedByName != "Dr. Owner" || len(after) != 1 || !slices.Equal(after[0].args, []any{testSubID})) {
					t.Fatalf("got %+v after %+v", got, tx.queries)
				}
				if refused != nil && len(after) != 0 {
					t.Fatal("a refused change must stop there")
				}
			})
		}
	}
}

func TestPGRepository_AppChecksRefuseBeforeTheDatabaseFunction(t *testing.T) {
	changes := map[string]struct {
		code string
		run  func(*PGRepository) error
	}{
		"create unknown item": {"unknown_item", func(r *PGRepository) error {
			_, err := r.Create(context.Background(), testOwnerID, ValidatedSubmission{FrameworkCode: "NAAC", ElementCode: "9.9.9"})
			return err
		}},
		"create inactive item": {"item_inactive", func(r *PGRepository) error {
			_, err := r.Create(context.Background(), testOwnerID, ValidatedSubmission{FrameworkCode: "NAAC", ElementCode: "2.2.2"})
			return err
		}},
		"reopen verified entry": {"verified_value_locked", func(r *PGRepository) error {
			_, err := r.UpdateStatus(context.Background(), testOwnerID, UpdateStatusInput{ID: testSubID, Status: "submitted"})
			return err
		}},
	}
	for name, change := range changes {
		t.Run(name, func(t *testing.T) {
			tx := &fakeTx{queryRowFn: func(sql string, _ ...any) pgx.Row {
				if strings.Contains(sql, "to_regclass") {
					return &fakeRow{values: []any{true}}
				}
				return &fakeRow{values: []any{change.code}}
			}}
			err := change.run(NewPGRepository(&fakeTxRunner{tx: tx}))
			apiErr, ok := ownership.AsError(err)
			if !ok || apiErr.Code != change.code || len(tx.queries) != 2 || len(tx.execCalls) != 0 {
				t.Fatalf("err=%v queries=%+v", err, tx.queries)
			}
		})
	}
}
