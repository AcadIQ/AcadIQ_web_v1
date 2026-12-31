package dictionary

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"strings"

	"github.com/jackc/pgx/v5"
)

// Every write checks its input here and again in the database function it calls. The checks
// against stored rows give the same error codes; the database stays the authority under races.

// existingID normalizes an id taken from the request path.
func existingID(id string) (string, error) {
	if uuidValue("id", &id) != nil {
		return "", newError(CodeNotFound, "")
	}
	return id, nil
}

// newOrExisting normalizes the optional id of a save call; nil or blank means create.
func newOrExisting(id *string) (*string, error) {
	if id == nil || *id == "" {
		return nil, nil
	}
	v, err := existingID(*id)
	if err != nil {
		return nil, err
	}
	return &v, nil
}

func nullable(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func jsonArg(v any) (string, error) {
	raw, err := json.Marshal(v)
	return string(raw), err
}

// exec runs one statement as an administrator, after the given checks.
func (r *PGRepository) exec(ctx context.Context, userID string, check func(pgx.Tx) error, statement string, args ...any) error {
	return r.asAdmin(ctx, userID, func(tx pgx.Tx) error {
		if check != nil {
			if err := check(tx); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, statement, args...)
		return err
	})
}

// scalar is exec for a function that returns one value.
func scalar[T any](ctx context.Context, r *PGRepository, userID string, check func(pgx.Tx) error, statement string, args ...any) (T, error) {
	var out T
	err := r.asAdmin(ctx, userID, func(tx pgx.Tx) error {
		if check != nil {
			if err := check(tx); err != nil {
				return err
			}
		}
		return tx.QueryRow(ctx, statement, args...).Scan(&out)
	})
	if err != nil {
		var zero T
		return zero, err
	}
	return out, nil
}

// SaveCollegeProfile creates or changes the college record.
func (r *PGRepository) SaveCollegeProfile(ctx context.Context, userID string, in CollegeProfileInput) error {
	if err := in.validate(); err != nil {
		return err
	}
	return r.exec(ctx, userID, nil,
		`SELECT app.dict_save_college_profile($1::text, $2::text, $3::text, $4::text)`,
		in.Name, in.AisheCode, in.Address, in.Category)
}

// SaveUnit creates a unit when id is nil, else changes it.
func (r *PGRepository) SaveUnit(ctx context.Context, userID string, id *string, in UnitInput) (string, error) {
	id, err := newOrExisting(id)
	if err != nil {
		return "", err
	}
	if err := text("code", &in.Code, 1, 32); err != nil {
		return "", err
	}
	if !in.DerivedOnly && reservedUnits[strings.ToLower(in.Code)] {
		return "", newError(CodeUnitNotAllowed, "")
	}
	check := func(tx pgx.Tx) error {
		if id != nil {
			var code string
			var derivedOnly, used bool
			err := tx.QueryRow(ctx, `
				SELECT u.code, u.derived_only,
					EXISTS (SELECT 1 FROM public.attribute_versions v WHERE v.unit_id = u.id)
					OR EXISTS (SELECT 1 FROM public.derived_value_versions v WHERE v.unit_id = u.id)
				FROM public.units u WHERE u.id = $1::uuid`, *id).Scan(&code, &derivedOnly, &used)
			if errors.Is(err, pgx.ErrNoRows) {
				return newError(CodeNotFound, "")
			}
			if err != nil {
				return err
			}
			if derivedOnly != in.DerivedOnly {
				return newError(CodeCodeLocked, "A unit cannot change between calculated and entered values.")
			}
			if used && code != in.Code {
				return newError(CodeCodeLocked, "This unit is in use, so it cannot change.")
			}
		}
		return refuseIf(ctx, tx, CodeDuplicateCode,
			`SELECT EXISTS (SELECT 1 FROM public.units WHERE code = $1 AND id IS DISTINCT FROM $2::uuid)`, in.Code, id)
	}
	return scalar[string](ctx, r, userID, check,
		`SELECT app.dict_save_unit($1::uuid, $2::text, $3::boolean, $4::boolean)::text`,
		id, in.Code, in.DerivedOnly, in.Active)
}

// SaveGroup creates an attribute group when id is nil, else changes it.
func (r *PGRepository) SaveGroup(ctx context.Context, userID string, id *string, in GroupInput) (string, error) {
	id, err := newOrExisting(id)
	if err != nil {
		return "", err
	}
	if err := text("name", &in.Name, 1, 0); err != nil {
		return "", err
	}
	if err := int32Value("sort_order", in.SortOrder); err != nil {
		return "", err
	}
	check := func(tx pgx.Tx) error {
		if id != nil {
			if err := require(ctx, tx, CodeNotFound,
				`SELECT EXISTS (SELECT 1 FROM public.attribute_groups WHERE id = $1::uuid)`, *id); err != nil {
				return err
			}
		}
		return refuseIf(ctx, tx, CodeDuplicateCode,
			`SELECT EXISTS (SELECT 1 FROM public.attribute_groups WHERE name = $1 AND id IS DISTINCT FROM $2::uuid)`,
			in.Name, id)
	}
	return scalar[string](ctx, r, userID, check,
		`SELECT app.dict_save_group($1::uuid, $2::text, $3::int, $4::boolean)::text`,
		id, in.Name, in.SortOrder, in.Active)
}

// checkUnit refuses a unit that is switched off, or derived only where that is not allowed.
func checkUnit(ctx context.Context, tx pgx.Tx, unitID string, derivedAllowed bool) error {
	var allowed bool
	err := tx.QueryRow(ctx,
		`SELECT active AND ($2::boolean OR NOT derived_only) FROM public.units WHERE id = $1::uuid`,
		unitID, derivedAllowed).Scan(&allowed)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return badRequest("unit_id does not match a unit")
	case err == nil && !allowed:
		return newError(CodeUnitNotAllowed, "")
	}
	return err
}

