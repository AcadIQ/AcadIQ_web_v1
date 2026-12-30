package dictionary

import (
	"context"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// Derived values and formulas have no owner access, so these reads are for administrators.

const derivedColumns = `
	SELECT d.id::text, d.code, d.active, d.created_at, d.updated_at,
		v.id::text, v.version_no, v.name, v.formula_text, v.unit_id::text, u.code, v.time_rule,
		v.not_confirmed_reason, v.change_note, v.created_at
	FROM public.derived_values d`

// selectDerived reads each derived value with its current definition.
const selectDerived = derivedColumns + `
	JOIN LATERAL (
		SELECT dv.* FROM public.derived_value_versions dv
		WHERE dv.derived_value_id = d.id ORDER BY dv.version_no DESC LIMIT 1
	) v ON true
	JOIN public.units u ON u.id = v.unit_id`

// selectDerivedHistory reads a derived value once for every definition it has had.
const selectDerivedHistory = derivedColumns + `
	JOIN public.derived_value_versions v ON v.derived_value_id = d.id
	JOIN public.units u ON u.id = v.unit_id`

func scanDerived(row pgx.Row, d *DerivedValue) error {
	v := &d.Version
	return row.Scan(&d.ID, &d.Code, &d.Active, &d.CreatedAt, &d.UpdatedAt,
		&v.ID, &v.VersionNo, &v.Name, &v.FormulaText, &v.UnitID, &v.UnitCode, &v.TimeRule,
		&v.NotConfirmedReason, &v.ChangeNote, &v.CreatedAt)
}

// versioned pairs a child row with the version that owns it.
type versioned[T any] struct {
	versionID string
	value     T
}

func scanInput(row pgx.Row, in *versioned[DerivedInput]) error {
	v := &in.value
	return row.Scan(&in.versionID, &v.Symbol, &v.AttributeID, &v.InputDerivedID, &v.Code, &v.TimeRule)
}

// addInputs fills the inputs of every given derived value.
func addInputs(ctx context.Context, tx pgx.Tx, values []DerivedValue) error {
	ids := make([]string, len(values))
	for i := range values {
		ids[i] = values[i].Version.ID
		values[i].Version.Inputs = []DerivedInput{}
	}
	if len(ids) == 0 {
		return nil
	}
	inputs, err := collect(ctx, tx, scanInput, `
		SELECT i.version_id::text, i.symbol, i.attribute_id::text, i.input_derived_id::text,
			COALESCE(a.code, d.code, ''), i.time_rule
		FROM public.derived_value_inputs i
		LEFT JOIN public.attributes a ON a.id = i.attribute_id
		LEFT JOIN public.derived_values d ON d.id = i.input_derived_id
		WHERE i.version_id = ANY($1::uuid[])
		ORDER BY i.sort_order, i.symbol`, ids)
	if err != nil {
		return err
	}
	for _, in := range inputs {
		for i := range values {
			if values[i].Version.ID == in.versionID {
				values[i].Version.Inputs = append(values[i].Version.Inputs, in.value)
			}
		}
	}
	return nil
}

// DerivedValues returns every derived value with its current definition.
func (r *PGRepository) DerivedValues(ctx context.Context, userID string) ([]DerivedValue, error) {
	var out []DerivedValue
	err := r.asAdmin(ctx, userID, func(tx pgx.Tx) (err error) {
		out, err = collect(ctx, tx, scanDerived, selectDerived+` ORDER BY d.code COLLATE "C"`)
		if err != nil {
			return err
		}
		return addInputs(ctx, tx, out)
	})
	return out, err
}

// DerivedVersions returns every definition of a derived value, newest first.
func (r *PGRepository) DerivedVersions(ctx context.Context, userID, derivedID string) ([]DerivedValue, error) {
	var out []DerivedValue
	err := r.asAdmin(ctx, userID, func(tx pgx.Tx) (err error) {
		if !db.IsValidUUID(derivedID) {
			return newError(CodeNotFound, "")
		}
		out, err = collect(ctx, tx, scanDerived,
			selectDerivedHistory+` WHERE d.id = $1::uuid ORDER BY v.version_no DESC`, derivedID)
		if err != nil {
			return err
		}
		if len(out) == 0 {
			return newError(CodeNotFound, "")
		}
		return addInputs(ctx, tx, out)
	})
	return out, err
}

// DerivedByCode returns one derived value with its inputs.
func (r *PGRepository) DerivedByCode(ctx context.Context, userID, code string) (DerivedValue, error) {
	var out DerivedValue
	err := r.asAdmin(ctx, userID, func(tx pgx.Tx) error {
		d, err := one(ctx, tx, scanDerived, selectDerived+` WHERE d.code = $1`, code)
		if err != nil {
			return err
		}
		list := []DerivedValue{d}
		if err := addInputs(ctx, tx, list); err != nil {
			return err
		}
		out = list[0]
		return nil
	})
	return out, err
}

func scanFormula(row pgx.Row, f *Formula) error {
	v := &f.Version
	return row.Scan(&f.ID, &f.FormatVersionID, &f.Code, &f.NodeID, &f.Active, &f.CreatedAt, &f.UpdatedAt,
		&v.ID, &v.VersionNo, &v.Name, &v.ResultLabel, &v.Description, &v.FormulaText,
		&v.NotConfirmedReason, &v.ChangeNote, &v.CreatedAt)
}

func scanParameter(row pgx.Row, p *versioned[FormulaParameter]) error {
	v := &p.value
	return row.Scan(&p.versionID, &v.Symbol, &v.AttributeID, &v.DerivedValueID, &v.ScoreNodeID, &v.Code, &v.TimeRule)
}

const formulaColumns = `
	SELECT f.id::text, f.format_version_id::text, f.code, f.node_id::text, f.active, f.created_at,
		f.updated_at, v.id::text, v.version_no, v.name, v.result_label, v.description,
		v.formula_text, v.not_confirmed_reason, v.change_note, v.created_at
	FROM public.formulas f`

// addParameters fills the parameters of every given formula.
func addParameters(ctx context.Context, tx pgx.Tx, formulas []Formula) error {
	ids := make([]string, len(formulas))
	for i := range formulas {
		ids[i] = formulas[i].Version.ID
		formulas[i].Version.Parameters = []FormulaParameter{}
	}
	if len(ids) == 0 {
		return nil
	}
	parameters, err := collect(ctx, tx, scanParameter, `
		SELECT p.formula_version_id::text, p.symbol, p.attribute_id::text, p.derived_value_id::text,
			p.score_node_id::text, COALESCE(a.code, d.code, n.code, ''), p.time_rule
		FROM public.formula_parameters p
		LEFT JOIN public.attributes a ON a.id = p.attribute_id
		LEFT JOIN public.derived_values d ON d.id = p.derived_value_id
		LEFT JOIN public.framework_nodes n ON n.id = p.score_node_id
		WHERE p.formula_version_id = ANY($1::uuid[])
		ORDER BY p.sort_order, p.symbol`, ids)
	if err != nil {
		return err
	}
	for _, p := range parameters {
		for i := range formulas {
			if formulas[i].Version.ID == p.versionID {
				formulas[i].Version.Parameters = append(formulas[i].Version.Parameters, p.value)
			}
		}
	}
	return nil
}

// FormulasByFormat returns the formulas of a format version with their parameters.
func (r *PGRepository) FormulasByFormat(ctx context.Context, userID, formatVersionID string) ([]Formula, error) {
	var out []Formula
	err := r.asAdmin(ctx, userID, func(tx pgx.Tx) (err error) {
		if err := requireFormatVersion(ctx, tx, true, formatVersionID); err != nil {
			return err
		}
		out, err = collect(ctx, tx, scanFormula, formulaColumns+`
			JOIN LATERAL (
				SELECT fv.* FROM public.formula_versions fv
				WHERE fv.formula_id = f.id ORDER BY fv.version_no DESC LIMIT 1
			) v ON true
			WHERE f.format_version_id = $1::uuid
			ORDER BY f.code COLLATE "C"`, formatVersionID)
		if err != nil {
			return err
		}
		return addParameters(ctx, tx, out)
	})
	return out, err
}

// FormulaVersions returns every definition of a formula, newest first.
func (r *PGRepository) FormulaVersions(ctx context.Context, userID, formulaID string) ([]Formula, error) {
	var out []Formula
	err := r.asAdmin(ctx, userID, func(tx pgx.Tx) (err error) {
		if !db.IsValidUUID(formulaID) {
			return newError(CodeNotFound, "")
		}
		out, err = collect(ctx, tx, scanFormula, formulaColumns+`
			JOIN public.formula_versions v ON v.formula_id = f.id
			WHERE f.id = $1::uuid
			ORDER BY v.version_no DESC`, formulaID)
		if err != nil {
			return err
		}
		if len(out) == 0 {
			return newError(CodeNotFound, "")
		}
		return addParameters(ctx, tx, out)
	})
	return out, err
}
