package users

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

const (
	defaultListLimit = 50
	maxListLimit     = 200

	defaultSignInLimit = 20
	maxSignInLimit     = 100

	// userColumns is the select list read by scanUserRecord.
	userColumns = `
		id::text,
		full_name,
		username,
		email,
		CASE WHEN is_admin THEN 'admin' ELSE 'owner' END,
		active,
		must_change_password,
		temp_password_expires_at,
		invite_status,
		invite_seq,
		last_login_at,
		created_at,
		updated_at`
)

// likeEscaper escapes the LIKE wildcards so that a search term only matches literally.
var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// Repository persists and queries user accounts in public.users.
type Repository interface {
	CheckUserAvailable(ctx context.Context, actorID, email string, username *string) error
	CreateUser(ctx context.Context, actorID string, input CreateUserInput) (UserRecord, error)
	UpdateInviteStatus(ctx context.Context, actorID, userID string, inviteSeq int, status string) error
	ListUsers(ctx context.Context, actorID string, filter ListUsersFilter) (ListUsersResponse, error)
	UpdateUser(ctx context.Context, actorID, userID string, patch UpdateUserPatch) (UserRecord, error)
	// BulkUpdateUsers applies one role and/or active patch to every id, or to none of them.
	BulkUpdateUsers(ctx context.Context, actorID string, ids []string, patch UpdateUserPatch) ([]UserRecord, error)
	GetUser(ctx context.Context, actorID, userID string) (UserRecord, error)
	// CheckUserDeletable returns the user, or ErrUserNotFound, ErrLastAdmin or ErrUserHasHistory.
	CheckUserDeletable(ctx context.Context, actorID, userID string) (UserRecord, error)
	// RecordUserDeleted logs which admin deleted the account.
	RecordUserDeleted(ctx context.Context, actorID string, user UserRecord) error
	// ListRecentSignIns returns the newest sign-in attempts of userID. Only that user and admins see any.
	ListRecentSignIns(ctx context.Context, actorID, userID string, limit int) ([]SignInEvent, error)
	PrepareResendInvite(ctx context.Context, actorID, userID string, expiresAt time.Time, onLocked func(context.Context) error) (UserRecord, error)
}

// PGRepository implements Repository using ssdf_app RLS transactions.
type PGRepository struct {
	runner db.TxRunner
}

// NewPGRepository creates a PostgreSQL-backed users Repository.
func NewPGRepository(runner db.TxRunner) *PGRepository {
	return &PGRepository{runner: runner}
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanUserRecord(s rowScanner, u *UserRecord) error {
	if err := s.Scan(
		&u.ID,
		&u.FullName,
		&u.Username,
		&u.Email,
		&u.Role,
		&u.Active,
		&u.MustChangePassword,
		&u.TempPasswordExpiresAt,
		&u.InviteStatus,
		&u.InviteSeq,
		&u.LastLoginAt,
		&u.CreatedAt,
		&u.UpdatedAt,
	); err != nil {
		return err
	}
	u.IsAdmin = u.Role == "admin"
	return nil
}

// CheckUserAvailable verifies neither email nor optional username is already used in public.users.
func (r *PGRepository) CheckUserAvailable(ctx context.Context, actorID, email string, username *string) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}

	var exists bool
	err := r.runner.WithUserTx(ctx, actorID, func(tx pgx.Tx) error {
		const query = `
			SELECT (
				EXISTS (
					SELECT 1
					FROM public.users
					WHERE lower(email) = lower($1)
				)
				OR (
					$2::text IS NOT NULL
					AND EXISTS (
						SELECT 1
						FROM public.users
						WHERE username IS NOT NULL
						  AND lower(username) = lower($2::text)
					)
				)
			)
		`
		return tx.QueryRow(ctx, query, email, username).Scan(&exists)
	})
	if err != nil {
		return err
	}
	if exists {
		return ErrDuplicateAccount
	}
	return nil
}