func checkDefinition(ctx context.Context, tx pgx.Tx, def AttributeDefinition) error {
	if err := checkUnit(ctx, tx, def.UnitID, false); err != nil {
		return err
	}
	return require(ctx, tx, CodeBadRequest,
		`SELECT EXISTS (SELECT 1 FROM public.attribute_groups WHERE id = $1::uuid)`, def.GroupID)
}

// codeInUse looks in the one code space that attributes and derived values share.
const codeInUse = `SELECT EXISTS (SELECT 1 FROM public.attributes WHERE code = $1)
	OR EXISTS (SELECT 1 FROM public.derived_values WHERE code = $1)`

// CreateAttribute adds an attribute, its first version and its data item.
func (r *PGRepository) CreateAttribute(ctx context.Context, userID, code string, def AttributeDefinition) (string, error) {
	if !ValidCode(code) {
		return "", newError(CodeInvalidCode, "")
	}
	if err := def.validate(); err != nil {
		return "", err
	}
	payload, err := jsonArg(def)
	if err != nil {
		return "", err
	}
	check := func(tx pgx.Tx) error {
		if err := refuseIf(ctx, tx, CodeDuplicateCode, codeInUse, code); err != nil {
			return err
		}
		return checkDefinition(ctx, tx, def)
	}
	return scalar[string](ctx, r, userID, check,
		`SELECT app.dict_create_attribute($1::text, $2::jsonb)::text`, code, payload)
}

