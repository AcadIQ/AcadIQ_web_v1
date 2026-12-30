package submissions

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/ownership"
)

var (
	// ErrSelfVerificationForbidden indicates a non-admin reviewer attempted to verify their own submission.
	ErrSelfVerificationForbidden = errors.New("cannot self-verify own submission")
	// ErrSubmissionNotFound indicates the requested submission ID does not exist.
	ErrSubmissionNotFound = errors.New("submission not found")
	// ErrInvalidCursor indicates a malformed pagination cursor.
	ErrInvalidCursor = errors.New("invalid pagination cursor")
)

// Repository persists and retrieves institutional metric submissions.
type Repository interface {
	List(ctx context.Context, userID string, filter ListFilter) (ListResult, error)
	Create(ctx context.Context, userID string, input ValidatedSubmission) (SubmissionRecord, error)
	UpdateStatus(ctx context.Context, userID string, input UpdateStatusInput) (SubmissionRecord, error)
}

// MemoryRepository implements Repository in memory for fallback/unit testing.
type MemoryRepository struct {
	mu      sync.RWMutex
	records []SubmissionRecord
}

// NewMemoryRepository creates a thread-safe in-memory submissions Repository.
func NewMemoryRepository() *MemoryRepository {
	return &MemoryRepository{}
}

// List returns filtered, keyset-paginated submissions ordered newest first.
func (r *MemoryRepository) List(_ context.Context, _ string, filter ListFilter) (ListResult, error) {
	if r == nil {
		return ListResult{Items: []SubmissionRecord{}}, nil
	}

	limit := normalizeLimit(filter.Limit)
	var (
		hasCursor  bool
		cursorTime time.Time
		cursorID   string
	)
	if strings.TrimSpace(filter.Cursor) != "" {
		var err error
		cursorTime, cursorID, err = decodeCursor(filter.Cursor)
		if err != nil {
			return ListResult{}, err
		}
		hasCursor = true
	}

	framework := strings.ToUpper(strings.TrimSpace(filter.Framework))
	status := strings.ToLower(strings.TrimSpace(filter.Status))
	queryLower := strings.ToLower(strings.TrimSpace(filter.Query))

	r.mu.RLock()
	defer r.mu.RUnlock()

	total := 0
	paged := make([]SubmissionRecord, 0, limit+1)

	for i := len(r.records) - 1; i >= 0; i-- {
		rec := r.records[i]
		if framework != "" && !strings.EqualFold(rec.FrameworkCode, framework) {
			continue
		}
		if status != "" && !strings.EqualFold(rec.Status, status) {
			continue
		}
		if queryLower != "" && !matchesSearchQuery(rec, queryLower) {
			continue
		}
		total++

		if hasCursor {
			if rec.CreatedAt.After(cursorTime) || (rec.CreatedAt.Equal(cursorTime) && rec.ID >= cursorID) {
				continue
			}
		}
		if len(paged) <= limit {
			paged = append(paged, rec)
		}
	}

	var nextCursor string
	if len(paged) > limit {
		paged = paged[:limit]
		last := paged[limit-1]
		nextCursor = encodeCursor(last.CreatedAt, last.ID)
	}

	return ListResult{
		Items:      paged,
		Total:      total,
		NextCursor: nextCursor,
	}, nil
}

