package ownership

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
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
	// ListWorkspace returns the items actorID may see, based on the role stored in the database.
	ListWorkspace(ctx context.Context, actorID string) ([]Item, error)
	SaveValue(ctx context.Context, actorID, itemID, value, evidence string) (Item, error)
	VerifyValue(ctx context.Context, actorID, itemID string, seenAt time.Time) (Item, error)
}

// PGRepository implements Repository using ssdf_app RLS transactions.
type PGRepository struct {
	runner db.TxRunner
}

// NewPGRepository creates a PostgreSQL-backed ownership Repository.
func NewPGRepository(runner db.TxRunner) *PGRepository {
	return &PGRepository{runner: runner}
}

const selectItems = `
	SELECT
		v.id::text,
		v.code,
		v.title,
		v.framework,
		COALESCE(v.unit, ''),
		v.owner_id::text,
		v.owner_name,
		v.deputy_id::text,
		v.deputy_name,
		to_char(v.start_date, 'YYYY-MM-DD'),
		to_char(v.end_date, 'YYYY-MM-DD'),
		COALESCE(v.open_tasks, 0)::int,
		COALESCE(v.value_text, ''),
		COALESCE(v.evidence_note, ''),
		COALESCE(v.status::text, ''),
		COALESCE(v.verified, false),
		v.last_edited_by::text,
		v.last_edited_at
	FROM public.v_ownership_items v
`

const orderItems = ` ORDER BY v.framework, v.code, v.id`

// heldByUser matches items on which user $1 has an assignment that is not revoked and not over.
// It deliberately ignores whether that user is active, so a disabled account can be handed over.
const heldByUser = `
	EXISTS (
		SELECT 1
		FROM public.item_owners io
		WHERE io.item_id = v.id
		  AND io.user_id = $1::uuid
		  AND io.revoked_at IS NULL
		  AND (io.ends_on IS NULL OR io.ends_on >= (SELECT app.today()))
	)
`

// ListOwnership returns the ownership matrix and everyone who can be chosen or already holds an item.
func (r *PGRepository) ListOwnership(ctx context.Context, actorID string, unownedOnly bool) (OwnershipList, error) {
	query := selectItems
	if unownedOnly {
		query += ` WHERE v.owner_id IS NULL`
	}
	const peopleQuery = `
		SELECT u.id::text, u.full_name, u.email, u.role::text, u.active
		FROM public.users u
		WHERE u.role IN ('admin', 'owner')
		   OR EXISTS (
			SELECT 1
			FROM public.item_owners io
			WHERE io.user_id = u.id
			  AND io.revoked_at IS NULL
			  AND (io.ends_on IS NULL OR io.ends_on >= (SELECT app.today()))
		   )
		ORDER BY lower(u.full_name), u.id
	`

	var list OwnershipList
	err := r.withTx(ctx, actorID, func(tx pgx.Tx) error {
		items, err := queryItems(ctx, tx, query+orderItems)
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
	return r.changeItem(ctx, actorID, itemID, `SELECT app.end_item_ownership($1::uuid)`, itemID)
}

// SaveValue stores a value for the current reporting cycle; the database decides who may edit.
func (r *PGRepository) SaveValue(ctx context.Context, actorID, itemID, value, evidence string) (Item, error) {
	return r.changeItem(
		ctx, actorID, itemID,
		`SELECT app.save_item_value($1::uuid, $2::text, $3::text)`,
		itemID, value, evidence,
	)
}

// VerifyValue verifies the latest value; the database applies the four-eyes rule to the live role.
func (r *PGRepository) VerifyValue(ctx context.Context, actorID, itemID string, seenAt time.Time) (Item, error) {
	return r.changeItem(ctx, actorID, itemID, `SELECT app.verify_item_value($1::uuid, $2::timestamptz)`, itemID, seenAt)
}

// PreviewHandover lists what ExecuteHandover would move, applying the same checks without writing.
func (r *PGRepository) PreviewHandover(ctx context.Context, actorID, fromUserID, toUserID string) (HandoverPreview, error) {
	const peopleQuery = `
		SELECT
			(SELECT app.current_is_admin()),
			(SELECT f.full_name FROM public.users f WHERE f.id = $1::uuid),
			(SELECT t.full_name FROM public.users t WHERE t.id = $2::uuid),
			COALESCE((
				SELECT t.active AND t.role IN ('admin', 'owner')
				FROM public.users t
				WHERE t.id = $2::uuid
			), false)
	`
	preview := HandoverPreview{LeavingUserID: fromUserID, SuccessorUserID: toUserID}
	err := r.withTx(ctx, actorID, func(tx pgx.Tx) error {
		var (
			isAdmin, successorEligible bool
			fromName, toName           *string
		)
		if err := tx.QueryRow(ctx, peopleQuery, fromUserID, toUserID).
			Scan(&isAdmin, &fromName, &toName, &successorEligible); err != nil {
			return err
		}
		switch {
		case !isAdmin:
			return newError(CodeForbidden, "")
		case fromName == nil:
			return newError(CodeNotFound, "The leaving person was not found.")
		case toName == nil:
			return newError(CodeNotFound, "The successor was not found.")
		case !successorEligible:
			return newError(CodeInactiveUser, "The successor must be an active administrator or owner.")
		}

		items, err := queryItems(ctx, tx, selectItems+` WHERE `+heldByUser+orderItems, fromUserID)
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
		items, err = queryItems(ctx, tx, selectItems+` WHERE `+heldByUser+orderItems, userID)
		return err
	})
	return items, err
}

// ListWorkspace returns every item, or for an owner only the items currently assigned to them.
func (r *PGRepository) ListWorkspace(ctx context.Context, actorID string) ([]Item, error) {
	const currentlyMine = `
		EXISTS (
			SELECT 1
			FROM public.item_owners io
			WHERE io.item_id = v.id
			  AND io.user_id = (SELECT app.current_user_id())
			  AND io.revoked_at IS NULL
			  AND io.starts_on <= (SELECT app.today())
			  AND (io.ends_on IS NULL OR io.ends_on >= (SELECT app.today()))
		)
	`
	var items []Item
	err := r.withTx(ctx, actorID, func(tx pgx.Tx) error {
		var role *string
		if err := tx.QueryRow(ctx, `SELECT app.current_user_role()::text`).Scan(&role); err != nil {
			return err
		}
		if role == nil {
			return newError(CodeForbidden, "")
		}
		query := selectItems
		if *role == "owner" {
			query += ` WHERE ` + currentlyMine
		}
		var err error
		items, err = queryItems(ctx, tx, query+orderItems)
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

// changeItem runs one ownership function and returns the item as it looks afterwards.
func (r *PGRepository) changeItem(ctx context.Context, actorID, itemID, statement string, args ...any) (Item, error) {
	var item Item
	err := r.withTx(ctx, actorID, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, statement, args...); err != nil {
			return err
		}
		err := scanItem(tx.QueryRow(ctx, selectItems+` WHERE v.id = $1::uuid`, itemID), &item)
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
