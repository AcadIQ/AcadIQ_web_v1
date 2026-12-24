package submissions

import (
	"context"
	"encoding/json"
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

func TestPGRepository_Create(t *testing.T) {
	now := time.Date(2026, 12, 14, 11, 0, 0, 0, time.UTC)
	uname := "owner.user"
	expected := SubmissionRecord{
		ID:                  testSubID,
		SubmittedBy:         testOwnerID,
		SubmittedByName:     "Dr. Owner",
		SubmittedByUsername: &uname,
		FrameworkCode:       "NAAC",
		ElementCode:         "2.2.2",
		MetricLabel:         "Student Teacher Ratio",
		MetricValue:         "14.5",
		Unit:                "ratio",
		ReportingPeriod:     "2025-26",
		EvidenceNote:        "HRMS verified",
		Status:              "draft",
		CreatedAt:           now,
		UpdatedAt:           &now,
	}

	tx := &fakeTx{
		queryRowFn: func(sql string, args ...any) pgx.Row {
			if strings.Contains(sql, "current_user_role") {
				return &fakeRow{values: []any{"admin"}}
			}
			return &fakeRow{values: submissionToRowValues(expected)}
		},
	}
	runner := &fakeTxRunner{tx: tx}
	repo := NewPGRepository(runner)

	got, err := repo.Create(context.Background(), testOwnerID, ValidatedSubmission{
		FrameworkCode:   "NAAC",
		ElementCode:     "2.2.2",
		MetricLabel:     "Student Teacher Ratio",
		MetricValue:     "14.5",
		Unit:            "ratio",
		ReportingPeriod: "2025-26",
		EvidenceNote:    "HRMS verified",
		Status:          "draft",
	})
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}
	if got.ID != testSubID || got.SubmittedByName != "Dr. Owner" || got.Status != "draft" {
		t.Fatalf("unexpected created record: %+v", got)
	}
	if len(tx.queries) != 2 || !strings.Contains(tx.queries[1].sql, "INSERT INTO public.submissions") {
		t.Fatalf("expected role lookup then INSERT into public.submissions, got %+v", tx.queries)
	}
	if tx.queries[1].args[8] != "draft" {
		t.Fatalf("expected status 'draft' param, got %v", tx.queries[1].args[8])
	}
	if len(tx.execCalls) != 2 || !strings.Contains(tx.execCalls[0].sql, "INSERT INTO public.ownership_items") {
		t.Fatalf("expected the admin's element to be added to ownership_items, got %+v", tx.execCalls)
	}
	if want := []any{"NAAC", "2.2.2", "Student Teacher Ratio", "ratio"}; !slices.Equal(tx.execCalls[0].args, want) {
		t.Fatalf("ownership_items args=%v, want %v", tx.execCalls[0].args, want)
	}
	audit := tx.execCalls[1]
	if !strings.Contains(audit.sql, "INSERT INTO public.audit_log") || !strings.Contains(audit.sql, "submission.created") {
		t.Fatalf("expected audit_log submission.created insert, got %+v", audit)
	}
	if audit.args[0] != testSubID {
		t.Fatalf("audit target_id=%v, want %s", audit.args[0], testSubID)
	}
	var detail map[string]string
	if err := json.Unmarshal([]byte(audit.args[1].(string)), &detail); err != nil {
		t.Fatalf("unmarshal audit detail failed: %v", err)
	}
	if detail["framework_code"] != "NAAC" || detail["element_code"] != "2.2.2" || detail["status"] != "draft" {
		t.Fatalf("unexpected audit detail: %+v", detail)
	}
}