// Create stores a new validated submission in memory and returns it.
func (r *MemoryRepository) Create(_ context.Context, userID string, input ValidatedSubmission) (SubmissionRecord, error) {
	status := strings.ToLower(strings.TrimSpace(input.Status))
	if status == "" {
		status = "submitted"
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	now := time.Now().UTC()
	if n := len(r.records); n > 0 && !now.After(r.records[n-1].CreatedAt) {
		now = r.records[n-1].CreatedAt.Add(time.Microsecond)
	}
	updatedAt := now

	rec := SubmissionRecord{
		ID:              newSubmissionUUID(),
		SubmittedBy:     userID,
		SubmittedByName: "Institutional User",
		FrameworkCode:   input.FrameworkCode,
		ElementCode:     input.ElementCode,
		MetricLabel:     input.MetricLabel,
		MetricValue:     input.MetricValue,
		Unit:            input.Unit,
		ReportingPeriod: input.ReportingPeriod,
		EvidenceNote:    input.EvidenceNote,
		Status:          status,
		CreatedAt:       now,
		UpdatedAt:       &updatedAt,
	}

	r.records = append(r.records, rec)
	return rec, nil
}

// UpdateStatus transitions a submission's workflow status in memory, enforcing the 4-eyes rule.
func (r *MemoryRepository) UpdateStatus(_ context.Context, userID string, input UpdateStatusInput) (SubmissionRecord, error) {
	if r == nil {
		return SubmissionRecord{}, ErrSubmissionNotFound
	}

	actorID := strings.TrimSpace(input.ActorID)
	if actorID == "" {
		actorID = userID
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	idx := -1
	for i := range r.records {
		if r.records[i].ID == input.ID {
			idx = i
			break
		}
	}
	if idx == -1 {
		return SubmissionRecord{}, ErrSubmissionNotFound
	}

	rec := r.records[idx]
	if input.Status == "verified" && rec.SubmittedBy == actorID && !strings.EqualFold(strings.TrimSpace(input.ActorRole), "admin") {
		return SubmissionRecord{}, ErrSelfVerificationForbidden
	}

	now := time.Now().UTC()
	rec.Status = input.Status
	rec.ReviewNote = input.ReviewNote
	rec.UpdatedAt = &now

	if input.Status == "submitted" {
		rec.VerifiedBy = nil
		rec.VerifiedByName = nil
		rec.VerifiedAt = nil
	} else {
		verifierID := actorID
		verifierName := "Institutional Reviewer"
		if strings.EqualFold(strings.TrimSpace(input.ActorRole), "admin") {
			verifierName = "Institutional Admin"
		}
		rec.VerifiedBy = &verifierID
		rec.VerifiedByName = &verifierName
		rec.VerifiedAt = &now
	}

	r.records[idx] = rec
	return rec, nil
}

// PGRepository implements Repository using ssdf_app RLS-scoped PostgreSQL transactions.
type PGRepository struct {
	runner db.TxRunner
}

// NewPGRepository creates a PostgreSQL-backed submissions Repository.
func NewPGRepository(runner db.TxRunner) *PGRepository {
	return &PGRepository{runner: runner}
}

type rowScanner interface {
	Scan(dest ...any) error
}

// readableEntries matches the entries of v_entries the caller may read.
const readableEntries = `(app.current_is_admin() OR EXISTS (
		SELECT 1 FROM app.v_assignments a
		WHERE a.item_id = s.item_id AND a.user_id = app.current_user_id()
		  AND a.revoked_at IS NULL AND (a.ends_on IS NULL OR a.ends_on >= app.today())))`

// selectEntries reads the columns expected by scanSubmissionRecord.
const selectEntries = `
	SELECT
		s.id::text,
		s.submitted_by::text,
		COALESCE(sub_u.full_name, ''),
		sub_u.username,
		s.verified_by::text,
		ver_u.full_name,
		s.framework,
		s.code,
		s.title,
		s.value,
		s.unit,
		s.period,
		s.evidence,
		s.review_note,
		s.status,
		s.verified_at,
		s.created_at,
		s.updated_at
	FROM app.v_entries s
	LEFT JOIN public.users sub_u ON sub_u.id = s.submitted_by
	LEFT JOIN public.users ver_u ON ver_u.id = s.verified_by
`

func scanSubmissionRecord(s rowScanner, rec *SubmissionRecord) error {
	return s.Scan(
		&rec.ID,
		&rec.SubmittedBy,
		&rec.SubmittedByName,
		&rec.SubmittedByUsername,
		&rec.VerifiedBy,
		&rec.VerifiedByName,
		&rec.FrameworkCode,
		&rec.ElementCode,
		&rec.MetricLabel,
		&rec.MetricValue,
		&rec.Unit,
		&rec.ReportingPeriod,
		&rec.EvidenceNote,
		&rec.ReviewNote,
		&rec.Status,
		&rec.VerifiedAt,
		&rec.CreatedAt,
		&rec.UpdatedAt,
	)
}

// List queries filtered, keyset-paginated submissions from PostgreSQL inside WithUserTx.
func (r *PGRepository) List(ctx context.Context, userID string, filter ListFilter) (ListResult, error) {
	if r == nil || r.runner == nil {
		return ListResult{}, db.ErrPoolUnavailable
	}

	limit := normalizeLimit(filter.Limit)
	var (
		hasCursor  bool
		cursorTime time.Time
		cursorID   string
	)
	if strings.TrimSpace(filter.Cursor) != "" {
		var err error
		cursorTime, cursorID, err = decodeCursor(filter.Cursor)
		if err != nil {
			return ListResult{}, err
		}
		hasCursor = true
	}

	// The database policy says the same: only admins read items that are not theirs.
	filterConds := []string{readableEntries}
	filterArgs := make([]any, 0, 3)

	if fw := strings.ToUpper(strings.TrimSpace(filter.Framework)); fw != "" {
		filterArgs = append(filterArgs, fw)
		filterConds = append(filterConds, fmt.Sprintf("s.framework = $%d", len(filterArgs)))
	}
	if st := strings.ToLower(strings.TrimSpace(filter.Status)); st != "" {
		filterArgs = append(filterArgs, st)
		filterConds = append(filterConds, fmt.Sprintf("s.status = $%d", len(filterArgs)))
	}
	if q := strings.TrimSpace(filter.Query); q != "" {
		pattern := "%" + escapeILIKEPattern(q) + "%"
		filterArgs = append(filterArgs, pattern)
		argPos := len(filterArgs)
		filterConds = append(filterConds, fmt.Sprintf(
			`(s.code ILIKE $%d ESCAPE '\' OR s.title ILIKE $%d ESCAPE '\' OR s.evidence ILIKE $%d ESCAPE '\')`,
			argPos, argPos, argPos,
		))
	}

	baseWhere := ""
	if len(filterConds) > 0 {
		baseWhere = "WHERE " + strings.Join(filterConds, " AND ")
	}

	pageConds := make([]string, len(filterConds), len(filterConds)+1)
	copy(pageConds, filterConds)
	pageArgs := make([]any, len(filterArgs), len(filterArgs)+3)
	copy(pageArgs, filterArgs)

	if hasCursor {
		pageArgs = append(pageArgs, cursorTime, cursorID)
		tsPos := len(pageArgs) - 1
		idPos := len(pageArgs)
		pageConds = append(pageConds, fmt.Sprintf("(s.created_at, s.id) < ($%d::timestamptz, $%d::uuid)", tsPos, idPos))
	}

	pageWhere := ""
	if len(pageConds) > 0 {
		pageWhere = "WHERE " + strings.Join(pageConds, " AND ")
	}

	pageArgs = append(pageArgs, limit+1)
	limitPos := len(pageArgs)

	countQuery := "SELECT COUNT(*)::int FROM app.v_entries s " + baseWhere
	listQuery := fmt.Sprintf(selectEntries+`
		%s
		ORDER BY s.created_at DESC, s.id DESC
		LIMIT $%d
	`, pageWhere, limitPos)

	var total int
	items := make([]SubmissionRecord, 0, limit)

	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, countQuery, filterArgs...).Scan(&total); err != nil {
			return err
		}

		rows, err := tx.Query(ctx, listQuery, pageArgs...)
		if err != nil {
			return err
		}
		defer rows.Close()

		for rows.Next() {
			var rec SubmissionRecord
			if err := scanSubmissionRecord(rows, &rec); err != nil {
				return err
			}
			items = append(items, rec)
		}
		return rows.Err()
	})
	if err != nil {
		return ListResult{}, err
	}

	var nextCursor string
	if len(items) > limit {
		items = items[:limit]
		last := items[limit-1]
		nextCursor = encodeCursor(last.CreatedAt, last.ID)
	}

	return ListResult{
		Items:      items,
		Total:      total,
		NextCursor: nextCursor,
	}, nil
}