// CreateUser inserts a newly provisioned user into public.users.
func (r *PGRepository) CreateUser(ctx context.Context, actorID string, input CreateUserInput) (UserRecord, error) {
	if r == nil || r.runner == nil {
		return UserRecord{}, db.ErrPoolUnavailable
	}

	var rec UserRecord
	err := r.runner.WithUserTx(ctx, actorID, func(tx pgx.Tx) error {
		const query = `
			INSERT INTO public.users (
				id,
				full_name,
				username,
				email,
				is_admin,
				active,
				must_change_password,
				temp_password_expires_at,
				invite_status,
				invite_seq
			)
			VALUES (
				$1::uuid,
				$2,
				$3,
				$4,
				$5,
				true,
				true,
				$6,
				'pending',
				1
			)
			RETURNING` + userColumns + `
		`
		return scanUserRecord(
			tx.QueryRow(
				ctx,
				query,
				input.UserID,
				input.FullName,
				input.Username,
				input.Email,
				input.Role == "admin",
				input.TempPasswordExpiresAt,
			),
			&rec,
		)
	})
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return UserRecord{}, ErrDuplicateAccount
		}
		return UserRecord{}, err
	}
	return rec, nil
}

// UpdateInviteStatus records the delivery outcome ('sent' or 'failed') for a given invite sequence.
func (r *PGRepository) UpdateInviteStatus(ctx context.Context, actorID, userID string, inviteSeq int, status string) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}
	switch status {
	case "pending", "sent", "failed", "accepted":
	default:
		return fmt.Errorf("invalid invite status %q", status)
	}

	return r.runner.WithUserTx(ctx, actorID, func(tx pgx.Tx) error {
		const query = `
			UPDATE public.users
			SET invite_status = $1
			WHERE id = $2::uuid
			  AND invite_seq = $3
		`
		tag, err := tx.Exec(ctx, query, status, userID, inviteSeq)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrUserNotFound
		}
		return nil
	})
}

// ListUsers returns a keyset-paginated page of the users matching filter, ordered by
// created_at DESC, id DESC.
func (r *PGRepository) ListUsers(ctx context.Context, actorID string, filter ListUsersFilter) (ListUsersResponse, error) {
	if r == nil || r.runner == nil {
		return ListUsersResponse{}, db.ErrPoolUnavailable
	}

	limit := filter.Limit
	if limit <= 0 {
		limit = defaultListLimit
	}
	if limit > maxListLimit {
		limit = maxListLimit
	}

	query, args, err := buildListUsersQuery(filter, limit)
	if err != nil {
		return ListUsersResponse{}, err
	}

	items := make([]UserRecord, 0, limit)
	err = r.runner.WithUserTx(ctx, actorID, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, query, args...)
		if err != nil {
			return err
		}
		items, err = collectUserRecords(rows, items)
		return err
	})
	if err != nil {
		return ListUsersResponse{}, err
	}

	var nextCursor string
	if len(items) > limit {
		items = items[:limit]
		last := items[limit-1]
		nextCursor = encodeCursor(last.CreatedAt, last.ID)
	}

	return ListUsersResponse{
		Items:      items,
		NextCursor: nextCursor,
	}, nil
}

// buildListUsersQuery fetches one row more than limit, which tells whether a next page exists.
// Every caller-supplied value is a bind parameter.
func buildListUsersQuery(filter ListUsersFilter, limit int) (string, []any, error) {
	filter, err := normalizeListFilter(filter)
	if err != nil {
		return "", nil, err
	}

	var conditions []string
	var args []any
	bind := func(value any) string {
		args = append(args, value)
		return fmt.Sprintf("$%d", len(args))
	}

	if filter.Cursor != "" {
		cursorTime, cursorID, err := decodeCursor(filter.Cursor)
		if err != nil {
			return "", nil, err
		}
		conditions = append(conditions, fmt.Sprintf(
			"(created_at, id) < (%s::timestamptz, %s::uuid)", bind(cursorTime), bind(cursorID)))
	}
	if filter.Query != "" {
		pattern := bind("%" + likeEscaper.Replace(filter.Query) + "%")
		conditions = append(conditions, fmt.Sprintf(
			`(full_name ILIKE %[1]s ESCAPE '\' OR email ILIKE %[1]s ESCAPE '\' OR username ILIKE %[1]s ESCAPE '\')`, pattern))
	}
	if filter.Role != "" {
		conditions = append(conditions, "is_admin = "+bind(filter.Role == "admin"))
	}
	switch filter.Status {
	case UserStatusActive:
		conditions = append(conditions, "active")
	case UserStatusDisabled:
		conditions = append(conditions, "NOT active")
	case UserStatusPending:
		conditions = append(conditions, "active AND must_change_password")
	}

	where := ""
	if len(conditions) > 0 {
		where = "WHERE " + strings.Join(conditions, " AND ")
	}
	query := fmt.Sprintf(`
		SELECT %s
		FROM public.users
		%s
		ORDER BY created_at DESC, id DESC
		LIMIT %s
	`, userColumns, where, bind(limit+1))
	return query, args, nil
}