func TestPGRepository_CreateByOwner(t *testing.T) {
	refusal := &pgconn.PgError{Code: "P0403", Detail: "ownership_expired", Message: "Save refused."}
	for name, refused := range map[string]error{"may edit": nil, "may not edit": refusal} {
		t.Run(name, func(t *testing.T) {
			inserted := false
			tx := &fakeTx{
				queryRowFn: func(sql string, _ ...any) pgx.Row {
					if strings.Contains(sql, "current_user_role") {
						return &fakeRow{values: []any{"owner"}}
					}
					inserted = true
					return &fakeRow{values: submissionToRowValues(SubmissionRecord{ID: testSubID})}
				},
				execFn: func(sql string, _ ...any) (pgconn.CommandTag, error) {
					if strings.Contains(sql, "assert_can_edit_item") {
						return pgconn.CommandTag{}, refused
					}
					return pgconn.CommandTag{}, nil
				},
			}
			_, err := NewPGRepository(&fakeTxRunner{tx: tx}).Create(context.Background(), testOwnerID, ValidatedSubmission{
				FrameworkCode: "NAAC", ElementCode: "2.2.2",
			})
			if !errors.Is(err, refused) || inserted != (refused == nil) {
				t.Fatalf("err=%v inserted=%v, want err %v", err, inserted, refused)
			}
			if check := tx.execCalls[0]; !strings.Contains(check.sql, "assert_can_edit_item") || !slices.Equal(check.args, []any{"NAAC", "2.2.2"}) {
				t.Fatalf("the right must be checked first, got %+v", check)
			}
			for _, call := range tx.execCalls {
				if strings.Contains(call.sql, "ownership_items") {
					t.Fatal("an owner must not extend the catalogue")
				}
			}
		})
	}
}