// Create adds an entry to the item with this framework and code. Only an admin or the item's current
// owner or deputy may do that; an admin may also name an item that does not exist yet. The label and
// unit of an existing item are kept. ownership.AsError explains a refusal.
func (r *PGRepository) Create(ctx context.Context, userID string, input ValidatedSubmission) (SubmissionRecord, error) {
	status := strings.ToLower(strings.TrimSpace(input.Status))
	if status == "" {
		status = "submitted"
	}
	return r.changeEntry(
		ctx, userID,
		func(tx pgx.Tx) error {
			return ownership.CheckSubmit(ctx, tx, input.FrameworkCode, input.ElementCode,
				input.MetricValue, input.EvidenceNote, status)
		},
		`SELECT app.submit_entry($1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, $8::text)::text`,
		input.FrameworkCode, input.ElementCode, input.MetricLabel, input.Unit,
		input.ReportingPeriod, input.MetricValue, input.EvidenceNote, status,
	)
}

// UpdateStatus records an admin's decision on one entry. The database decides whether the actor is an
// admin; input.ActorID and input.ActorRole are ignored because a token may be out of date.
// ownership.AsError explains a refusal, an unknown id and a value that changed since input.SeenAt.
func (r *PGRepository) UpdateStatus(ctx context.Context, userID string, input UpdateStatusInput) (SubmissionRecord, error) {
	var check func(pgx.Tx) error
	if input.Status == "submitted" {
		check = func(tx pgx.Tx) error { return ownership.CheckReopen(ctx, tx, input.ID) }
	}
	return r.changeEntry(
		ctx, userID, check,
		`SELECT app.set_entry_status($1::uuid, $2::text, $3::text, $4::timestamptz)::text`,
		input.ID, input.Status, input.ReviewNote, input.SeenAt,
	)
}