func collectUserRecords(rows pgx.Rows, into []UserRecord) ([]UserRecord, error) {
	defer rows.Close()
	for rows.Next() {
		var u UserRecord
		if err := scanUserRecord(rows, &u); err != nil {
			return nil, err
		}
		into = append(into, u)
	}
	return into, rows.Err()
}

// buildUserSetClause renders the SET list shared by the single and the bulk update.
func buildUserSetClause(patch UpdateUserPatch) (string, []any, error) {
	setClauses := make([]string, 0, 3)
	args := make([]any, 0, 4)
	if patch.FullName != nil {
		args = append(args, *patch.FullName)
		setClauses = append(setClauses, fmt.Sprintf("full_name = $%d", len(args)))
	}
	if patch.Role != nil {
		args = append(args, *patch.Role == "admin")
		setClauses = append(setClauses, fmt.Sprintf("is_admin = $%d", len(args)))
	}
	if patch.Active != nil {
		args = append(args, *patch.Active)
		setClauses = append(setClauses, fmt.Sprintf("active = $%d", len(args)))
	}
	if len(setClauses) == 0 {
		return "", nil, errors.New("empty update patch")
	}
	return strings.Join(setClauses, ", "), args, nil
}

// lockAdminGuard takes the advisory lock that app.guard_last_active_admin takes when an admin is
// demoted or disabled. Taking it before any row lock gives all such updates one lock order;
// otherwise two of them can deadlock, each holding a row the other one's trigger needs.
func lockAdminGuard(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('public.users.admin_guard', 0))")
	return err
}

// UpdateUser applies partial updates to a user; PG triggers guard invariants and log audits.
func (r *PGRepository) UpdateUser(ctx context.Context, actorID, userID string, patch UpdateUserPatch) (UserRecord, error) {
	if r == nil || r.runner == nil {
		return UserRecord{}, db.ErrPoolUnavailable
	}

	setClause, args, err := buildUserSetClause(patch)
	if err != nil {
		return UserRecord{}, err
	}
	args = append(args, userID)
	query := fmt.Sprintf(`
		UPDATE public.users
		SET %s
		WHERE id = $%d::uuid
		RETURNING %s
	`, setClause, len(args), userColumns)

	var updated UserRecord
	err = r.runner.WithUserTx(ctx, actorID, func(tx pgx.Tx) error {
		if patch.Role != nil || patch.Active != nil {
			if err := lockAdminGuard(ctx, tx); err != nil {
				return err
			}
		}
		return scanUserRecord(tx.QueryRow(ctx, query, args...), &updated)
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return UserRecord{}, ErrUserNotFound
		}
		return UserRecord{}, err
	}
	return updated, nil
}

