package dictionary

import (
	"context"
	"encoding/base64"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

const (
	defaultListLimit = 50
	maxListLimit     = 200
)

// versionColumns reads an AttributeVersion from attribute_versions v joined to units u.
const versionColumns = `
	v.id::text, v.attribute_id::text, v.version_no, v.name, v.definition, v.group_id::text,
	v.unit_id::text, u.code, v.value_type, v.min_value::float8, v.max_value::float8, v.time_rule,
	v.source, v.evidence_required, v.not_confirmed_reason, v.change_note, v.created_by::text, v.created_at`

func versionDest(v *AttributeVersion) []any {
	return []any{&v.ID, &v.AttributeID, &v.VersionNo, &v.Name, &v.Definition, &v.GroupID,
		&v.UnitID, &v.UnitCode, &v.ValueType, &v.MinValue, &v.MaxValue, &v.TimeRule,
		&v.Source, &v.EvidenceRequired, &v.NotConfirmedReason, &v.ChangeNote, &v.CreatedBy, &v.CreatedAt}
}

// fromAttributes joins each attribute to its current version, unit and group.
const fromAttributes = `
	FROM public.attributes a
	JOIN LATERAL (
		SELECT av.* FROM public.attribute_versions av
		WHERE av.attribute_id = a.id ORDER BY av.version_no DESC LIMIT 1
	) v ON true
	JOIN public.units u ON u.id = v.unit_id
	JOIN public.attribute_groups g ON g.id = v.group_id`

const selectAttributes = `
	SELECT a.id::text, a.code, a.active, a.created_at, a.updated_at,
		u.id::text, u.code, u.derived_only, u.active,
		g.id::text, g.name, g.sort_order, g.active,` + versionColumns + fromAttributes

// ownScope limits an owner to the attributes assigned to them.
func ownScope(admin bool, column string) string {
	if admin {
		return "true"
	}
	return "app.dict_can_read_attribute(" + column + ")"
}

// heldBy matches attributes whose item has an unrevoked, not ended assignment for the user.
const heldBy = `EXISTS (
	SELECT 1 FROM public.data_items i
	JOIN app.v_assignments s ON s.item_id = i.id
	WHERE i.attribute_id = a.id AND s.user_id = $%d::uuid AND s.revoked_at IS NULL
	  AND (s.ends_on IS NULL OR s.ends_on >= app.today()))`

func scanAttribute(row pgx.Row, a *Attribute) error {
	dest := []any{&a.ID, &a.Code, &a.Active, &a.CreatedAt, &a.UpdatedAt,
		&a.Unit.ID, &a.Unit.Code, &a.Unit.DerivedOnly, &a.Unit.Active,
		&a.Group.ID, &a.Group.Name, &a.Group.SortOrder, &a.Group.Active}
	return row.Scan(append(dest, versionDest(&a.Version)...)...)
}

// AttributeByCode returns one attribute by its code.
func (r *PGRepository) AttributeByCode(ctx context.Context, userID, code string) (Attribute, error) {
	if !ValidCode(code) {
		return Attribute{}, newError(CodeInvalidCode, "")
	}
	var out Attribute
	err := r.asReader(ctx, userID, func(tx pgx.Tx, admin bool) (err error) {
		out, err = one(ctx, tx, scanAttribute,
			selectAttributes+` WHERE a.code = $1 AND `+ownScope(admin, "a.id"), code)
		return err
	})
	return out, err
}

// AttributeByID returns one attribute by its id.
func (r *PGRepository) AttributeByID(ctx context.Context, userID, id string) (Attribute, error) {
	var out Attribute
	err := r.asReader(ctx, userID, func(tx pgx.Tx, admin bool) (err error) {
		if !db.IsValidUUID(id) {
			return newError(CodeNotFound, "")
		}
		out, err = one(ctx, tx, scanAttribute,
			selectAttributes+` WHERE a.id = $1::uuid AND `+ownScope(admin, "a.id"), id)
		return err
	})
	return out, err
}

func scanVersion(row pgx.Row, v *AttributeVersion) error {
	return row.Scan(versionDest(v)...)
}

const selectVersions = `SELECT ` + versionColumns + `
	FROM public.attribute_versions v
	JOIN public.units u ON u.id = v.unit_id`

// AttributeVersions returns every definition of an attribute, newest first.
func (r *PGRepository) AttributeVersions(ctx context.Context, userID, attributeID string) ([]AttributeVersion, error) {
	var out []AttributeVersion
	err := r.asReader(ctx, userID, func(tx pgx.Tx, admin bool) (err error) {
		if !db.IsValidUUID(attributeID) {
			return newError(CodeNotFound, "")
		}
		out, err = collect(ctx, tx, scanVersion,
			selectVersions+` WHERE v.attribute_id = $1::uuid AND `+ownScope(admin, "v.attribute_id")+
				` ORDER BY v.version_no DESC`, attributeID)
		if err == nil && len(out) == 0 {
			return newError(CodeNotFound, "")
		}
		return err
	})
	return out, err
}

// AttributeVersion returns one definition by its id.
func (r *PGRepository) AttributeVersion(ctx context.Context, userID, versionID string) (AttributeVersion, error) {
	var out AttributeVersion
	err := r.asReader(ctx, userID, func(tx pgx.Tx, admin bool) (err error) {
		if !db.IsValidUUID(versionID) {
			return newError(CodeNotFound, "")
		}
		out, err = one(ctx, tx, scanVersion,
			selectVersions+` WHERE v.id = $1::uuid AND `+ownScope(admin, "v.attribute_id"), versionID)
		return err
	})
	return out, err
}

// ListAttributes returns a page of attributes ordered by code.
func (r *PGRepository) ListAttributes(ctx context.Context, userID string, f AttributeFilter) (AttributePage, error) {
	limit := f.Limit
	switch {
	case limit <= 0:
		limit = defaultListLimit
	case limit > maxListLimit:
		limit = maxListLimit
	}
	for _, id := range []string{f.GroupID, f.FormatVersionID, f.OwnerID} {
		if id != "" && !db.IsValidUUID(id) {
			return AttributePage{}, badRequest("a filter id is not valid")
		}
	}
	after := ""
	if f.Cursor != "" {
		raw, err := base64.RawURLEncoding.DecodeString(f.Cursor)
		if err != nil || !ValidCode(string(raw)) {
			return AttributePage{}, badRequest("cursor is not valid")
		}
		after = string(raw)
	}

	var page AttributePage
	err := r.asReader(ctx, userID, func(tx pgx.Tx, admin bool) error {
		if !admin && f.OwnerID != "" && !strings.EqualFold(f.OwnerID, userID) {
			return newError(CodeForbidden, "You are not allowed to do this.")
		}
		conds := []string{ownScope(admin, "a.id")}
		var args []any
		add := func(format string, value any) {
			args = append(args, value)
			conds = append(conds, fmt.Sprintf(format, len(args)))
		}
		if q := strings.TrimSpace(f.Query); q != "" {
			pattern := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q) + "%"
			add("(a.code ILIKE $%[1]d OR v.name ILIKE $%[1]d)", pattern)
		}
		if f.GroupID != "" {
			add("v.group_id = $%d::uuid", f.GroupID)
		}
		if f.FormatVersionID != "" {
			draftScope := ""
			if !admin {
				draftScope = ` AND fv.status <> 'draft'`
			}
			add(`EXISTS (SELECT 1 FROM public.format_mappings m
				JOIN public.format_versions fv ON fv.id = m.format_version_id
				WHERE m.attribute_id = a.id AND m.format_version_id = $%d::uuid`+draftScope+`)`, f.FormatVersionID)
		}
		if f.OwnerID != "" {
			add(heldBy, f.OwnerID)
		}
		if f.Active != nil {
			add("a.active = $%d", *f.Active)
		}

		if err := tx.QueryRow(ctx, `SELECT count(*)`+fromAttributes+` WHERE `+strings.Join(conds, " AND "), args...).
			Scan(&page.Total); err != nil {
			return err
		}
		if after != "" {
			add(`a.code COLLATE "C" > $%d`, after)
		}
		args = append(args, limit+1)
		items, err := collect(ctx, tx, scanAttribute, selectAttributes+` WHERE `+strings.Join(conds, " AND ")+
			fmt.Sprintf(` ORDER BY a.code COLLATE "C" LIMIT $%d`, len(args)), args...)
		if err != nil {
			return err
		}
		if len(items) > limit {
			items = items[:limit]
			page.NextCursor = base64.RawURLEncoding.EncodeToString([]byte(items[limit-1].Code))
		}
		page.Items = items
		return nil
	})
	if err != nil {
		return AttributePage{}, err
	}
	return page, nil
}

