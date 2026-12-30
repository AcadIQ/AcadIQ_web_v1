package ownership

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/dictionary"
)

// Repository reads ownership data and runs the ownership database functions as actorID.
type Repository interface {
	ListOwnership(ctx context.Context, actorID string, unownedOnly bool) (OwnershipList, error)
	Assign(ctx context.Context, actorID string, input AssignInput) (int, error)
	End(ctx context.Context, actorID, itemID string) (Item, error)
	PreviewHandover(ctx context.Context, actorID, fromUserID, toUserID string) (HandoverPreview, error)
	ExecuteHandover(ctx context.Context, actorID, fromUserID, toUserID string) (int, error)
	// ListOwnedItems returns the items userID holds a current or upcoming assignment on.
	ListOwnedItems(ctx context.Context, actorID, userID string) ([]Item, error)
	// ListWorkspace returns the items actorID may see, based on the account stored in the database.
	ListWorkspace(ctx context.Context, actorID string) ([]Item, error)
	SaveValue(ctx context.Context, actorID, itemID, value, evidence string) (Item, error)
	VerifyValue(ctx context.Context, actorID, itemID string, seenAt time.Time) (Item, error)
}

// PGRepository implements Repository using ssdf_app RLS transactions.
type PGRepository struct {
	runner db.TxRunner
	cycle  string
}

// NewPGRepository creates a PostgreSQL-backed ownership Repository. cycle is the reporting cycle
// whose values are shown and saved, for example "AY 2025-26".
func NewPGRepository(runner db.TxRunner, cycle string) *PGRepository {
	return &PGRepository{runner: runner, cycle: cycle}
}

// selectItems takes the reporting cycle as $1; conditions added to it use $2.
const selectItems = `
	SELECT
		v.id::text,
		v.code,
		v.title,
		v.framework,
		v.unit,
		v.owner_id::text,
		v.owner_name,
		v.deputy_id::text,
		v.deputy_name,
		to_char(v.start_date, 'YYYY-MM-DD'),
		to_char(v.end_date, 'YYYY-MM-DD'),
		v.open_tasks,
		v.value_text,
		v.evidence_note,
		v.status,
		v.verified,
		v.last_edited_by::text,
		v.last_edited_at
	FROM app.items($1::text) v
`

const orderItems = ` ORDER BY v.framework, v.code, v.id`

// heldByUser matches items on which user $2 has an assignment that is not revoked and not over.
// It deliberately ignores whether that user is active, so a disabled account can be handed over.
const heldByUser = `
	EXISTS (
		SELECT 1
		FROM app.v_assignments io
		WHERE io.item_id = v.id
		  AND io.user_id = $2::uuid
		  AND io.revoked_at IS NULL
		  AND (io.ends_on IS NULL OR io.ends_on >= (SELECT app.today()))
	)
`

