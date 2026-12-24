package submissions

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

var (
	// ErrSelfVerificationForbidden indicates a non-admin reviewer attempted to verify their own submission.
	ErrSelfVerificationForbidden = errors.New("cannot self-verify own submission")
	// ErrSubmissionNotFound indicates the requested submission ID does not exist.
	ErrSubmissionNotFound = errors.New("submission not found")
	// ErrInvalidCursor indicates a malformed pagination cursor.
	ErrInvalidCursor = errors.New("invalid pagination cursor")
	// ErrActorNotPermitted indicates the actor's stored role does not allow the operation.
	ErrActorNotPermitted = errors.New("actor role does not permit this operation")
	// ErrValueChanged means the entry was edited after the reviewer opened it.
	ErrValueChanged = errors.New("submission changed after it was opened")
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

	filterConds := make([]string, 0, 3)
	filterArgs := make([]any, 0, 3)

	if fw := strings.ToUpper(strings.TrimSpace(filter.Framework)); fw != "" {
		filterArgs = append(filterArgs, fw)
		filterConds = append(filterConds, fmt.Sprintf("s.framework_code = $%d", len(filterArgs)))
	}
	if st := strings.ToLower(strings.TrimSpace(filter.Status)); st != "" {
		filterArgs = append(filterArgs, st)
		filterConds = append(filterConds, fmt.Sprintf("s.status = $%d::public.submission_status", len(filterArgs)))
	}
	if q := strings.TrimSpace(filter.Query); q != "" {
		pattern := "%" + escapeILIKEPattern(q) + "%"
		filterArgs = append(filterArgs, pattern)
		argPos := len(filterArgs)
		filterConds = append(filterConds, fmt.Sprintf(
			`(s.element_code ILIKE $%d ESCAPE '\' OR s.metric_label ILIKE $%d ESCAPE '\' OR s.evidence_note ILIKE $%d ESCAPE '\')`,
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

	countQuery := "SELECT COUNT(*)::int FROM public.submissions s " + baseWhere
	listQuery := fmt.Sprintf(`
		SELECT
			s.id::text,
			s.submitted_by::text,
			COALESCE(sub_u.full_name, ''),
			sub_u.username,
			s.verified_by::text,
			ver_u.full_name,
			s.framework_code,
			s.element_code,
			s.metric_label,
			s.metric_value,
			s.unit,
			s.reporting_period,
			s.evidence_note,
			s.review_note,
			s.status::text,
			s.verified_at,
			s.created_at,
			s.updated_at
		FROM public.submissions s
		LEFT JOIN public.users sub_u ON sub_u.id = s.submitted_by
		LEFT JOIN public.users ver_u ON ver_u.id = s.verified_by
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

// Create inserts a submission into public.submissions and logs submission.created in public.audit_log.
// An owner needs a current assignment on the element; an element new to the catalogue is added to
// public.ownership_items when an admin submits it. ownership.AsError explains a refusal.
func (r *PGRepository) Create(ctx context.Context, userID string, input ValidatedSubmission) (SubmissionRecord, error) {
	if r == nil || r.runner == nil {
		return SubmissionRecord{}, db.ErrPoolUnavailable
	}

	status := strings.ToLower(strings.TrimSpace(input.Status))
	if status == "" {
		status = "submitted"
	}

	const insertQuery = `
		WITH inserted AS (
			INSERT INTO public.submissions (
				submitted_by,
				framework_code,
				element_code,
				metric_label,
				metric_value,
				unit,
				reporting_period,
				evidence_note,
				status
			)
			VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::public.submission_status)
			RETURNING
				id, submitted_by, verified_by, framework_code, element_code,
				metric_label, metric_value, unit, reporting_period,
				evidence_note, review_note, status, verified_at, created_at, updated_at
		)
		SELECT
			s.id::text,
			s.submitted_by::text,
			COALESCE(sub_u.full_name, ''),
			sub_u.username,
			s.verified_by::text,
			NULL::text,
			s.framework_code,
			s.element_code,
			s.metric_label,
			s.metric_value,
			s.unit,
			s.reporting_period,
			s.evidence_note,
			s.review_note,
			s.status::text,
			s.verified_at,
			s.created_at,
			s.updated_at
		FROM inserted s
		LEFT JOIN public.users sub_u ON sub_u.id = s.submitted_by
	`

	const auditQuery = `
		INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
		VALUES ((SELECT app.current_user_id()), 'submission.created', 'submission', $1, $2::jsonb)
	`

	const addItemQuery = `
		INSERT INTO public.ownership_items (framework_code, element_code, title, unit)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (framework_code, element_code) DO NOTHING
	`

	var created SubmissionRecord
	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		var role *string
		if err := tx.QueryRow(ctx, `SELECT app.current_user_role()::text`).Scan(&role); err != nil {
			return err
		}
		if role != nil && *role == "admin" {
			if _, err := tx.Exec(ctx, addItemQuery, input.FrameworkCode, input.ElementCode, input.MetricLabel, input.Unit); err != nil {
				return err
			}
		} else if _, err := tx.Exec(ctx, `SELECT app.assert_can_edit_item($1::text, $2::text)`, input.FrameworkCode, input.ElementCode); err != nil {
			return err
		}

		if err := scanSubmissionRecord(
			tx.QueryRow(
				ctx,
				insertQuery,
				userID,
				input.FrameworkCode,
				input.ElementCode,
				input.MetricLabel,
				input.MetricValue,
				input.Unit,
				input.ReportingPeriod,
				input.EvidenceNote,
				status,
			),
			&created,
		); err != nil {
			return err
		}

		detailBytes, err := json.Marshal(map[string]any{
			"framework_code": created.FrameworkCode,
			"element_code":   created.ElementCode,
			"status":         created.Status,
		})
		if err != nil {
			return err
		}

		_, err = tx.Exec(ctx, auditQuery, created.ID, string(detailBytes))
		return err
	})
	if err != nil {
		return SubmissionRecord{}, err
	}
	return created, nil
}

// UpdateStatus locks the submission row FOR UPDATE, enforces the 4-eyes rule, updates workflow status,
// and records submission.status_changed in public.audit_log. The actor and role come from the
// database session; input.ActorID and input.ActorRole are ignored because a token may be out of date.
func (r *PGRepository) UpdateStatus(ctx context.Context, userID string, input UpdateStatusInput) (SubmissionRecord, error) {
	if r == nil || r.runner == nil {
		return SubmissionRecord{}, db.ErrPoolUnavailable
	}

	const lockQuery = `
		SELECT
			status::text,
			submitted_by = (SELECT app.current_user_id()),
			COALESCE((SELECT app.current_user_role())::text, ''),
			($2::timestamptz IS NULL OR updated_at = $2::timestamptz)
		FROM public.submissions
		WHERE id = $1::uuid
		FOR UPDATE
	`

	const updateQuery = `
		WITH updated AS (
			UPDATE public.submissions
			SET
				status      = $2::public.submission_status,
				review_note = $3,
				verified_by = CASE WHEN $2::text = 'submitted' THEN NULL::uuid ELSE (SELECT app.current_user_id()) END,
				verified_at = CASE WHEN $2::text = 'submitted' THEN NULL::timestamptz ELSE now() END
			WHERE id = $1::uuid
			RETURNING
				id, submitted_by, verified_by, framework_code, element_code,
				metric_label, metric_value, unit, reporting_period,
				evidence_note, review_note, status, verified_at, created_at, updated_at
		)
		SELECT
			s.id::text,
			s.submitted_by::text,
			COALESCE(sub_u.full_name, ''),
			sub_u.username,
			s.verified_by::text,
			ver_u.full_name,
			s.framework_code,
			s.element_code,
			s.metric_label,
			s.metric_value,
			s.unit,
			s.reporting_period,
			s.evidence_note,
			s.review_note,
			s.status::text,
			s.verified_at,
			s.created_at,
			s.updated_at
		FROM updated s
		LEFT JOIN public.users sub_u ON sub_u.id = s.submitted_by
		LEFT JOIN public.users ver_u ON ver_u.id = s.verified_by
	`

	const auditQuery = `
		INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
		VALUES ((SELECT app.current_user_id()), 'submission.status_changed', 'submission', $1, $2::jsonb)
	`

	var updated SubmissionRecord
	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		var (
			oldStatus string
			isOwn     bool
			actorRole string
			unchanged bool
		)
		if err := tx.QueryRow(ctx, lockQuery, input.ID, input.SeenAt).Scan(&oldStatus, &isOwn, &actorRole, &unchanged); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrSubmissionNotFound
			}
			return mapSubmissionPGError(err)
		}

		if actorRole != "admin" && actorRole != "reviewer" {
			return ErrActorNotPermitted
		}
		if input.Status == "verified" && isOwn && actorRole != "admin" {
			return ErrSelfVerificationForbidden
		}
		if !unchanged {
			return ErrValueChanged
		}

		if err := scanSubmissionRecord(
			tx.QueryRow(ctx, updateQuery, input.ID, input.Status, input.ReviewNote),
			&updated,
		); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrSubmissionNotFound
			}
			return mapSubmissionPGError(err)
		}

		detailBytes, err := json.Marshal(map[string]any{
			"framework_code": updated.FrameworkCode,
			"element_code":   updated.ElementCode,
			"old_status":     oldStatus,
			"new_status":     updated.Status,
			"review_note":    input.ReviewNote,
		})
		if err != nil {
			return err
		}

		_, err = tx.Exec(ctx, auditQuery, updated.ID, string(detailBytes))
		return mapSubmissionPGError(err)
	})
	if err != nil {
		return SubmissionRecord{}, err
	}
	return updated, nil
}

func mapSubmissionPGError(err error) error {
	if err == nil {
		return nil
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "P0403" {
		return ErrSelfVerificationForbidden
	}
	return err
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