// AddAttributeVersion stores a new definition if expectedVersion is still the current one.
func (r *PGRepository) AddAttributeVersion(ctx context.Context, userID, id string, expectedVersion int, def AttributeDefinition) (int, error) {
	id, err := existingID(id)
	if err != nil {
		return 0, err
	}
	if expectedVersion < 1 || expectedVersion > math.MaxInt32 {
		return 0, badRequest("expected_version_no is required")
	}
	if err := def.validate(); err != nil {
		return 0, err
	}
	payload, err := jsonArg(def)
	if err != nil {
		return 0, err
	}
	check := func(tx pgx.Tx) error {
		if err := require(ctx, tx, CodeNotFound,
			`SELECT EXISTS (SELECT 1 FROM public.attributes WHERE id = $1::uuid)`, id); err != nil {
			return err
		}
		if err := checkDefinition(ctx, tx, def); err != nil {
			return err
		}
		return refuseIf(ctx, tx, CodeUnitLocked, `
			SELECT EXISTS (SELECT 1 FROM public.data_items i
					WHERE i.attribute_id = $1::uuid AND jsonb_array_length(i.entries) > 0)
				AND EXISTS (
					SELECT 1 FROM (SELECT v.unit_id, v.value_type FROM public.attribute_versions v
						WHERE v.attribute_id = $1::uuid ORDER BY v.version_no DESC LIMIT 1) last
					WHERE (last.unit_id, last.value_type) IS DISTINCT FROM ($2::uuid, $3::text))`,
			id, def.UnitID, def.ValueType)
	}
	return scalar[int](ctx, r, userID, check,
		`SELECT app.dict_add_attribute_version($1::uuid, $2::int, $3::jsonb)`, id, expectedVersion, payload)
}

// RenameAttributeCode changes a code while no values exist for it.
func (r *PGRepository) RenameAttributeCode(ctx context.Context, userID, id, code string) error {
	id, err := existingID(id)
	if err != nil {
		return err
	}
	if !ValidCode(code) {
		return newError(CodeInvalidCode, "")
	}
	check := func(tx pgx.Tx) error {
		var current string
		var hasValues bool
		err := tx.QueryRow(ctx, `
			SELECT a.code, EXISTS (SELECT 1 FROM public.data_items i
				WHERE i.attribute_id = a.id AND jsonb_array_length(i.entries) > 0)
			FROM public.attributes a WHERE a.id = $1::uuid`, id).Scan(&current, &hasValues)
		if errors.Is(err, pgx.ErrNoRows) {
			return newError(CodeNotFound, "")
		}
		if err != nil || current == code {
			return err
		}
		if hasValues {
			return newError(CodeCodeLocked, "")
		}
		return refuseIf(ctx, tx, CodeDuplicateCode, codeInUse, code)
	}
	return r.exec(ctx, userID, check, `SELECT app.dict_rename_attribute_code($1::uuid, $2::text)`, id, code)
}

// setActive runs one of the activate or deactivate functions.
func (r *PGRepository) setActive(ctx context.Context, userID, id string, active bool, existsQuery, statement string) error {
	id, err := existingID(id)
	if err != nil {
		return err
	}
	check := func(tx pgx.Tx) error { return require(ctx, tx, CodeNotFound, existsQuery, id) }
	return r.exec(ctx, userID, check, statement, id, active)
}

// SetAttributeActive deactivates or reactivates an attribute.
func (r *PGRepository) SetAttributeActive(ctx context.Context, userID, id string, active bool) error {
	return r.setActive(ctx, userID, id, active,
		`SELECT EXISTS (SELECT 1 FROM public.attributes WHERE id = $1::uuid)`,
		`SELECT app.dict_set_attribute_active($1::uuid, $2::boolean)`)
}

// SetDerivedActive deactivates or reactivates a derived value.
func (r *PGRepository) SetDerivedActive(ctx context.Context, userID, id string, active bool) error {
	return r.setActive(ctx, userID, id, active,
		`SELECT EXISTS (SELECT 1 FROM public.derived_values WHERE id = $1::uuid)`,
		`SELECT app.dict_set_derived_active($1::uuid, $2::boolean)`)
}

// SetFormulaActive deactivates or reactivates a formula.
func (r *PGRepository) SetFormulaActive(ctx context.Context, userID, id string, active bool) error {
	return r.setActive(ctx, userID, id, active,
		`SELECT EXISTS (SELECT 1 FROM public.formulas WHERE id = $1::uuid)`,
		`SELECT app.dict_set_formula_active($1::uuid, $2::boolean)`)
}