// ListOwnership returns the ownership matrix and every account.
func (r *PGRepository) ListOwnership(ctx context.Context, actorID string, unownedOnly bool) (OwnershipList, error) {
	query := selectItems
	if unownedOnly {
		query += ` WHERE v.owner_id IS NULL`
	}
	const peopleQuery = `
		SELECT u.id::text, u.full_name, u.email, CASE WHEN u.is_admin THEN 'admin' ELSE 'owner' END, u.active
		FROM public.users u
		ORDER BY lower(u.full_name), u.id
	`

	var list OwnershipList
	err := r.withTx(ctx, actorID, func(tx pgx.Tx) error {
		items, err := queryItems(ctx, tx, query+orderItems, r.cycle)
		if err != nil {
			return err
		}
		rows, err := tx.Query(ctx, peopleQuery)
		if err != nil {
			return err
		}
		defer rows.Close()
		people := []Person{}
		for rows.Next() {
			var p Person
			if err := rows.Scan(&p.ID, &p.FullName, &p.Email, &p.Role, &p.Active); err != nil {
				return err
			}
			people = append(people, p)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		list = OwnershipList{Items: items, People: people}
		return nil
	})
	return list, err
}

// Assign sets owner and deputy on all given items, or on none of them.
func (r *PGRepository) Assign(ctx context.Context, actorID string, input AssignInput) (int, error) {
	const query = `
		SELECT app.assign_item_owners($1::uuid[], $2::uuid, $3::uuid, $4::date, $5::date)
	`
	var updated int
	err := r.withTx(ctx, actorID, func(tx pgx.Tx) error {
		return tx.QueryRow(
			ctx, query,
			input.ItemIDs, input.OwnerID, input.DeputyID, input.StartDate, input.EndDate,
		).Scan(&updated)
	})
	return updated, err
}

// End revokes the current and upcoming owner and deputy of an item.
func (r *PGRepository) End(ctx context.Context, actorID, itemID string) (Item, error) {
	return r.changeItem(ctx, actorID, itemID, nil, `SELECT app.end_item_ownership($1::uuid)`, itemID)
}

// SaveValue stores a value for the current reporting cycle; the database decides who may edit.
func (r *PGRepository) SaveValue(ctx context.Context, actorID, itemID, value, evidence string) (Item, error) {
	return r.changeItem(
		ctx, actorID, itemID,
		func(tx pgx.Tx) error { return CheckSave(ctx, tx, itemID, r.cycle, value, evidence) },
		`SELECT app.save_item_value($1::uuid, $2::text, $3::text, $4::text)`,
		itemID, r.cycle, value, evidence,
	)
}

// VerifyValue verifies the latest value; the database lets only an admin do this.
func (r *PGRepository) VerifyValue(ctx context.Context, actorID, itemID string, seenAt time.Time) (Item, error) {
	return r.changeItem(ctx, actorID, itemID, nil, `SELECT app.verify_item_value($1::uuid, $2::text, $3::timestamptz)`, itemID, r.cycle, seenAt)
}

// PreviewHandover lists what ExecuteHandover would move, applying the same checks without writing.
func (r *PGRepository) PreviewHandover(ctx context.Context, actorID, fromUserID, toUserID string) (HandoverPreview, error) {
	const peopleQuery = `
		SELECT
			(SELECT app.current_is_admin()),
			(SELECT f.full_name FROM public.users f WHERE f.id = $1::uuid),
			(SELECT t.full_name FROM public.users t WHERE t.id = $2::uuid),
			COALESCE((SELECT t.active FROM public.users t WHERE t.id = $2::uuid), false)
	`
	preview := HandoverPreview{LeavingUserID: fromUserID, SuccessorUserID: toUserID}
	err := r.withTx(ctx, actorID, func(tx pgx.Tx) error {
		var (
			isAdmin, successorActive bool
			fromName, toName         *string
		)
		if err := tx.QueryRow(ctx, peopleQuery, fromUserID, toUserID).
			Scan(&isAdmin, &fromName, &toName, &successorActive); err != nil {
			return err
		}
		switch {
		case !isAdmin:
			return newError(CodeForbidden, "")
		case fromName == nil:
			return newError(CodeNotFound, "The leaving person was not found.")
		case toName == nil:
			return newError(CodeNotFound, "The successor was not found.")
		case !successorActive:
			return newError(CodeInactiveUser, "The successor must have an active account.")
		}

		items, err := queryItems(ctx, tx, selectItems+` WHERE `+heldByUser+orderItems, r.cycle, fromUserID)
		if err != nil {
			return err
		}
		preview.LeavingUserName = *fromName
		preview.SuccessorUserName = *toName
		preview.Items = items
		preview.TotalItems = len(items)
		for _, item := range items {
			preview.TotalOpenTasks += item.OpenTasks
		}
		return nil
	})
	if err != nil {
		return HandoverPreview{}, err
	}
	return preview, nil
}

// ExecuteHandover moves every current and upcoming assignment, or none, and returns the item count.
func (r *PGRepository) ExecuteHandover(ctx context.Context, actorID, fromUserID, toUserID string) (int, error) {
	var moved int
	err := r.withTx(ctx, actorID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT app.handover_ownership($1::uuid, $2::uuid)`, fromUserID, toUserID).Scan(&moved)
	})
	return moved, err
}

// ListOwnedItems returns the items userID owns or deputises now or from a later date.
func (r *PGRepository) ListOwnedItems(ctx context.Context, actorID, userID string) ([]Item, error) {
	var items []Item
	err := r.withTx(ctx, actorID, func(tx pgx.Tx) (err error) {
		items, err = queryItems(ctx, tx, selectItems+` WHERE `+heldByUser+orderItems, r.cycle, userID)
		return err
	})
	return items, err
}

// ListWorkspace returns every item to an admin, and to anyone else the items currently assigned to them.
func (r *PGRepository) ListWorkspace(ctx context.Context, actorID string) ([]Item, error) {
	const currentlyMine = `
		EXISTS (
			SELECT 1
			FROM app.v_assignments io
			WHERE io.item_id = v.id
			  AND io.user_id = (SELECT app.current_user_id())
			  AND io.revoked_at IS NULL
			  AND io.starts_on <= (SELECT app.today())
			  AND (io.ends_on IS NULL OR io.ends_on >= (SELECT app.today()))
		)
	`
	var items []Item
	err := r.withTx(ctx, actorID, func(tx pgx.Tx) error {
		var isActive, isAdmin bool
		if err := tx.QueryRow(ctx, `SELECT app.current_is_active_user(), app.current_is_admin()`).Scan(&isActive, &isAdmin); err != nil {
			return err
		}
		if !isActive {
			return newError(CodeForbidden, "")
		}
		query := selectItems
		if !isAdmin {
			query += ` WHERE ` + currentlyMine
		}
		var err error
		items, err = queryItems(ctx, tx, query+orderItems, r.cycle)
		return err
	})
	return items, err
}

func (r *PGRepository) withTx(ctx context.Context, actorID string, fn func(pgx.Tx) error) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}
	return r.runner.WithUserTx(ctx, actorID, fn)
}

// changeItem runs one ownership function, after check if there is one, and returns the item as it
// looks afterwards.
func (r *PGRepository) changeItem(ctx context.Context, actorID, itemID string, check func(pgx.Tx) error,
	statement string, args ...any) (Item, error) {
	var item Item
	err := r.withTx(ctx, actorID, func(tx pgx.Tx) error {
		if check != nil {
			if err := check(tx); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, statement, args...); err != nil {
			return err
		}
		err := scanItem(tx.QueryRow(ctx, selectItems+` WHERE v.id = $2::uuid`, r.cycle, itemID), &item)
		if errors.Is(err, pgx.ErrNoRows) {
			return newError(CodeNotFound, "")
		}
		return err
	})
	if err != nil {
		return Item{}, err
	}
	return item, nil
}

func queryItems(ctx context.Context, tx pgx.Tx, query string, args ...any) ([]Item, error) {
	rows, err := tx.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []Item{}
	for rows.Next() {
		var item Item
		if err := scanItem(rows, &item); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func scanItem(row pgx.Row, item *Item) error {
	return row.Scan(
		&item.ID,
		&item.Code,
		&item.Title,
		&item.Framework,
		&item.Unit,
		&item.OwnerID,
		&item.OwnerName,
		&item.DeputyID,
		&item.DeputyName,
		&item.StartDate,
		&item.EndDate,
		&item.OpenTasks,
		&item.ValueText,
		&item.EvidenceNote,
		&item.Status,
		&item.Verified,
		&item.LastEditedBy,
		&item.LastEditedAt,
	)
}

// The Module 2 rules on values, checked here as well as by the database. They apply only where
// module2.sql is installed, and only to someone who may make the change: anyone else gets the
// database's own refusal, which does not describe the item.

// closedItem picks the refusal of a new or changed value on the data_items row i.
const closedItem = `
	WHEN NOT i.active OR EXISTS (SELECT 1 FROM public.attributes a WHERE a.id = i.attribute_id AND NOT a.active)
		THEN 'item_inactive'
	WHEN i.entries_frozen OR (i.framework <> 'DICTIONARY' AND lower(btrim(i.unit)) IN ('%', 'percent', 'ratio'))
		THEN 'item_frozen'`

// mayEditItem matches a data_items row i the caller may enter values on.
const mayEditItem = `(app.current_is_admin() OR EXISTS (
	SELECT 1 FROM app.v_assignments a
	WHERE a.item_id = i.id AND a.user_id = app.current_user_id() AND a.revoked_at IS NULL
	  AND a.starts_on <= app.today() AND (a.ends_on IS NULL OR a.ends_on >= app.today())))`

// dictionaryInstalled reports whether module2.sql has been run.
func dictionaryInstalled(ctx context.Context, tx pgx.Tx) (bool, error) {
	var installed bool
	err := tx.QueryRow(ctx, `SELECT to_regclass('public.attributes') IS NOT NULL`).Scan(&installed)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return installed, err
}

// refusal runs a query that selects an error code, or nothing when the change may go ahead.
func refusal(ctx context.Context, tx pgx.Tx, query string, args ...any) error {
	installed, err := dictionaryInstalled(ctx, tx)
	if err != nil || !installed {
		return err
	}
	var code string
	err = tx.QueryRow(ctx, query, args...).Scan(&code)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && code == "") {
		return nil
	}
	if err != nil {
		return err
	}
	return newError(code, "")
}

// currentDefinition reads what the current attribute version of the data_items row i demands.
const currentDefinition = `
	SELECT v.value_type, v.min_value::float8, v.max_value::float8, v.evidence_required
	FROM public.data_items i
	JOIN LATERAL (
		SELECT av.* FROM public.attribute_versions av
		WHERE av.attribute_id = i.attribute_id ORDER BY av.version_no DESC LIMIT 1
	) v ON true
	WHERE `

// checkValue applies the current definition to a value the caller is about to enter. Items with
// no attribute, and items the caller may not enter values on, are left to the database.
func checkValue(ctx context.Context, tx pgx.Tx, where, value, evidence, status string, args ...any) error {
	installed, err := dictionaryInstalled(ctx, tx)
	if err != nil || !installed {
		return err
	}
	var v dictionary.AttributeVersion
	err = tx.QueryRow(ctx, currentDefinition+where+` AND `+mayEditItem, args...).
		Scan(&v.ValueType, &v.MinValue, &v.MaxValue, &v.EvidenceRequired)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if err = dictionary.CheckValue(v, value); err == nil {
		err = dictionary.CheckEvidence(v, evidence, status)
	}
	if refused, ok := dictionary.AsError(err); ok {
		return &Error{Status: refused.Status, Code: refused.Code, Message: refused.Message}
	}
	return err
}

// CheckSave refuses a value for an inactive or frozen item, and a new or changed value or
// evidence note that the attribute does not accept.
func CheckSave(ctx context.Context, tx pgx.Tx, itemID, period, value, evidence string) error {
	err := refusal(ctx, tx, `SELECT CASE`+closedItem+` ELSE '' END
		FROM public.data_items i WHERE i.id = $1::uuid AND `+mayEditItem, itemID)
	if err != nil {
		return err
	}
	// Saving the caller's own waiting value again, as it is, changes nothing to check.
	return checkValue(ctx, tx, `i.id = $1::uuid AND NOT COALESCE((
		SELECT l.j ->> 'status' = 'submitted' AND l.j ->> 'was_verified' IS DISTINCT FROM 'true'
			AND l.j ->> 'value' = $3 AND l.j ->> 'evidence' = $4
			AND l.j ->> 'submitted_by' = app.current_user_id()::text
		FROM (SELECT e.j FROM jsonb_array_elements(i.entries) AS e (j) WHERE e.j ->> 'period' = $2
			ORDER BY (e.j ->> 'created_at')::timestamptz DESC, (e.j ->> 'id')::uuid DESC LIMIT 1) l), false)`,
		value, evidence, "submitted", itemID, period, value, evidence)
}

// CheckSubmit is CheckSave for a new entry on an item named by framework and code. An
// administrator is also told when there is no such item, because items come only from the
// dictionary, or that the code is a calculated value.
func CheckSubmit(ctx context.Context, tx pgx.Tx, framework, code, value, evidence, status string) error {
	err := refusal(ctx, tx, `SELECT COALESCE(
		(SELECT CASE`+closedItem+` ELSE '' END
		   FROM public.data_items i WHERE i.framework = $1 AND i.code = $2 AND `+mayEditItem+`),
		CASE WHEN app.current_is_admin() AND NOT EXISTS (
			SELECT 1 FROM public.data_items i WHERE i.framework = $1 AND i.code = $2)
		THEN CASE WHEN EXISTS (SELECT 1 FROM public.derived_values d WHERE d.code = $2)
			OR EXISTS (
				SELECT 1 FROM public.format_mappings m
				JOIN public.format_versions fv ON fv.id = m.format_version_id
				JOIN public.formats f ON f.id = fv.format_id
				WHERE f.code = $1 AND fv.status = 'published' AND fv.is_current
					AND m.code = $2 AND m.derived_value_id IS NOT NULL)
			THEN 'calculated_value' ELSE 'unknown_item' END
		END, '')`, framework, code)
	if err != nil {
		return err
	}
	return checkValue(ctx, tx, `i.framework = $1 AND i.code = $2`, value, evidence, status, framework, code)
}

// CheckReopen refuses setting an entry back to submitted on an inactive or frozen item, once it
// has been verified, or when the attribute no longer accepts what it holds.
func CheckReopen(ctx context.Context, tx pgx.Tx, entryID string) error {
	err := refusal(ctx, tx, `SELECT CASE`+closedItem+`
		WHEN e.j ->> 'status' = 'verified' OR e.j ->> 'was_verified' = 'true' THEN 'verified_value_locked'
		ELSE '' END
		FROM public.data_items i CROSS JOIN LATERAL jsonb_array_elements(i.entries) AS e (j)
		WHERE e.j ->> 'id' = $1::uuid::text AND app.current_is_admin()`, entryID)
	if err != nil {
		return err
	}
	return checkEntry(ctx, tx, entryID)
}

// checkEntry checks the stored value of an entry that is moving to submitted.
func checkEntry(ctx context.Context, tx pgx.Tx, entryID string) error {
	installed, err := dictionaryInstalled(ctx, tx)
	if err != nil || !installed {
		return err
	}
	var itemID, value, evidence string
	err = tx.QueryRow(ctx, `SELECT i.id::text, COALESCE(e.j ->> 'value', ''), COALESCE(e.j ->> 'evidence', '')
		FROM public.data_items i CROSS JOIN LATERAL jsonb_array_elements(i.entries) AS e (j)
		WHERE e.j ->> 'id' = $1::uuid::text AND e.j ->> 'status' <> 'submitted'
			AND app.current_is_admin()`, entryID).Scan(&itemID, &value, &evidence)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	return checkValue(ctx, tx, `i.id = $1::uuid`, value, evidence, "submitted", itemID)
}