// AttributesByFormat returns the attributes a format version maps, with their codes and nodes.
func (r *PGRepository) AttributesByFormat(ctx context.Context, userID, formatVersionID string) ([]MappedAttribute, error) {
	out := []MappedAttribute{}
	err := r.asReader(ctx, userID, func(tx pgx.Tx, admin bool) error {
		if err := requireFormatVersion(ctx, tx, admin, formatVersionID); err != nil {
			return err
		}
		mappings, err := queryMappings(ctx, tx, admin, formatVersionID)
		if err != nil {
			return err
		}
		attributes, err := collect(ctx, tx, scanAttribute, selectAttributes+`
			WHERE `+ownScope(admin, "a.id")+` AND EXISTS (SELECT 1 FROM public.format_mappings m
				WHERE m.attribute_id = a.id AND m.format_version_id = $1::uuid)`, formatVersionID)
		if err != nil {
			return err
		}
		nodes, err := queryNodes(ctx, tx, formatVersionID)
		if err != nil {
			return err
		}
		byID := make(map[string]Attribute, len(attributes))
		for _, a := range attributes {
			byID[a.ID] = a
		}
		nodeByID := make(map[string]Node, len(nodes))
		for _, n := range nodes {
			nodeByID[n.ID] = n
		}
		for _, m := range mappings {
			if m.AttributeID == nil {
				continue
			}
			a, ok := byID[*m.AttributeID]
			if !ok {
				continue
			}
			mapped := MappedAttribute{Attribute: a, Code: m.Code}
			if m.NodeID != nil {
				if n, ok := nodeByID[*m.NodeID]; ok {
					mapped.Node = &n
				}
			}
			out = append(out, mapped)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// AttributesHeldBy returns the attributes assigned to ownerID; an owner may only ask for themselves.
func (r *PGRepository) AttributesHeldBy(ctx context.Context, userID, ownerID string) ([]Attribute, error) {
	var out []Attribute
	err := r.asReader(ctx, userID, func(tx pgx.Tx, admin bool) (err error) {
		if !admin && !strings.EqualFold(userID, ownerID) {
			return newError(CodeForbidden, "You are not allowed to do this.")
		}
		if !db.IsValidUUID(ownerID) {
			return badRequest("the owner id is not valid")
		}
		out, err = collect(ctx, tx, scanAttribute, selectAttributes+
			` WHERE `+ownScope(admin, "a.id")+` AND `+fmt.Sprintf(heldBy, 1)+` ORDER BY a.code COLLATE "C"`, ownerID)
		return err
	})
	return out, err
}

func scanUsage(row pgx.Row, u *Usage) error {
	return row.Scan(&u.Kind, &u.ID, &u.Name, &u.FormatLabel)
}

// UsedIn lists where an attribute is used.
func (r *PGRepository) UsedIn(ctx context.Context, userID, attributeID string) ([]Usage, error) {
	var out []Usage
	err := r.asReader(ctx, userID, func(tx pgx.Tx, admin bool) (err error) {
		if !db.IsValidUUID(attributeID) {
			return newError(CodeNotFound, "")
		}
		if err := require(ctx, tx, CodeNotFound, `SELECT EXISTS (SELECT 1 FROM public.attributes a
			WHERE a.id = $1::uuid AND `+ownScope(admin, "a.id")+`)`, attributeID); err != nil {
			return err
		}
		out, err = collect(ctx, tx, scanUsage,
			`SELECT kind, id::text, name, COALESCE(format_label, '') FROM app.dict_used_in($1::uuid)`, attributeID)
		return err
	})
	return out, err
}
