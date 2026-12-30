package dictionary

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// Reader is what other modules call. Every call runs under userID's row-level security.
type Reader interface {
	AttributeByCode(ctx context.Context, userID, code string) (Attribute, error)
	AttributeByID(ctx context.Context, userID, id string) (Attribute, error)
	AttributeVersions(ctx context.Context, userID, attributeID string) ([]AttributeVersion, error)
	AttributeVersion(ctx context.Context, userID, versionID string) (AttributeVersion, error)
	ListAttributes(ctx context.Context, userID string, f AttributeFilter) (AttributePage, error)
	AttributesByFormat(ctx context.Context, userID, formatVersionID string) ([]MappedAttribute, error)
	AttributesHeldBy(ctx context.Context, userID, ownerID string) ([]Attribute, error)
	Units(ctx context.Context, userID string) ([]Unit, error)
	Groups(ctx context.Context, userID string) ([]Group, error)
	Formats(ctx context.Context, userID string) ([]Format, error)
	ActiveFormatVersions(ctx context.Context, userID string) ([]FormatVersion, error)
	FrameworkTree(ctx context.Context, userID, formatVersionID string) ([]Node, error)
	Mappings(ctx context.Context, userID, formatVersionID string) ([]Mapping, error)
	DerivedValues(ctx context.Context, userID string) ([]DerivedValue, error)
	DerivedByCode(ctx context.Context, userID, code string) (DerivedValue, error)
	DerivedVersions(ctx context.Context, userID, derivedID string) ([]DerivedValue, error)
	FormulaVersions(ctx context.Context, userID, formulaID string) ([]Formula, error)
	FormulasByFormat(ctx context.Context, userID, formatVersionID string) ([]Formula, error)
	UsedIn(ctx context.Context, userID, attributeID string) ([]Usage, error)
	CollegeProfile(ctx context.Context, userID string) (CollegeProfile, error)
}

// Writer changes the dictionary. Only an administrator may call it.
type Writer interface {
	SaveCollegeProfile(ctx context.Context, userID string, in CollegeProfileInput) error
	SaveUnit(ctx context.Context, userID string, id *string, in UnitInput) (string, error)
	SaveGroup(ctx context.Context, userID string, id *string, in GroupInput) (string, error)
	CreateAttribute(ctx context.Context, userID, code string, def AttributeDefinition) (string, error)
	AddAttributeVersion(ctx context.Context, userID, id string, expectedVersion int, def AttributeDefinition) (int, error)
	RenameAttributeCode(ctx context.Context, userID, id, code string) error
	SetAttributeActive(ctx context.Context, userID, id string, active bool) error
	SaveDerived(ctx context.Context, userID string, id *string, code string, expectedVersion int,
		def DerivedDefinition, inputs []DerivedInputSpec) (string, error)
	SetDerivedActive(ctx context.Context, userID, id string, active bool) error
	SaveFormat(ctx context.Context, userID string, id *string, in FormatInput) (string, error)
	CreateFormatVersion(ctx context.Context, userID, formatID, edition, category string, copyFrom *string) (string, error)
	SaveNode(ctx context.Context, userID, formatVersionID string, id *string, in NodeInput) (string, error)
	DeleteDraftNode(ctx context.Context, userID, id string) error
	SaveMappings(ctx context.Context, userID, formatVersionID string, mappings []MappingSpec) (int, error)
	PublishFormatVersion(ctx context.Context, userID, id string, makeCurrent bool) error
	RetireFormatVersion(ctx context.Context, userID, id string) error
	SaveFormula(ctx context.Context, userID, formatVersionID string, id *string, code string, expectedVersion int,
		def FormulaDefinition, parameters []ParameterSpec) (string, error)
	SetFormulaActive(ctx context.Context, userID, id string, active bool) error
	MapItem(ctx context.Context, userID, itemID, attributeID string) error
}

// Repository is the whole dictionary.
type Repository interface {
	Reader
	Writer
}

// PGRepository implements Repository using ssdf_app RLS transactions.
type PGRepository struct {
	runner db.TxRunner
}

var _ Repository = (*PGRepository)(nil)

// NewPGRepository creates a PostgreSQL-backed Repository.
func NewPGRepository(runner db.TxRunner) *PGRepository {
	return &PGRepository{runner: runner}
}

// asReader runs fn for an active user without a temporary password, telling it whether they are
// an administrator. It gives the application's own owner scope on top of row-level security.
func (r *PGRepository) asReader(ctx context.Context, userID string, fn func(tx pgx.Tx, admin bool) error) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}
	return r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		const query = `
			SELECT app.current_is_admin(), EXISTS (
				SELECT 1 FROM public.users u
				WHERE u.id = app.current_user_id() AND u.active AND NOT u.must_change_password)`
		var admin, allowed bool
		if err := tx.QueryRow(ctx, query).Scan(&admin, &allowed); err != nil {
			return err
		}
		if !allowed {
			return newError(CodeForbidden, "You are not allowed to do this.")
		}
		return fn(tx, admin)
	})
}

// asAdmin runs fn for an administrator only.
func (r *PGRepository) asAdmin(ctx context.Context, userID string, fn func(tx pgx.Tx) error) error {
	return r.asReader(ctx, userID, func(tx pgx.Tx, admin bool) error {
		if !admin {
			return newError(CodeForbidden, "")
		}
		return fn(tx)
	})
}

// collect runs query and scans every row; the result is never nil.
func collect[T any](ctx context.Context, tx pgx.Tx, scan func(pgx.Row, *T) error, query string, args ...any) ([]T, error) {
	rows, err := tx.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []T{}
	for rows.Next() {
		var v T
		if err := scan(rows, &v); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// one scans a single row and reports a missing one as not_found.
func one[T any](ctx context.Context, tx pgx.Tx, scan func(pgx.Row, *T) error, query string, args ...any) (T, error) {
	var v T
	err := scan(tx.QueryRow(ctx, query, args...), &v)
	if errors.Is(err, pgx.ErrNoRows) {
		return v, newError(CodeNotFound, "")
	}
	return v, err
}

// exists evaluates a "SELECT EXISTS (...)" query.
func exists(ctx context.Context, tx pgx.Tx, query string, args ...any) (bool, error) {
	var ok bool
	err := tx.QueryRow(ctx, query, args...).Scan(&ok)
	return ok, err
}

// refuseIf returns an error with code when the EXISTS query is true.
func refuseIf(ctx context.Context, tx pgx.Tx, code, query string, args ...any) error {
	found, err := exists(ctx, tx, query, args...)
	if err == nil && found {
		return newError(code, "")
	}
	return err
}

// require returns an error with code when the EXISTS query is false.
func require(ctx context.Context, tx pgx.Tx, code, query string, args ...any) error {
	found, err := exists(ctx, tx, query, args...)
	if err == nil && !found {
		return newError(code, "")
	}
	return err
}