// changeEntry runs a database function that returns an entry id, after check if there is one, and
// returns that entry.
func (r *PGRepository) changeEntry(ctx context.Context, userID string, check func(pgx.Tx) error,
	statement string, args ...any) (SubmissionRecord, error) {
	if r == nil || r.runner == nil {
		return SubmissionRecord{}, db.ErrPoolUnavailable
	}
	var rec SubmissionRecord
	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		if check != nil {
			if err := check(tx); err != nil {
				return err
			}
		}
		var id string
		if err := tx.QueryRow(ctx, statement, args...).Scan(&id); err != nil {
			return err
		}
		return scanSubmissionRecord(tx.QueryRow(ctx, selectEntries+` WHERE s.id = $1::uuid`, id), &rec)
	})
	if err != nil {
		return SubmissionRecord{}, err
	}
	return rec, nil
}

func normalizeLimit(limit int) int {
	if limit <= 0 {
		return DefaultListLimit
	}
	if limit > MaxListLimit {
		return MaxListLimit
	}
	return limit
}

func matchesSearchQuery(rec SubmissionRecord, queryLower string) bool {
	return strings.Contains(strings.ToLower(rec.ElementCode), queryLower) ||
		strings.Contains(strings.ToLower(rec.MetricLabel), queryLower) ||
		strings.Contains(strings.ToLower(rec.EvidenceNote), queryLower)
}

func escapeILIKEPattern(s string) string {
	replacer := strings.NewReplacer(
		`\`, `\\`,
		`%`, `\%`,
		`_`, `\_`,
	)
	return replacer.Replace(s)
}

func encodeCursor(createdAt time.Time, id string) string {
	raw := createdAt.UTC().Format(time.RFC3339Nano) + "|" + id
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

func decodeCursor(cursor string) (time.Time, string, error) {
	trimmed := strings.TrimSpace(cursor)
	if trimmed == "" {
		return time.Time{}, "", ErrInvalidCursor
	}

	raw := trimmed
	if !strings.Contains(trimmed, "|") {
		decoded, err := base64.RawURLEncoding.DecodeString(trimmed)
		if err != nil {
			decoded, err = base64.URLEncoding.DecodeString(trimmed)
			if err != nil {
				return time.Time{}, "", ErrInvalidCursor
			}
		}
		raw = string(decoded)
	}

	parts := strings.SplitN(raw, "|", 3)
	if len(parts) != 2 {
		return time.Time{}, "", ErrInvalidCursor
	}
	ts, err := time.Parse(time.RFC3339Nano, parts[0])
	if err != nil {
		return time.Time{}, "", ErrInvalidCursor
	}
	if !db.IsValidUUID(parts[1]) {
		return time.Time{}, "", ErrInvalidCursor
	}
	return ts, parts[1], nil
}

func newSubmissionUUID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