// BulkUpdateUsers applies one role and/or active patch to every id in a single transaction and
// returns the updated records in the order of ids, without duplicates. If an id is unknown
// (ErrUserNotFound) or a database guard refuses one row, no user is changed.
func (r *PGRepository) BulkUpdateUsers(ctx context.Context, actorID string, ids []string, patch UpdateUserPatch) ([]UserRecord, error) {
	if r == nil || r.runner == nil {
		return nil, db.ErrPoolUnavailable
	}
	if patch.FullName != nil {
		return nil, errors.New("full_name cannot be updated in bulk")
	}
	ids, err := normalizeBulkUserIDs(ids)
	if err != nil {
		return nil, err
	}
	setClause, args, err := buildUserSetClause(patch)
	if err != nil {
		return nil, err
	}
	args = append(args, ids)
	updateQuery := fmt.Sprintf(`
		UPDATE public.users
		SET %s
		WHERE id = ANY($%d::uuid[])
		RETURNING %s
	`, setClause, len(args), userColumns)

	var rows []UserRecord
	err = r.runner.WithUserTx(ctx, actorID, func(tx pgx.Tx) error {
		if err := lockAdminGuard(ctx, tx); err != nil {
			return err
		}
		// Lock in id order, so that overlapping bulk updates queue instead of deadlocking.
		const lockQuery = `
			SELECT id
			FROM public.users
			WHERE id = ANY($1::uuid[])
			ORDER BY id
			FOR NO KEY UPDATE
		`
		tag, err := tx.Exec(ctx, lockQuery, ids)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != int64(len(ids)) {
			return ErrUserNotFound
		}

		updated, err := tx.Query(ctx, updateQuery, args...)
		if err != nil {
			return err
		}
		rows, err = collectUserRecords(updated, make([]UserRecord, 0, len(ids)))
		if err != nil {
			return err
		}
		if len(rows) != len(ids) {
			return ErrUserNotFound
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	byID := make(map[string]UserRecord, len(rows))
	for _, u := range rows {
		byID[u.ID] = u
	}
	ordered := make([]UserRecord, 0, len(ids))
	for _, id := range ids {
		ordered = append(ordered, byID[id])
	}
	return ordered, nil
}

// ListRecentSignIns returns the newest sign-in attempts of userID, newest first. A limit of zero or
// less means defaultSignInLimit. Row level security shows the history only to its owner and to active
// admins; others get an empty list.
func (r *PGRepository) ListRecentSignIns(ctx context.Context, actorID, userID string, limit int) ([]SignInEvent, error) {
	if r == nil || r.runner == nil {
		return nil, db.ErrPoolUnavailable
	}
	if limit <= 0 {
		limit = defaultSignInLimit
	}
	if limit > maxSignInLimit {
		limit = maxSignInLimit
	}

	events := make([]SignInEvent, 0, limit)
	err := r.runner.WithUserTx(ctx, actorID, func(tx pgx.Tx) error {
		const query = `
			SELECT id::text, at, COALESCE(host(ip), ''), substr(action, 7)
			FROM public.activity_log
			WHERE target_type = 'user'
			  AND target_id = $1::text
			  AND action LIKE 'login.%'
			ORDER BY at DESC, id DESC
			LIMIT $2
		`
		rows, err := tx.Query(ctx, query, userID, limit)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var event SignInEvent
			var result string
			if err := rows.Scan(&event.ID, &event.At, &event.IP, &result); err != nil {
				return err
			}
			event.Method = SignInMethodPassword
			event.Result = signInResult(result)
			events = append(events, event)
		}
		return rows.Err()
	})
	if err != nil {
		return nil, err
	}
	return events, nil
}

// signInResult maps the result part of a login.* action to the API vocabulary.
func signInResult(loginResult string) string {
	switch loginResult {
	case "success":
		return SignInResultSuccess
	case "locked":
		return SignInResultDelayed
	default:
		return SignInResultFailure
	}
}

// GetUser fetches a single user from public.users.
func (r *PGRepository) GetUser(ctx context.Context, actorID, userID string) (UserRecord, error) {
	if r == nil || r.runner == nil {
		return UserRecord{}, db.ErrPoolUnavailable
	}

	var user UserRecord
	err := r.runner.WithUserTx(ctx, actorID, func(tx pgx.Tx) error {
		const query = `
			SELECT` + userColumns + `
			FROM public.users
			WHERE id = $1::uuid
		`
		return scanUserRecord(tx.QueryRow(ctx, query, userID), &user)
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return UserRecord{}, ErrUserNotFound
		}
		return UserRecord{}, err
	}
	return user, nil
}

// PrepareResendInvite locks the target user row, verifies resend eligibility, executes
// onLocked while holding the FOR UPDATE row lock, bumps invite_seq, resets invite_status
// to 'pending' and temp_password_expires_at, and records an audit event.
func (r *PGRepository) PrepareResendInvite(ctx context.Context, actorID, userID string, expiresAt time.Time, onLocked func(context.Context) error) (UserRecord, error) {
	if r == nil || r.runner == nil {
		return UserRecord{}, db.ErrPoolUnavailable
	}

	var updated UserRecord
	err := r.runner.WithUserTx(ctx, actorID, func(tx pgx.Tx) error {
		const lockQuery = `
			SELECT must_change_password, active
			FROM public.users
			WHERE id = $1::uuid
			FOR UPDATE
		`
		var mustChange bool
		var active bool
		if err := tx.QueryRow(ctx, lockQuery, userID).Scan(&mustChange, &active); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrUserNotFound
			}
			return err
		}
		if !mustChange || !active {
			return ErrResendNotAllowed
		}

		if onLocked != nil {
			if err := onLocked(ctx); err != nil {
				return err
			}
		}

		const updateQuery = `
			UPDATE public.users
			SET invite_seq = invite_seq + 1,
				invite_status = 'pending',
				temp_password_expires_at = $1,
				-- Sessions opened with the earlier one-time password end here.
				sessions_valid_after = date_trunc('second', now())
			WHERE id = $2::uuid
			RETURNING` + userColumns + `
		`
		if err := scanUserRecord(tx.QueryRow(ctx, updateQuery, expiresAt, userID), &updated); err != nil {
			return err
		}

		const auditQuery = `
			INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
			VALUES (
				(SELECT app.current_user_id()),
				'user.invite_resent',
				'user',
				$1,
				jsonb_build_object('invite_seq', $2::int)
			)
		`
		_, err := tx.Exec(ctx, auditQuery, updated.ID, updated.InviteSeq)
		return err
	})
	if err != nil {
		return UserRecord{}, err
	}
	return updated, nil
}