// checkTarget refuses a parameter target that does not exist or is deactivated. query selects
// the target's active flag; a nil id is not a target.
func checkTarget(ctx context.Context, tx pgx.Tx, id *string, query string) error {
	if id == nil {
		return nil
	}
	var active bool
	err := tx.QueryRow(ctx, query, *id).Scan(&active)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return newError(CodeUnknownParameter, "")
	case err == nil && !active:
		return newError(CodeInactiveParameter, "")
	}
	return err
}

const (
	attributeActive = `SELECT active FROM public.attributes WHERE id = $1::uuid`
	derivedActive   = `SELECT active FROM public.derived_values WHERE id = $1::uuid`
)

type edge struct{ from, to string }

func scanEdge(row pgx.Row, e *edge) error { return row.Scan(&e.from, &e.to) }

// checkNoCycle replaces id's inputs in the graph of current definitions and looks for a cycle.
// A new derived value cannot close one, because nothing refers to it yet.
func checkNoCycle(ctx context.Context, tx pgx.Tx, id string, inputs []DerivedInputSpec) error {
	edges, err := collect(ctx, tx, scanEdge, `
		SELECT v.derived_value_id::text, i.input_derived_id::text
		FROM (
			SELECT DISTINCT ON (derived_value_id) id, derived_value_id
			FROM public.derived_value_versions ORDER BY derived_value_id, version_no DESC
		) v
		JOIN public.derived_value_inputs i ON i.version_id = v.id
		WHERE i.input_derived_id IS NOT NULL`)
	if err != nil {
		return err
	}
	graph := map[string][]string{}
	for _, e := range edges {
		if e.from != id {
			graph[e.from] = append(graph[e.from], e.to)
		}
	}
	for _, in := range inputs {
		if in.InputDerivedID != nil {
			graph[id] = append(graph[id], *in.InputDerivedID)
		}
	}
	if hasCycle(graph) {
		return newError(CodeCircularDependency, "")
	}
	return nil
}

// SaveDerived creates a derived value when id is nil, else adds a version to it.
func (r *PGRepository) SaveDerived(ctx context.Context, userID string, id *string, code string, expectedVersion int,
	def DerivedDefinition, inputs []DerivedInputSpec) (string, error) {
	id, err := newOrExisting(id)
	if err != nil {
		return "", err
	}
	var expected *int
	if id == nil {
		if !ValidCode(code) {
			return "", newError(CodeInvalidCode, "")
		}
	} else {
		if expectedVersion < 1 || expectedVersion > math.MaxInt32 {
			return "", badRequest("expected_version_no is required")
		}
		expected = &expectedVersion
	}
	if err := def.validate(); err != nil {
		return "", err
	}
	if inputs, err = validateInputs(inputs); err != nil {
		return "", err
	}
	definition, err := jsonArg(def)
	if err != nil {
		return "", err
	}
	list, err := jsonArg(inputs)
	if err != nil {
		return "", err
	}
	check := func(tx pgx.Tx) error {
		if id == nil {
			if err := refuseIf(ctx, tx, CodeDuplicateCode, codeInUse, code); err != nil {
				return err
			}
		} else {
			current, err := one(ctx, tx, scanString, `SELECT code FROM public.derived_values WHERE id = $1::uuid`, *id)
			if err != nil {
				return err
			}
			if code != "" && code != current {
				return newError(CodeCodeLocked, "The code of a calculated value cannot change.")
			}
		}
		if err := checkUnit(ctx, tx, def.UnitID, true); err != nil {
			return err
		}
		for _, in := range inputs {
			if err := checkTarget(ctx, tx, in.AttributeID, attributeActive); err != nil {
				return err
			}
			if err := checkTarget(ctx, tx, in.InputDerivedID, derivedActive); err != nil {
				return err
			}
		}
		if id != nil {
			return checkNoCycle(ctx, tx, *id, inputs)
		}
		return nil
	}
	return scalar[string](ctx, r, userID, check,
		`SELECT app.dict_save_derived($1::uuid, $2::text, $3::int, $4::jsonb, $5::jsonb)::text`,
		id, nullable(code), expected, definition, list)
}

