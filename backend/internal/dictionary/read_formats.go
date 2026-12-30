package dictionary

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

func scanUnit(row pgx.Row, u *Unit) error {
	return row.Scan(&u.ID, &u.Code, &u.DerivedOnly, &u.Active)
}

// Units returns every unit.
func (r *PGRepository) Units(ctx context.Context, userID string) ([]Unit, error) {
	var out []Unit
	err := r.asReader(ctx, userID, func(tx pgx.Tx, _ bool) (err error) {
		out, err = collect(ctx, tx, scanUnit,
			`SELECT id::text, code, derived_only, active FROM public.units ORDER BY derived_only, lower(code), id`)
		return err
	})
	return out, err
}

func scanGroup(row pgx.Row, g *Group) error {
	return row.Scan(&g.ID, &g.Name, &g.SortOrder, &g.Active)
}

// Groups returns every attribute group.
func (r *PGRepository) Groups(ctx context.Context, userID string) ([]Group, error) {
	var out []Group
	err := r.asReader(ctx, userID, func(tx pgx.Tx, _ bool) (err error) {
		out, err = collect(ctx, tx, scanGroup,
			`SELECT id::text, name, sort_order, active FROM public.attribute_groups ORDER BY sort_order, name`)
		return err
	})
	return out, err
}

const selectFormatVersions = `
	SELECT v.id::text, v.format_id::text, f.code, f.name, v.edition, v.college_category, v.revision,
		v.status, v.is_current, v.copied_from::text, v.published_at, v.created_at
	FROM public.format_versions v
	JOIN public.formats f ON f.id = v.format_id`

const orderFormatVersions = ` ORDER BY f.code, v.edition DESC, v.college_category, v.revision DESC`

func scanFormatVersion(row pgx.Row, v *FormatVersion) error {
	return row.Scan(&v.ID, &v.FormatID, &v.FormatCode, &v.FormatName, &v.Edition, &v.CollegeCategory,
		&v.Revision, &v.Status, &v.IsCurrent, &v.CopiedFrom, &v.PublishedAt, &v.CreatedAt)
}

func scanFormat(row pgx.Row, f *Format) error {
	return row.Scan(&f.ID, &f.Code, &f.Name, &f.Active)
}

// Formats returns every format with its versions.
func (r *PGRepository) Formats(ctx context.Context, userID string) ([]Format, error) {
	var out []Format
	err := r.asReader(ctx, userID, func(tx pgx.Tx, admin bool) error {
		formats, err := collect(ctx, tx, scanFormat,
			`SELECT id::text, code, name, active FROM public.formats ORDER BY code`)
		if err != nil {
			return err
		}
		versions, err := collect(ctx, tx, scanFormatVersion, selectFormatVersions+
			` WHERE ($1::boolean OR v.status <> 'draft')`+orderFormatVersions, admin)
		if err != nil {
			return err
		}
		for i := range formats {
			formats[i].Versions = []FormatVersion{}
			for _, v := range versions {
				if v.FormatID == formats[i].ID {
					formats[i].Versions = append(formats[i].Versions, v)
				}
			}
		}
		out = formats
		return nil
	})
	return out, err
}

// ActiveFormatVersions returns the current published versions for the college's category.
func (r *PGRepository) ActiveFormatVersions(ctx context.Context, userID string) ([]FormatVersion, error) {
	var out []FormatVersion
	err := r.asReader(ctx, userID, func(tx pgx.Tx, _ bool) (err error) {
		out, err = collect(ctx, tx, scanFormatVersion, selectFormatVersions+`
			WHERE v.status = 'published' AND v.is_current AND f.active
			  AND v.college_category = (SELECT c.category FROM public.college_profile c)`+orderFormatVersions)
		return err
	})
	return out, err
}

// requireFormatVersion reports a missing version, or a draft asked for by an owner, as not_found.
func requireFormatVersion(ctx context.Context, tx pgx.Tx, admin bool, id string) error {
	if !db.IsValidUUID(id) {
		return newError(CodeNotFound, "")
	}
	return require(ctx, tx, CodeNotFound,
		`SELECT EXISTS (SELECT 1 FROM public.format_versions WHERE id = $1::uuid AND ($2::boolean OR status <> 'draft'))`,
		id, admin)
}

func scanNode(row pgx.Row, n *Node) error {
	return row.Scan(&n.ID, &n.FormatVersionID, &n.ParentID, &n.Level, &n.Code, &n.Title,
		&n.Marks, &n.Weight, &n.MetricType, &n.SortOrder, &n.NotConfirmedReason)
}