// CheckUserDeletable applies the rules of the database's delete triggers before the sign-in
// account is removed, so that a refusal reaches the admin with its reason. The triggers still
// decide if something changes in between.
func (r *PGRepository) CheckUserDeletable(ctx context.Context, actorID, userID string) (UserRecord, error) {
	if r == nil || r.runner == nil {
		return UserRecord{}, db.ErrPoolUnavailable
	}

	var user UserRecord
	err := r.runner.WithUserTx(ctx, actorID, func(tx pgx.Tx) error {
		row := tx.QueryRow(ctx, `SELECT`+userColumns+` FROM public.users WHERE id = $1::uuid`, userID)
		if err := scanUserRecord(row, &user); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrUserNotFound
			}
			return err
		}

		// The same rules as app.guard_user_delete: history is a sign-in, any action, or a
		// place on an item.
		const rulesQuery = `
			SELECT
				EXISTS (
					SELECT 1 FROM public.users u
					WHERE u.id = $1::uuid AND u.is_admin AND u.active
				) AND NOT EXISTS (
					SELECT 1 FROM public.users u
					WHERE u.id <> $1::uuid AND u.is_admin AND u.active
				),
				EXISTS (SELECT 1 FROM public.users u WHERE u.id = $1::uuid AND u.last_login_at IS NOT NULL)
				OR EXISTS (
					SELECT 1 FROM public.activity_log l
					WHERE l.actor_id = $1::uuid AND (l.action = 'login.success' OR l.action NOT LIKE 'login.%')
				)
				OR EXISTS (
					SELECT 1 FROM public.data_items i
					WHERE i.owners @> jsonb_build_array(jsonb_build_object('user_id', $1::uuid))
						OR i.owners @> jsonb_build_array(jsonb_build_object('created_by', $1::uuid))
						OR i.entries @> jsonb_build_array(jsonb_build_object('submitted_by', $1::uuid))
						OR i.entries @> jsonb_build_array(jsonb_build_object('verified_by', $1::uuid))
				)
		`
		var lastAdmin, hasHistory bool
		if err := tx.QueryRow(ctx, rulesQuery, userID).Scan(&lastAdmin, &hasHistory); err != nil {
			return err
		}
		switch {
		case lastAdmin:
			return ErrLastAdmin
		case hasHistory:
			return ErrUserHasHistory
		}
		return nil
	})
	if err != nil {
		return UserRecord{}, err
	}
	return user, nil
}

// RecordUserDeleted adds the acting admin to the log: the database's own 'user.deleted' entry is
// written by the auth provider's cascade, which has no acting user.
func (r *PGRepository) RecordUserDeleted(ctx context.Context, actorID string, user UserRecord) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}
	return r.runner.WithUserTx(ctx, actorID, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `
			INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
			VALUES (
				(SELECT app.current_user_id()),
				'user.removed',
				'user',
				$1,
				jsonb_build_object('email', $2::text)
			)
		`, user.ID, user.Email)
		return err
	})
}

func encodeCursor(createdAt time.Time, id string) string {
	raw := createdAt.UTC().Format(time.RFC3339Nano) + "|" + id
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

func decodeCursor(cursor string) (time.Time, string, error) {
	decoded, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		decoded, err = base64.URLEncoding.DecodeString(cursor)
		if err != nil {
			return time.Time{}, "", ErrInvalidCursor
		}
	}
	parts := strings.SplitN(string(decoded), "|", 3)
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