func scanString(row pgx.Row, s *string) error { return row.Scan(s) }

// SaveFormat creates a format when id is nil, else changes its name or active flag.
func (r *PGRepository) SaveFormat(ctx context.Context, userID string, id *string, in FormatInput) (string, error) {
	id, err := newOrExisting(id)
	if err != nil {
		return "", err
	}
	minCode := 0
	if id == nil {
		minCode = 1
	}
	if err := text("code", &in.Code, minCode, 32); err != nil {
		return "", err
	}
	if err := text("name", &in.Name, 1, 0); err != nil {
		return "", err
	}
	check := func(tx pgx.Tx) error {
		if id == nil {
			return refuseIf(ctx, tx, CodeDuplicateCode,
				`SELECT EXISTS (SELECT 1 FROM public.formats WHERE code = $1)`, in.Code)
		}
		current, err := one(ctx, tx, scanString, `SELECT code FROM public.formats WHERE id = $1::uuid`, *id)
		if err != nil {
			return err
		}
		if in.Code != "" && in.Code != current {
			return newError(CodeCodeLocked, "The code of a format cannot change.")
		}
		return nil
	}
	return scalar[string](ctx, r, userID, check,
		`SELECT app.dict_save_format($1::uuid, $2::text, $3::text, $4::boolean)::text`,
		id, nullable(in.Code), in.Name, in.Active)
}

// CreateFormatVersion adds a draft, optionally copied from another version.
func (r *PGRepository) CreateFormatVersion(ctx context.Context, userID, formatID, edition, category string, copyFrom *string) (string, error) {
	formatID, err := existingID(formatID)
	if err != nil {
		return "", err
	}
	if err := text("edition", &edition, 1, 32); err != nil {
		return "", err
	}
	if !ValidCategory(category) {
		return "", badRequest("category is not a college category")
	}
	if err := optionalUUID("copy_from", &copyFrom); err != nil {
		return "", err
	}
	check := func(tx pgx.Tx) error {
		if err := require(ctx, tx, CodeNotFound,
			`SELECT EXISTS (SELECT 1 FROM public.formats WHERE id = $1::uuid)`, formatID); err != nil {
			return err
		}
		if copyFrom != nil {
			return require(ctx, tx, CodeNotFound,
				`SELECT EXISTS (SELECT 1 FROM public.format_versions WHERE id = $1::uuid AND format_id = $2::uuid)`,
				*copyFrom, formatID)
		}
		return nil
	}
	return scalar[string](ctx, r, userID, check,
		`SELECT app.dict_create_format_version($1::uuid, $2::text, $3::text, $4::uuid)::text`,
		formatID, edition, category, copyFrom)
}

// checkDraft refuses a missing or no longer editable format version.
func checkDraft(ctx context.Context, tx pgx.Tx, versionID string) error {
	status, err := one(ctx, tx, scanString, `SELECT status FROM public.format_versions WHERE id = $1::uuid`, versionID)
	if err == nil && status != StatusDraft {
		return newError(CodeFormatVersionLocked, "")
	}
	return err
}

// checkNotRetired refuses a missing or retired format version.
func checkNotRetired(ctx context.Context, tx pgx.Tx, versionID string) error {
	status, err := one(ctx, tx, scanString, `SELECT status FROM public.format_versions WHERE id = $1::uuid`, versionID)
	if err == nil && status == StatusRetired {
		return newError(CodeFormatVersionLocked, "")
	}
	return err
}

// checkNodeIn refuses a node that does not belong to the format version.
func checkNodeIn(ctx context.Context, tx pgx.Tx, versionID string, nodeID *string, code string) error {
	if nodeID == nil {
		return nil
	}
	return require(ctx, tx, code,
		`SELECT EXISTS (SELECT 1 FROM public.framework_nodes WHERE id = $1::uuid AND format_version_id = $2::uuid)`,
		*nodeID, versionID)
}