func queryNodes(ctx context.Context, tx pgx.Tx, formatVersionID string) ([]Node, error) {
	return collect(ctx, tx, scanNode, `
		SELECT id::text, format_version_id::text, parent_id::text, level, code, title,
			marks::float8, weight::float8, metric_type, sort_order, not_confirmed_reason
		FROM public.framework_nodes WHERE format_version_id = $1::uuid
		ORDER BY level, sort_order, code`, formatVersionID)
}

func scanMapping(row pgx.Row, m *Mapping) error {
	return row.Scan(&m.ID, &m.FormatVersionID, &m.AttributeID, &m.DerivedValueID, &m.NodeID, &m.Code, &m.Note)
}

// queryMappings limits an owner to mappings of their assigned attributes.
func queryMappings(ctx context.Context, tx pgx.Tx, admin bool, formatVersionID string) ([]Mapping, error) {
	scope := "true"
	if !admin {
		scope = "attribute_id IS NOT NULL AND app.dict_can_read_attribute(attribute_id)"
	}
	return collect(ctx, tx, scanMapping, `
		SELECT id::text, format_version_id::text, attribute_id::text, derived_value_id::text,
			node_id::text, code, note
		FROM public.format_mappings WHERE format_version_id = $1::uuid AND `+scope+`
		ORDER BY code, created_at, id`, formatVersionID)
}

// Mappings returns the mappings of a format version.
func (r *PGRepository) Mappings(ctx context.Context, userID, formatVersionID string) ([]Mapping, error) {
	var out []Mapping
	err := r.asReader(ctx, userID, func(tx pgx.Tx, admin bool) (err error) {
		if err := requireFormatVersion(ctx, tx, admin, formatVersionID); err != nil {
			return err
		}
		out, err = queryMappings(ctx, tx, admin, formatVersionID)
		return err
	})
	return out, err
}

// FrameworkTree returns the top level nodes with their descendants.
func (r *PGRepository) FrameworkTree(ctx context.Context, userID, formatVersionID string) ([]Node, error) {
	var out []Node
	err := r.asReader(ctx, userID, func(tx pgx.Tx, admin bool) error {
		if err := requireFormatVersion(ctx, tx, admin, formatVersionID); err != nil {
			return err
		}
		nodes, err := queryNodes(ctx, tx, formatVersionID)
		if err != nil {
			return err
		}
		if !admin {
			mappings, err := queryMappings(ctx, tx, false, formatVersionID)
			if err != nil {
				return err
			}
			nodes = withAncestors(nodes, mappings)
		}
		out = buildTree(nodes)
		return nil
	})
	return out, err
}

// withAncestors keeps the mapped nodes and everything above them.
func withAncestors(nodes []Node, mappings []Mapping) []Node {
	parents := make(map[string]*string, len(nodes))
	for _, n := range nodes {
		parents[n.ID] = n.ParentID
	}
	keep := map[string]bool{}
	for _, m := range mappings {
		for id := m.NodeID; id != nil && !keep[*id]; id = parents[*id] {
			keep[*id] = true
		}
	}
	out := []Node{}
	for _, n := range nodes {
		if keep[n.ID] {
			out = append(out, n)
		}
	}
	return out
}

// buildTree nests nodes under their parents, keeping their order.
func buildTree(nodes []Node) []Node {
	children := map[string][]Node{}
	for _, n := range nodes {
		parent := ""
		if n.ParentID != nil {
			parent = *n.ParentID
		}
		children[parent] = append(children[parent], n)
	}
	var build func(string) []Node
	build = func(parent string) []Node {
		list := children[parent]
		for i := range list {
			list[i].Children = build(list[i].ID)
		}
		return list
	}
	if roots := build(""); roots != nil {
		return roots
	}
	return []Node{}
}

// CollegeProfile returns the college record, or a zero value when none has been saved.
func (r *PGRepository) CollegeProfile(ctx context.Context, userID string) (CollegeProfile, error) {
	var p CollegeProfile
	err := r.asReader(ctx, userID, func(tx pgx.Tx, _ bool) error {
		err := tx.QueryRow(ctx, `
			SELECT name, aishe_code, address, category, updated_at, updated_by::text
			FROM public.college_profile`).
			Scan(&p.Name, &p.AisheCode, &p.Address, &p.Category, &p.UpdatedAt, &p.UpdatedBy)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return err
	})
	return p, err
}