func TestPGRepository_UpdateStatus(t *testing.T) {
	t.Run("missing row returns ErrSubmissionNotFound", func(t *testing.T) {
		tx := &fakeTx{
			queryRowFn: func(sql string, args ...any) pgx.Row {
				return &fakeRow{err: pgx.ErrNoRows}
			},
		}
		repo := NewPGRepository(&fakeTxRunner{tx: tx})
		_, err := repo.UpdateStatus(context.Background(), testReviewerID, UpdateStatusInput{
			ID:        testSubID,
			ActorID:   testReviewerID,
			ActorRole: "reviewer",
			Status:    "verified",
		})
		if !errors.Is(err, ErrSubmissionNotFound) {
			t.Fatalf("expected ErrSubmissionNotFound, got %v", err)
		}
		if len(tx.queries) != 1 || !strings.Contains(tx.queries[0].sql, "FOR UPDATE") {
			t.Fatalf("expected FOR UPDATE lock query, got %+v", tx.queries)
		}
	})

	t.Run("reviewer self-verification returns ErrSelfVerificationForbidden before update", func(t *testing.T) {
		tx := &fakeTx{
			queryRowFn: func(sql string, args ...any) pgx.Row {
				return &fakeRow{values: []any{"submitted", true, "reviewer", true}}
			},
		}
		repo := NewPGRepository(&fakeTxRunner{tx: tx})
		_, err := repo.UpdateStatus(context.Background(), testReviewerID, UpdateStatusInput{
			ID:        testSubID,
			ActorID:   testReviewerID,
			ActorRole: "reviewer",
			Status:    "verified",
		})
		if !errors.Is(err, ErrSelfVerificationForbidden) {
			t.Fatalf("expected ErrSelfVerificationForbidden, got %v", err)
		}
		if len(tx.queries) != 1 || len(tx.execCalls) != 0 {
			t.Fatalf("expected no update/audit after 4-eyes rejection; queries=%d execs=%d", len(tx.queries), len(tx.execCalls))
		}
	})

	t.Run("admin self-verification succeeds and writes audit_log", func(t *testing.T) {
		now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
		adminID := testAdminID
		adminName := "Apex Admin"
		updatedRec := SubmissionRecord{
			ID:              testSubID,
			SubmittedBy:     testAdminID,
			SubmittedByName: "Apex Admin",
			VerifiedBy:      &adminID,
			VerifiedByName:  &adminName,
			FrameworkCode:   "NAAC",
			ElementCode:     "2.2.2",
			MetricLabel:     "Student Teacher Ratio",
			MetricValue:     "14.5",
			ReportingPeriod: "2025-26",
			ReviewNote:      "Admin verified",
			Status:          "verified",
			VerifiedAt:      &now,
			CreatedAt:       now.Add(-time.Hour),
			UpdatedAt:       &now,
		}

		call := 0
		tx := &fakeTx{
			queryRowFn: func(sql string, args ...any) pgx.Row {
				call++
				if call == 1 {
					return &fakeRow{values: []any{"submitted", true, "admin", true}}
				}
				return &fakeRow{values: submissionToRowValues(updatedRec)}
			},
		}
		repo := NewPGRepository(&fakeTxRunner{tx: tx})
		got, err := repo.UpdateStatus(context.Background(), testAdminID, UpdateStatusInput{
			ID:         testSubID,
			ActorID:    testAdminID,
			ActorRole:  "admin",
			Status:     "verified",
			ReviewNote: "Admin verified",
		})
		if err != nil {
			t.Fatalf("admin UpdateStatus failed: %v", err)
		}
		if got.Status != "verified" || got.VerifiedBy == nil || *got.VerifiedBy != testAdminID {
			t.Fatalf("unexpected updated record: %+v", got)
		}
		if len(tx.queries) != 2 || !strings.Contains(tx.queries[0].sql, "FOR UPDATE") || !strings.Contains(tx.queries[1].sql, "UPDATE public.submissions") {
			t.Fatalf("expected FOR UPDATE then UPDATE query, got %+v", tx.queries)
		}
		if len(tx.execCalls) != 1 || !strings.Contains(tx.execCalls[0].sql, "submission.status_changed") {
			t.Fatalf("expected audit_log submission.status_changed insert, got %+v", tx.execCalls)
		}
		var detail map[string]string
		if err := json.Unmarshal([]byte(tx.execCalls[0].args[1].(string)), &detail); err != nil {
			t.Fatalf("unmarshal audit detail failed: %v", err)
		}
		if detail["old_status"] != "submitted" || detail["new_status"] != "verified" || detail["review_note"] != "Admin verified" {
			t.Fatalf("unexpected audit detail: %+v", detail)
		}
	})

	t.Run("an entry that changed after it was opened is not verified", func(t *testing.T) {
		tx := &fakeTx{queryRowFn: func(string, ...any) pgx.Row {
			return &fakeRow{values: []any{"submitted", false, "admin", false}}
		}}
		seen := time.Now()
		_, err := NewPGRepository(&fakeTxRunner{tx: tx}).UpdateStatus(context.Background(), testAdminID, UpdateStatusInput{
			ID: testSubID, ActorID: testAdminID, Status: "verified", SeenAt: &seen,
		})
		if !errors.Is(err, ErrValueChanged) || len(tx.queries) != 1 || len(tx.execCalls) != 0 {
			t.Fatalf("err=%v queries=%d execs=%d", err, len(tx.queries), len(tx.execCalls))
		}
	})

	t.Run("role comes from the database, not from the token", func(t *testing.T) {
		for role, want := range map[string]error{
			"reviewer": ErrSelfVerificationForbidden,
			"owner":    ErrActorNotPermitted,
			"":         ErrActorNotPermitted,
		} {
			tx := &fakeTx{queryRowFn: func(string, ...any) pgx.Row {
				return &fakeRow{values: []any{"submitted", true, role, true}}
			}}
			_, err := NewPGRepository(&fakeTxRunner{tx: tx}).UpdateStatus(context.Background(), testReviewerID, UpdateStatusInput{
				ID: testSubID, ActorID: testReviewerID, ActorRole: "admin", Status: "verified",
			})
			if !errors.Is(err, want) || len(tx.queries) != 1 {
				t.Fatalf("role=%q err=%v queries=%d, want %v before any update", role, err, len(tx.queries), want)
			}
		}
	})

	t.Run("SQLSTATE P0403 from trigger maps to ErrSelfVerificationForbidden", func(t *testing.T) {
		call := 0
		tx := &fakeTx{
			queryRowFn: func(sql string, args ...any) pgx.Row {
				call++
				if call == 1 {
					return &fakeRow{values: []any{"submitted", false, "reviewer", true}}
				}
				return &fakeRow{err: &pgconn.PgError{Code: "P0403", Message: "cannot self-verify own submission"}}
			},
		}
		repo := NewPGRepository(&fakeTxRunner{tx: tx})
		_, err := repo.UpdateStatus(context.Background(), testReviewerID, UpdateStatusInput{
			ID:        testSubID,
			ActorID:   testReviewerID,
			ActorRole: "reviewer",
			Status:    "verified",
		})
		if !errors.Is(err, ErrSelfVerificationForbidden) {
			t.Fatalf("expected ErrSelfVerificationForbidden on P0403, got %v", err)
		}
	})
}