// SaveNode creates a node of a draft when id is nil, else changes it.
func (r *PGRepository) SaveNode(ctx context.Context, userID, formatVersionID string, id *string, in NodeInput) (string, error) {
	formatVersionID, err := existingID(formatVersionID)
	if err != nil {
		return "", err
	}
	if id, err = newOrExisting(id); err != nil {
		return "", err
	}
	if err := in.validate(); err != nil {
		return "", err
	}
	payload, err := jsonArg(in)
	if err != nil {
		return "", err
	}
	check := func(tx pgx.Tx) error {
		if err := checkDraft(ctx, tx, formatVersionID); err != nil {
			return err
		}
		if err := checkNodeIn(ctx, tx, formatVersionID, id, CodeNotFound); err != nil {
			return err
		}
		if in.ParentID != nil {
			if err := require(ctx, tx, CodeInvalidTree, `SELECT EXISTS (SELECT 1 FROM public.framework_nodes
				WHERE id = $1::uuid AND format_version_id = $2::uuid AND level = $3::int)`,
				*in.ParentID, formatVersionID, in.Level-1); err != nil {
				return err
			}
		}
		// A node with children cannot move to another level.
		if id != nil {
			if err := refuseIf(ctx, tx, CodeInvalidTree, `SELECT EXISTS (SELECT 1 FROM public.framework_nodes
				WHERE parent_id = $1::uuid AND level <> $2::int)`, *id, in.Level+1); err != nil {
				return err
			}
		}
		return refuseIf(ctx, tx, CodeDuplicateCode, `SELECT EXISTS (SELECT 1 FROM public.framework_nodes
			WHERE format_version_id = $1::uuid AND code = $2 AND id IS DISTINCT FROM $3::uuid)`,
			formatVersionID, in.Code, id)
	}
	return scalar[string](ctx, r, userID, check,
		`SELECT app.dict_save_node($1::uuid, $2::uuid, $3::jsonb)::text`, formatVersionID, id, payload)
}

// DeleteDraftNode removes a node of a draft.
func (r *PGRepository) DeleteDraftNode(ctx context.Context, userID, id string) error {
	id, err := existingID(id)
	if err != nil {
		return err
	}
	check := func(tx pgx.Tx) error {
		versionID, err := one(ctx, tx, scanString,
			`SELECT format_version_id::text FROM public.framework_nodes WHERE id = $1::uuid`, id)
		if err != nil {
			return err
		}
		return checkDraft(ctx, tx, versionID)
	}
	return r.exec(ctx, userID, check, `SELECT app.dict_delete_draft_node($1::uuid)`, id)
}

// SaveMappings replaces the mapping list of a draft and returns its size.
func (r *PGRepository) SaveMappings(ctx context.Context, userID, formatVersionID string, mappings []MappingSpec) (int, error) {
	formatVersionID, err := existingID(formatVersionID)
	if err != nil {
		return 0, err
	}
	if mappings, err = validateMappings(mappings); err != nil {
		return 0, err
	}
	payload, err := jsonArg(mappings)
	if err != nil {
		return 0, err
	}
	check := func(tx pgx.Tx) error {
		if err := checkDraft(ctx, tx, formatVersionID); err != nil {
			return err
		}
		for _, m := range mappings {
			if m.AttributeID != nil {
				if err := require(ctx, tx, CodeNotFound,
					`SELECT EXISTS (SELECT 1 FROM public.attributes WHERE id = $1::uuid)`, *m.AttributeID); err != nil {
					return err
				}
			} else if err := require(ctx, tx, CodeNotFound,
				`SELECT EXISTS (SELECT 1 FROM public.derived_values WHERE id = $1::uuid)`, *m.DerivedValueID); err != nil {
				return err
			}
			if err := checkNodeIn(ctx, tx, formatVersionID, m.NodeID, CodeNotFound); err != nil {
				return err
			}
		}
		return nil
	}
	return scalar[int](ctx, r, userID, check,
		`SELECT app.dict_save_mappings($1::uuid, $2::jsonb)`, formatVersionID, payload)
}

// PublishFormatVersion freezes a version and optionally makes it current.
func (r *PGRepository) PublishFormatVersion(ctx context.Context, userID, id string, makeCurrent bool) error {
	id, err := existingID(id)
	if err != nil {
		return err
	}
	check := func(tx pgx.Tx) error { return checkNotRetired(ctx, tx, id) }
	return r.exec(ctx, userID, check,
		`SELECT app.dict_publish_format_version($1::uuid, $2::boolean)`, id, makeCurrent)
}

// RetireFormatVersion takes a version out of use.
func (r *PGRepository) RetireFormatVersion(ctx context.Context, userID, id string) error {
	id, err := existingID(id)
	if err != nil {
		return err
	}
	check := func(tx pgx.Tx) error { return requireFormatVersion(ctx, tx, true, id) }
	return r.exec(ctx, userID, check, `SELECT app.dict_retire_format_version($1::uuid)`, id)
}

// SaveFormula creates a formula when id is nil, else adds a version to it.
func (r *PGRepository) SaveFormula(ctx context.Context, userID, formatVersionID string, id *string, code string,
	expectedVersion int, def FormulaDefinition, parameters []ParameterSpec) (string, error) {
	formatVersionID, err := existingID(formatVersionID)
	if err != nil {
		return "", err
	}
	if id, err = newOrExisting(id); err != nil {
		return "", err
	}
	var expected *int
	if id == nil {
		if !ValidCode(code) {
			return "", newError(CodeInvalidCode, "")
		}
	} else {
		if expectedVersion < 1 || expectedVersion > math.MaxInt32 {
			return "", badRequest("expected_version_no is required")
		}
		expected = &expectedVersion
	}
	if err := def.validate(); err != nil {
		return "", err
	}
	if parameters, err = validateParameters(parameters); err != nil {
		return "", err
	}
	definition, err := jsonArg(def)
	if err != nil {
		return "", err
	}
	list, err := jsonArg(parameters)
	if err != nil {
		return "", err
	}
	check := func(tx pgx.Tx) error {
		if err := checkNotRetired(ctx, tx, formatVersionID); err != nil {
			return err
		}
		if id == nil {
			if err := refuseIf(ctx, tx, CodeDuplicateCode, `SELECT EXISTS (SELECT 1 FROM public.formulas
				WHERE format_version_id = $1::uuid AND code = $2)`, formatVersionID, code); err != nil {
				return err
			}
		} else {
			current, err := one(ctx, tx, scanString,
				`SELECT code FROM public.formulas WHERE id = $1::uuid AND format_version_id = $2::uuid`,
				*id, formatVersionID)
			if err != nil {
				return err
			}
			if code != "" && code != current {
				return newError(CodeCodeLocked, "The code of a formula cannot change.")
			}
		}
		if err := checkNodeIn(ctx, tx, formatVersionID, def.NodeID, CodeNotFound); err != nil {
			return err
		}
		for _, p := range parameters {
			if err := checkTarget(ctx, tx, p.AttributeID, attributeActive); err != nil {
				return err
			}
			if err := checkTarget(ctx, tx, p.DerivedValueID, derivedActive); err != nil {
				return err
			}
			if err := checkNodeIn(ctx, tx, formatVersionID, p.ScoreNodeID, CodeUnknownParameter); err != nil {
				return err
			}
		}
		return nil
	}
	return scalar[string](ctx, r, userID, check,
		`SELECT app.dict_save_formula($1::uuid, $2::uuid, $3::text, $4::int, $5::jsonb, $6::jsonb)::text`,
		formatVersionID, id, nullable(code), expected, definition, list)
}

// MapItem moves an attribute's link from its empty dictionary item to an existing item.
func (r *PGRepository) MapItem(ctx context.Context, userID, itemID, attributeID string) error {
	itemID, err := existingID(itemID)
	if err != nil {
		return err
	}
	if err := uuidValue("attribute_id", &attributeID); err != nil {
		return err
	}
	check := func(tx pgx.Tx) error { return checkMapping(ctx, tx, itemID, attributeID) }
	return r.exec(ctx, userID, check, `SELECT app.dict_map_item($1::uuid, $2::uuid)`, itemID, attributeID)
}

// checkMapping applies the carry-over rules in the order the database does.
func checkMapping(ctx context.Context, tx pgx.Tx, itemID, attributeID string) error {
	var attributeOn bool
	var attributeUnit string
	var current AttributeVersion
	err := tx.QueryRow(ctx, `
		SELECT a.active, u.code, v.value_type, v.min_value::float8, v.max_value::float8 FROM public.attributes a
		JOIN public.attribute_versions v ON v.attribute_id = a.id
		JOIN public.units u ON u.id = v.unit_id
		WHERE a.id = $1::uuid ORDER BY v.version_no DESC LIMIT 1`, attributeID).Scan(
		&attributeOn, &attributeUnit, &current.ValueType, &current.MinValue, &current.MaxValue)
	if errors.Is(err, pgx.ErrNoRows) {
		return newError(CodeNotFound, "")
	}
	if err != nil {
		return err
	}
	var linked *string
	var framework, unit string
	var active, frozen bool
	err = tx.QueryRow(ctx, `
		SELECT attribute_id::text, framework, lower(btrim(unit)), active, entries_frozen
		FROM public.data_items WHERE id = $1::uuid`, itemID).
		Scan(&linked, &framework, &unit, &active, &frozen)
	if errors.Is(err, pgx.ErrNoRows) {
		return newError(CodeNotFound, "")
	}
	if err != nil {
		return err
	}
	switch {
	case linked != nil && *linked == attributeID:
		return nil
	case linked != nil:
		return newError(CodeItemAlreadyLinked, "That item is already linked to an attribute.")
	case framework == "DICTIONARY":
		return badRequest("choose an existing item, not a dictionary item")
	case !active || !attributeOn:
		return newError(CodeItemInactive, "")
	case frozen || unit == "%" || unit == "percent" || unit == "ratio":
		return newError(CodeItemFrozen, "")
	}
	// An attribute whose item is in use is refused before the units are compared.
	if err := refuseIf(ctx, tx, CodeItemAlreadyLinked, `SELECT EXISTS (SELECT 1 FROM public.data_items
		WHERE attribute_id = $1::uuid
		  AND (framework <> 'DICTIONARY' OR jsonb_array_length(owners) > 0 OR jsonb_array_length(entries) > 0))`,
		attributeID); err != nil {
		return err
	}
	if unit != strings.ToLower(attributeUnit) {
		return newError(CodeUnitMismatch, "")
	}
	return checkEntryValues(ctx, tx, itemID, current)
}

func scanValue(row pgx.Row, v *string) error { return row.Scan(v) }

// checkEntryValues refuses an item holding a value that does not fit v. Rejected and ever
// verified entries are not looked at, so rejecting or correcting a value unblocks the mapping.
func checkEntryValues(ctx context.Context, tx pgx.Tx, itemID string, v AttributeVersion) error {
	values, err := collect(ctx, tx, scanValue, `
		SELECT COALESCE(e.j ->> 'value', '')
		FROM public.data_items i CROSS JOIN LATERAL jsonb_array_elements(i.entries) AS e (j)
		WHERE i.id = $1::uuid
			AND COALESCE(e.j ->> 'status', '') NOT IN ('rejected', 'verified')
			AND NOT COALESCE((e.j ->> 'was_verified')::boolean, false)`, itemID)
	if err != nil {
		return err
	}
	for _, value := range values {
		if CheckValue(v, value) != nil {
			return newError(CodeValuesDoNotFit, "")
		}
	}
	return nil
}
