package dictionary

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// These tests run when TEST_PG_ADMIN_URL names a local superuser connection. They create their
// own database, apply the real scripts and drop it again.

type pgEnv struct {
	t      *testing.T
	sql    *pgx.Conn
	runner *db.PoolRunner
	repo   *PGRepository
	admin  string
}

func newPGEnv(t *testing.T) *pgEnv {
	t.Helper()
	adminURL := os.Getenv("TEST_PG_ADMIN_URL")
	if adminURL == "" {
		t.Skip("TEST_PG_ADMIN_URL is not set")
	}
	u, err := url.Parse(adminURL)
	if err != nil || (u.Hostname() != "localhost" && u.Hostname() != "127.0.0.1") {
		t.Fatal("TEST_PG_ADMIN_URL must point at localhost")
	}
	ctx := context.Background()
	root, err := pgx.Connect(ctx, adminURL)
	if err != nil {
		t.Fatal(err)
	}
	name := fmt.Sprintf("acadiq_dict_test_%d", os.Getpid())
	if _, err := root.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = root.Exec(ctx, "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)")
		_ = root.Close(ctx)
	})
	u.Path = "/" + name
	conn, err := pgx.Connect(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close(ctx) })
	for _, file := range []string{"tests/01_stub_auth.sql", "module1.sql", "module1_rules.sql", "module2.sql"} {
		b, err := os.ReadFile(filepath.Join("..", "..", "..", "db", file))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := conn.PgConn().Exec(ctx, string(b)).ReadAll(); err != nil {
			t.Fatalf("%s: %v", file, err)
		}
	}
	appURL := *u
	appURL.User = url.User("ssdf_app")
	pool, err := db.NewPool(ctx, appURL.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	runner := db.NewPoolRunner(pool, 0)
	e := &pgEnv{t: t, sql: conn, runner: runner, repo: NewPGRepository(runner)}
	e.admin = e.text(`INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), 'admin@example.test') RETURNING id::text`)
	e.exec(`SELECT app.bootstrap_first_admin($1::uuid, 'Admin', 'admin@example.test')`, e.admin)
	e.exec(`UPDATE public.users SET must_change_password = false WHERE id = $1`, e.admin)
	return e
}

func (e *pgEnv) exec(q string, args ...any) {
	e.t.Helper()
	if _, err := e.sql.Exec(context.Background(), q, args...); err != nil {
		e.t.Fatalf("%s: %v", q, err)
	}
}

func (e *pgEnv) text(q string, args ...any) string {
	e.t.Helper()
	var s string
	if err := e.sql.QueryRow(context.Background(), q, args...).Scan(&s); err != nil {
		e.t.Fatalf("%s: %v", q, err)
	}
	return s
}

func (e *pgEnv) owner(email string) string {
	e.t.Helper()
	id := e.text(`INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), $1) RETURNING id::text`, email)
	e.exec(`INSERT INTO public.users (id, full_name, email, is_admin, active, must_change_password, invite_status)
		VALUES ($1::text::uuid, 'Owner', $2, false, true, false, 'accepted')`, id, email)
	return id
}

func (e *pgEnv) assign(attributeID, userID string) {
	e.t.Helper()
	e.exec(`UPDATE public.data_items SET owners = owners || jsonb_build_array(
		app.new_assignment($2::text::uuid, 'owner', app.today(), NULL)) WHERE attribute_id = $1::text::uuid`, attributeID, userID)
}

func want(t *testing.T, err error, code string) {
	t.Helper()
	if got := codeOf(err); got != code {
		t.Errorf("got %q, want %q (%v)", got, code, err)
	}
}

func ok[T any](t *testing.T, v T, err error) T {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func (e *pgEnv) def(unit string) AttributeDefinition {
	d := definition()
	d.UnitID = e.text(`SELECT id::text FROM public.units WHERE code = $1`, unit)
	d.GroupID = e.text(`SELECT id::text FROM public.attribute_groups WHERE name = 'Students'`)
	return d
}

func TestRepository(t *testing.T) {
	e := newPGEnv(t)
	ctx := context.Background()
	r, admin := e.repo, e.admin
	ann, ben := e.owner("ann@example.test"), e.owner("ben@example.test")

	// Attributes.
	_, err := r.CreateAttribute(ctx, admin, "bad", e.def("count"))
	want(t, err, CodeInvalidCode)
	_, err = r.CreateAttribute(ctx, admin, "STU_PCT", e.def("percent"))
	want(t, err, CodeUnitNotAllowed)
	d := e.def("count")
	d.GroupID = uid
	_, err = r.CreateAttribute(ctx, admin, "STU_GRP", d)
	want(t, err, CodeBadRequest)
	v, err := r.CreateAttribute(ctx, admin, "STU_TOTAL", e.def("count"))
	a1 := ok(t, v, err)
	v, err = r.CreateAttribute(ctx, admin, "STU_OTHER", e.def("count"))
	a2 := ok(t, v, err)
	_, err = r.CreateAttribute(ctx, admin, "STU_TOTAL", e.def("count"))
	want(t, err, CodeDuplicateCode)
	if got := e.text(`SELECT framework || '|' || code || '|' || jsonb_array_length(owners) FROM public.data_items WHERE attribute_id = $1`, a1); got != "DICTIONARY|STU_TOTAL|0" {
		t.Errorf("item = %s", got)
	}

	next := e.def("hours")
	next.Name = "All students"
	_, err = r.AddAttributeVersion(ctx, admin, a1, 2, next)
	want(t, err, CodeVersionConflict)
	_, err = r.AddAttributeVersion(ctx, admin, a1, 0, next)
	want(t, err, CodeBadRequest)
	_, err = r.AddAttributeVersion(ctx, admin, uid, 1, next)
	want(t, err, CodeNotFound)
	n, err := r.AddAttributeVersion(ctx, admin, a1, 1, next)
	if ok(t, n, err) != 2 {
		t.Errorf("version %d", n)
	}
	if got := e.text(`SELECT title || '|' || unit FROM public.data_items WHERE attribute_id = $1`, a1); got != "All students|hours" {
		t.Errorf("item = %s", got)
	}
	versions, err := r.AttributeVersions(ctx, admin, a1)
	if ok(t, versions, err); len(versions) != 2 || versions[0].VersionNo != 2 || versions[1].Name != "Students" {
		t.Errorf("versions = %+v", versions)
	}

	// Units.
	hours := e.def("hours").UnitID
	_, err = r.SaveUnit(ctx, admin, &hours, UnitInput{Code: "hrs", Active: true})
	want(t, err, CodeCodeLocked)
	_, err = r.SaveUnit(ctx, admin, nil, UnitInput{Code: "hours", Active: true})
	want(t, err, CodeDuplicateCode)

	// Derived values.
	input := func(symbol string, attr, derived *string) DerivedInputSpec {
		return DerivedInputSpec{Symbol: symbol, AttributeID: attr, InputDerivedID: derived, TimeRule: TimeRuleCurrent}
	}
	dd := DerivedDefinition{Name: "Ratio", FormulaText: "x", UnitID: e.def("ratio").UnitID, TimeRule: TimeRuleCurrent}
	v, err = r.SaveDerived(ctx, admin, nil, "DER_ONE", 0, dd, []DerivedInputSpec{input("x", &a1, nil)})
	d1 := ok(t, v, err)
	v, err = r.SaveDerived(ctx, admin, nil, "DER_TWO", 0, dd, []DerivedInputSpec{input("y", nil, &d1)})
	d2 := ok(t, v, err)
	_, err = r.SaveDerived(ctx, admin, &d1, "", 1, dd, []DerivedInputSpec{input("z", nil, &d2)})
	want(t, err, CodeCircularDependency)
	_, err = r.SaveDerived(ctx, admin, &d1, "", 1, dd, []DerivedInputSpec{input("z", nil, &d1)})
	want(t, err, CodeCircularDependency)
	missing := uid
	_, err = r.SaveDerived(ctx, admin, &d1, "", 1, dd, []DerivedInputSpec{input("z", &missing, nil)})
	want(t, err, CodeUnknownParameter)
	_, err = r.SaveDerived(ctx, admin, &d1, "DER_NEW", 1, dd, nil)
	want(t, err, CodeCodeLocked)
	_, err = r.SaveDerived(ctx, admin, &d1, "", 9, dd, nil)
	want(t, err, CodeVersionConflict)
	_, err = r.SaveDerived(ctx, admin, nil, "DER_ONE", 0, dd, nil)
	want(t, err, CodeDuplicateCode)
	want(t, r.SetAttributeActive(ctx, admin, a2, false), "")
	_, err = r.SaveDerived(ctx, admin, nil, "DER_OFF", 0, dd, []DerivedInputSpec{input("x", &a2, nil)})
	want(t, err, CodeInactiveParameter)
	want(t, r.SetAttributeActive(ctx, admin, a2, true), "")
	want(t, r.SetAttributeActive(ctx, admin, uid, true), CodeNotFound)
	got, err := r.DerivedByCode(ctx, admin, "DER_TWO")
	if ok(t, got, err); len(got.Version.Inputs) != 1 || got.Version.Inputs[0].Code != "DER_ONE" {
		t.Errorf("derived = %+v", got)
	}

	// Formats, tree, mappings, publishing.
	v, err = r.SaveFormat(ctx, admin, nil, FormatInput{Code: "TEST", Name: "Test", Active: true})
	format := ok(t, v, err)
	_, err = r.SaveFormat(ctx, admin, &format, FormatInput{Code: "OTHER", Name: "Test"})
	want(t, err, CodeCodeLocked)
	v, err = r.CreateFormatVersion(ctx, admin, format, "2025", CategoryUniversity, nil)
	fv := ok(t, v, err)
	v, err = r.SaveNode(ctx, admin, fv, nil, NodeInput{Level: 1, Code: "C1", Title: "c", Marks: num(100), Weight: num(0.3)})
	c1 := ok(t, v, err)
	v, err = r.SaveNode(ctx, admin, fv, nil, NodeInput{Level: 2, ParentID: &c1, Code: "K1", Title: "k", Marks: num(50)})
	k1 := ok(t, v, err)
	v, err = r.SaveNode(ctx, admin, fv, nil, NodeInput{Level: 2, ParentID: &c1, Code: "K2", Title: "k", Marks: num(50)})
	k2 := ok(t, v, err)
	_, err = r.SaveNode(ctx, admin, fv, nil, NodeInput{Level: 3, ParentID: &c1, Code: "M", Title: "m", MetricType: str("quantitative")})
	want(t, err, CodeInvalidTree)
	_, err = r.SaveNode(ctx, admin, fv, nil, NodeInput{Level: 1, Code: "C1", Title: "c", Marks: num(1)})
	want(t, err, CodeDuplicateCode)
	_, err = r.SaveMappings(ctx, admin, fv, []MappingSpec{{AttributeID: &a1, NodeID: &k1, Code: "1.1"}, {AttributeID: &a2, NodeID: &k2, Code: "1.2"}})
	want(t, err, "")
	formula := FormulaDefinition{Name: "Score", ResultLabel: "S", FormulaText: "x+y"}
	params := []ParameterSpec{{Symbol: "x", AttributeID: &a1, TimeRule: TimeRuleCurrent}, {Symbol: "y", ScoreNodeID: &c1, TimeRule: TimeRuleCurrent}}
	v, err = r.SaveFormula(ctx, admin, fv, nil, "F_ONE", 0, formula, params)
	f1 := ok(t, v, err)
	v, err = r.CreateFormatVersion(ctx, admin, format, "2026", CategoryUniversity, nil)
	other := ok(t, v, err)
	_, err = r.SaveFormula(ctx, admin, other, nil, "F_TWO", 0, formula, params[1:])
	want(t, err, CodeUnknownParameter)
	want(t, r.PublishFormatVersion(ctx, admin, fv, true), "")
	_, err = r.SaveNode(ctx, admin, fv, &k1, NodeInput{Level: 2, ParentID: &c1, Code: "K1", Title: "new", Marks: num(1)})
	want(t, err, CodeFormatVersionLocked)
	want(t, r.DeleteDraftNode(ctx, admin, k1), CodeFormatVersionLocked)
	_, err = r.SaveMappings(ctx, admin, fv, nil)
	want(t, err, CodeFormatVersionLocked)
	_, err = r.SaveFormula(ctx, admin, fv, &f1, "", 1, formula, params)
	want(t, err, "")
	v, err = r.CreateFormatVersion(ctx, admin, format, "2025", CategoryUniversity, &fv)
	copyID := ok(t, v, err)
	formulas, err := r.FormulasByFormat(ctx, admin, copyID)
	if ok(t, formulas, err); len(formulas) != 1 || len(formulas[0].Version.Parameters) != 2 ||
		*formulas[0].Version.Parameters[1].ScoreNodeID == c1 {
		t.Errorf("copied formulas = %+v", formulas)
	}
	active, err := r.ActiveFormatVersions(ctx, admin)
	if ok(t, active, err); len(active) != 0 {
		t.Errorf("no category, but active = %+v", active)
	}
	want(t, r.SaveCollegeProfile(ctx, admin, CollegeProfileInput{Name: "Test College", Category: str("university")}), "")
	want(t, r.SaveCollegeProfile(ctx, admin, CollegeProfileInput{Name: "x"}), CodeBadRequest)
	want(t, r.SaveCollegeProfile(ctx, admin, CollegeProfileInput{Name: "Test College", Category: str("school")}), CodeBadRequest)
	active, err = r.ActiveFormatVersions(ctx, admin)
	if ok(t, active, err); len(active) != 1 || active[0].ID != fv {
		t.Errorf("active = %+v", active)
	}

	// Owner scope.
	e.assign(a1, ann)
	page, err := r.ListAttributes(ctx, ann, AttributeFilter{})
	if ok(t, page, err); page.Total != 1 || len(page.Items) != 1 || page.Items[0].ID != a1 {
		t.Errorf("owner list = %+v", page)
	}
	page, err = r.ListAttributes(ctx, ben, AttributeFilter{})
	if ok(t, page, err); page.Total != 0 {
		t.Errorf("unassigned owner list = %+v", page)
	}
	page, err = r.ListAttributes(ctx, admin, AttributeFilter{Limit: 1})
	if ok(t, page, err); page.Total != 2 || page.NextCursor == "" || page.Items[0].Code != "STU_OTHER" {
		t.Errorf("admin page = %+v", page)
	}
	page, err = r.ListAttributes(ctx, admin, AttributeFilter{Limit: 1, Cursor: page.NextCursor})
	if ok(t, page, err); len(page.Items) != 1 || page.Items[0].Code != "STU_TOTAL" || page.NextCursor != "" {
		t.Errorf("second page = %+v", page)
	}
	page, err = r.ListAttributes(ctx, admin, AttributeFilter{Query: "%"})
	if ok(t, page, err); page.Total != 0 {
		t.Errorf("%% matched %d", page.Total)
	}
	_, err = r.ListAttributes(ctx, ann, AttributeFilter{OwnerID: ben})
	want(t, err, CodeForbidden)
	_, err = r.AttributesHeldBy(ctx, ann, ben)
	want(t, err, CodeForbidden)
	held, err := r.AttributesHeldBy(ctx, ann, ann)
	if ok(t, held, err); len(held) != 1 {
		t.Errorf("held = %+v", held)
	}
	_, err = r.AttributeByID(ctx, ann, a2)
	want(t, err, CodeNotFound)
	_, err = r.AttributeByCode(ctx, ann, "STU_OTHER")
	want(t, err, CodeNotFound)
	_, err = r.AttributeVersions(ctx, ann, a2)
	want(t, err, CodeNotFound)
	_, err = r.AttributeVersion(ctx, ann, e.text(`SELECT id::text FROM public.attribute_versions WHERE attribute_id = $1`, a2))
	want(t, err, CodeNotFound)
	_, err = r.UsedIn(ctx, ann, a2)
	want(t, err, CodeNotFound)
	used, err := r.UsedIn(ctx, ann, a1)
	if ok(t, used, err); len(used) < 3 {
		t.Errorf("used in = %+v", used)
	}
	tree, err := r.FrameworkTree(ctx, ann, fv)
	if ok(t, tree, err); len(tree) != 1 || len(tree[0].Children) != 1 || tree[0].Children[0].Code != "K1" {
		t.Errorf("owner tree = %+v", tree)
	}
	maps, err := r.Mappings(ctx, ann, fv)
	if ok(t, maps, err); len(maps) != 1 || *maps[0].AttributeID != a1 {
		t.Errorf("owner mappings = %+v", maps)
	}
	byFormat, err := r.AttributesByFormat(ctx, ann, fv)
	if ok(t, byFormat, err); len(byFormat) != 1 || byFormat[0].Code != "1.1" || byFormat[0].Node == nil {
		t.Errorf("owner by format = %+v", byFormat)
	}

	// Row-level security holds without the application's own filter.
	err = e.runner.WithUserTx(ctx, ann, func(tx pgx.Tx) error {
		for q, n := range map[string]int{
			`SELECT count(*) FROM public.attributes`: 1, `SELECT count(*) FROM public.attribute_versions`: 2,
			`SELECT count(*) FROM public.derived_values`: 0, `SELECT count(*) FROM public.formulas`: 0,
			`SELECT count(*) FROM public.formula_parameters`: 0,
			// Only the published version: the mapped node and its parent, not the draft copy.
			`SELECT count(*) FROM public.framework_nodes`: 2, `SELECT count(*) FROM public.format_mappings`: 1,
			`SELECT count(*) FROM public.format_versions WHERE status = 'draft'`: 0,
		} {
			var c int
			if err := tx.QueryRow(ctx, q).Scan(&c); err != nil {
				return err
			}
			if c != n {
				t.Errorf("RLS %s = %d, want %d", q, c, n)
			}
		}
		return nil
	})
	want(t, err, "")

	// Drafts are invisible to an owner.
	_, err = r.FrameworkTree(ctx, ann, copyID)
	want(t, err, CodeNotFound)
	_, err = r.Mappings(ctx, ann, copyID)
	want(t, err, CodeNotFound)
	_, err = r.AttributesByFormat(ctx, ann, copyID)
	want(t, err, CodeNotFound)
	page, err = r.ListAttributes(ctx, ann, AttributeFilter{FormatVersionID: copyID})
	if ok(t, page, err); page.Total != 0 {
		t.Errorf("an owner can probe a draft: %+v", page)
	}
	list, err := r.Formats(ctx, ann)
	if ok(t, list, err); len(list) != 1 || len(list[0].Versions) != 1 || list[0].Versions[0].ID != fv {
		t.Errorf("owner formats = %+v", list)
	}

	// Every write is refused to an owner.
	writes := map[string]func() error{
		"profile": func() error { return r.SaveCollegeProfile(ctx, ann, CollegeProfileInput{Name: "Hacked"}) },
		"unit": func() error {
			_, err := r.SaveUnit(ctx, ann, nil, UnitInput{Code: "u"})
			return err
		},
		"group": func() error {
			_, err := r.SaveGroup(ctx, ann, nil, GroupInput{Name: "g"})
			return err
		},
		"create": func() error {
			_, err := r.CreateAttribute(ctx, ann, "OWN_ATTR", e.def("count"))
			return err
		},
		"version": func() error {
			_, err := r.AddAttributeVersion(ctx, ann, a1, 2, next)
			return err
		},
		"rename": func() error { return r.RenameAttributeCode(ctx, ann, a1, "NEW_CODE") },
		"active": func() error { return r.SetAttributeActive(ctx, ann, a1, false) },
		"derived": func() error {
			_, err := r.SaveDerived(ctx, ann, nil, "OWN_DER", 0, dd, nil)
			return err
		},
		"derived active": func() error { return r.SetDerivedActive(ctx, ann, d1, false) },
		"format": func() error {
			_, err := r.SaveFormat(ctx, ann, nil, FormatInput{Code: "X", Name: "x"})
			return err
		},
		"format version": func() error {
			_, err := r.CreateFormatVersion(ctx, ann, format, "1", CategoryOther, nil)
			return err
		},
		"node": func() error {
			_, err := r.SaveNode(ctx, ann, copyID, nil, NodeInput{Level: 1, Code: "Z", Title: "z", Marks: num(1)})
			return err
		},
		"delete node": func() error { return r.DeleteDraftNode(ctx, ann, k1) },
		"mappings": func() error {
			_, err := r.SaveMappings(ctx, ann, copyID, nil)
			return err
		},
		"publish": func() error { return r.PublishFormatVersion(ctx, ann, copyID, true) },
		"retire":  func() error { return r.RetireFormatVersion(ctx, ann, fv) },
		"formula": func() error {
			_, err := r.SaveFormula(ctx, ann, copyID, nil, "OWN_F", 0, formula, nil)
			return err
		},
		"formula active": func() error { return r.SetFormulaActive(ctx, ann, f1, false) },
		"map item":       func() error { return r.MapItem(ctx, ann, uid, a1) },
		"list derived": func() error {
			_, err := r.DerivedValues(ctx, ann)
			return err
		},
		"list formulas": func() error {
			_, err := r.FormulasByFormat(ctx, ann, fv)
			return err
		},
	}
	for name, write := range writes {
		if got := codeOf(write()); got != CodeForbidden {
			t.Errorf("owner %s: %q, want forbidden", name, got)
		}
	}

	// Code locks once a value exists; a deactivated attribute takes none.
	want(t, r.RenameAttributeCode(ctx, admin, a2, "STU_RENAMED"), "")
	if got := e.text(`SELECT code FROM public.data_items WHERE attribute_id = $1`, a2); got != "STU_RENAMED" {
		t.Errorf("item code = %s", got)
	}
	want(t, r.RenameAttributeCode(ctx, admin, a2, "STU_TOTAL"), CodeDuplicateCode)
	item := e.text(`SELECT id::text FROM public.data_items WHERE attribute_id = $1`, a1)
	save := func() error {
		return e.runner.WithUserTx(ctx, ann, func(tx pgx.Tx) error {
			_, err := tx.Exec(ctx, `SELECT app.save_item_value($1::uuid, '2025-26', '5', '')`, item)
			return err
		})
	}
	want(t, save(), "")
	want(t, r.RenameAttributeCode(ctx, admin, a1, "STU_LOCKED"), CodeCodeLocked)
	want(t, r.RenameAttributeCode(ctx, admin, a1, "STU_TOTAL"), "")
	want(t, r.SetAttributeActive(ctx, admin, a1, false), "")
	want(t, r.SetAttributeActive(ctx, admin, a1, true), "")
	want(t, r.MapItem(ctx, admin, item, a2), CodeItemAlreadyLinked)

	// Once values exist the unit and type are fixed.
	_, err = r.AddAttributeVersion(ctx, admin, a1, 2, e.def("count"))
	want(t, err, CodeUnitLocked)
	typed := e.def("hours")
	typed.ValueType = ValueTypeAmount
	_, err = r.AddAttributeVersion(ctx, admin, a1, 2, typed)
	want(t, err, CodeUnitLocked)

	// Mapping an old item: the units must agree and percentages stay frozen.
	old := func(unit, entries string) string {
		return e.text(`SELECT id::text FROM public.data_items WHERE framework <> 'DICTIONARY' AND unit = $1
			AND jsonb_array_length(entries) = 0 AND attribute_id IS NULL LIMIT 1`, unit)
	}
	e.exec(`UPDATE public.data_items SET unit = 'rupees' WHERE id = (SELECT id FROM public.data_items WHERE framework <> 'DICTIONARY' ORDER BY code LIMIT 1)`)
	rupees := old("rupees", "")
	want(t, e.runner.WithUserTx(ctx, admin, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `SELECT app.save_item_value($1::uuid, '2024-25', '1', '')`, rupees)
		return err
	}), "")
	v, err = r.CreateAttribute(ctx, admin, "STU_MAPPED", e.def("count"))
	a3 := ok(t, v, err)
	want(t, r.MapItem(ctx, admin, rupees, a3), CodeUnitMismatch)
	want(t, r.MapItem(ctx, admin, old("%", ""), a3), CodeItemFrozen)
	e.exec(`UPDATE public.data_items SET entries = '[]' WHERE id = $1`, rupees)
	// A different unit is refused with or without values.
	want(t, r.MapItem(ctx, admin, rupees, a3), CodeUnitMismatch)
	e.exec(`UPDATE public.data_items SET unit = 'count' WHERE id = $1`, rupees)
	title := e.text(`SELECT title || '|' || unit FROM public.data_items WHERE id = $1`, rupees)
	want(t, r.MapItem(ctx, admin, rupees, a3), "")
	renamed := e.def("count")
	renamed.Name = "Renamed attribute"
	_, err = r.AddAttributeVersion(ctx, admin, a3, 1, renamed)
	want(t, err, "")
	if got := e.text(`SELECT title || '|' || unit FROM public.data_items WHERE id = $1`, rupees); got != title {
		t.Errorf("a mapped old item was renamed: %s", got)
	}

	// Derived-only is fixed, and percentages are always derived.
	v, err = r.SaveUnit(ctx, admin, nil, UnitInput{Code: "boxes", Active: true})
	boxes := ok(t, v, err)
	_, err = r.SaveUnit(ctx, admin, &boxes, UnitInput{Code: "boxes", DerivedOnly: true, Active: true})
	want(t, err, CodeCodeLocked)
	for _, code := range []string{"%", "percentage"} {
		if _, err = r.SaveUnit(ctx, admin, nil, UnitInput{Code: code, Active: true}); codeOf(err) == "" {
			t.Errorf("%s was accepted as an attribute unit", code)
		}
	}

	// A deactivated format is not active content.
	_, err = r.SaveFormat(ctx, admin, &format, FormatInput{Name: "Test", Active: false})
	want(t, err, "")
	active, err = r.ActiveFormatVersions(ctx, admin)
	if ok(t, active, err); len(active) != 0 {
		t.Errorf("deactivated format still active: %+v", active)
	}

	// Retired versions take no formulas.
	want(t, r.RetireFormatVersion(ctx, admin, fv), "")
	_, err = r.SaveFormula(ctx, admin, fv, nil, "F_LATE", 0, formula, nil)
	want(t, err, CodeFormatVersionLocked)
	want(t, r.PublishFormatVersion(ctx, admin, fv, true), CodeFormatVersionLocked)

	// A disabled account or a temporary password reads nothing.
	for _, change := range []string{`must_change_password = true`, `must_change_password = false, active = false`} {
		e.exec(`UPDATE public.users SET `+change+` WHERE id = $1`, ann)
		_, err = r.Units(ctx, ann)
		want(t, err, CodeForbidden)
		_, err = r.AttributeByID(ctx, ann, a1)
		want(t, err, CodeForbidden)
	}

	// The log names no person and no value.
	if n := e.text(`SELECT count(*)::text FROM public.activity_log WHERE action LIKE 'dictionary.%' AND (detail::text LIKE '%@%' OR (actor_id IS DISTINCT FROM $1 AND target_type NOT IN ('unit', 'group')))`, admin); n != "0" {
		t.Errorf("%s bad log rows", n)
	}
}

// Numbers that the columns cannot hold are refused as a bad request, not as a server error.
func TestRepositoryOutOfRangeNumbers(t *testing.T) {
	e := newPGEnv(t)
	ctx := context.Background()
	r, admin := e.repo, e.admin
	v, err := r.SaveFormat(ctx, admin, nil, FormatInput{Code: "TEST", Name: "Test", Active: true})
	format := ok(t, v, err)
	v, err = r.CreateFormatVersion(ctx, admin, format, "2025", CategoryUniversity, nil)
	fv := ok(t, v, err)
	v, err = r.CreateAttribute(ctx, admin, "STU_TOTAL", e.def("count"))
	a1 := ok(t, v, err)

	const huge = 1 << 40
	for name, call := range map[string]func() error{
		"marks that round up to 1000000": func() error {
			_, err := r.SaveNode(ctx, admin, fv, nil, NodeInput{Level: 1, Code: "A", Title: "a", Marks: num(999999.999)})
			return err
		},
		"weight that rounds up to 10": func() error {
			_, err := r.SaveNode(ctx, admin, fv, nil, NodeInput{Level: 1, Code: "B", Title: "b", Marks: num(1), Weight: num(9.999999)})
			return err
		},
		"node sort_order": func() error {
			_, err := r.SaveNode(ctx, admin, fv, nil, NodeInput{Level: 1, Code: "C", Title: "c", Marks: num(1), SortOrder: huge})
			return err
		},
		"group sort_order": func() error {
			_, err := r.SaveGroup(ctx, admin, nil, GroupInput{Name: "Big", SortOrder: huge})
			return err
		},
		"expected_version_no": func() error {
			_, err := r.AddAttributeVersion(ctx, admin, a1, huge, e.def("count"))
			return err
		},
	} {
		err := call()
		if got := codeOf(err); got != CodeBadRequest && got != CodeVersionConflict {
			t.Errorf("%s: %q", name, got)
		}
	}
}

// The database refuses exactly what CheckValue and CheckEvidence refuse.
func TestRepositoryValueRulesMatchTheDatabase(t *testing.T) {
	e := newPGEnv(t)
	ctx := context.Background()
	r, admin := e.repo, e.admin
	units := map[string]string{ValueTypeCount: "count", ValueTypeAmount: "rupees", ValueTypeBoolean: "yes/no",
		ValueTypeText: "text", ValueTypeDate: "date"}
	save := func(item, period, value, evidence string) error {
		return e.runner.WithUserTx(ctx, admin, func(tx pgx.Tx) error {
			_, err := tx.Exec(ctx, `SELECT app.save_item_value($1::uuid, $2, $3, $4)`, item, period, value, evidence)
			return err
		})
	}
	create := func(code string, d AttributeDefinition) string {
		t.Helper()
		v, err := r.CreateAttribute(ctx, admin, code, d)
		id := ok(t, v, err)
		e.assign(id, admin)
		return e.text(`SELECT id::text FROM public.data_items WHERE attribute_id = $1`, id)
	}
	for i, c := range valueCases {
		d := e.def(units[c.kind])
		d.ValueType, d.MinValue, d.MaxValue = c.kind, c.min, c.max
		item := create(fmt.Sprintf("VAL_%d", i), d)
		for n, value := range append(append([]string{}, c.accept...), c.refuse...) {
			want := ""
			if n >= len(c.accept) {
				want = CodeInvalidValue
			}
			// Module 1 refuses a blank value before the attribute is looked at.
			if strings.TrimSpace(value) == "" {
				want = "bad_request"
			}
			if got := codeOf(save(item, fmt.Sprintf("p%d", n), value, "")); got != want {
				t.Errorf("database, %s %q: %q, want %q", c.kind, value, got, want)
			}
		}
	}

	d := e.def("count")
	d.EvidenceRequired = true
	item := create("VAL_PROOF", d)
	want(t, save(item, "p", "1", ""), CodeEvidenceRequired)
	want(t, save(item, "p", "1", " \t "), CodeEvidenceRequired)
	// Type comes before evidence.
	want(t, save(item, "p", "x", ""), CodeInvalidValue)
	want(t, save(item, "p", "1", "register"), "")
}

// Attributes and derived values share one code space, in the app and in the database.
func TestRepositoryOneCodeSpace(t *testing.T) {
	e := newPGEnv(t)
	ctx := context.Background()
	r, admin := e.repo, e.admin
	dd := DerivedDefinition{Name: "Ratio", FormulaText: "x", UnitID: e.def("ratio").UnitID, TimeRule: TimeRuleCurrent}
	v, err := r.CreateAttribute(ctx, admin, "SHARED_A", e.def("count"))
	a := ok(t, v, err)
	inputs := []DerivedInputSpec{{Symbol: "x", AttributeID: &a, TimeRule: TimeRuleCurrent}}
	v, err = r.SaveDerived(ctx, admin, nil, "SHARED_D", 0, dd, inputs)
	ok(t, v, err)

	_, err = r.CreateAttribute(ctx, admin, "SHARED_D", e.def("count"))
	want(t, err, CodeDuplicateCode)
	_, err = r.SaveDerived(ctx, admin, nil, "SHARED_A", 0, dd, inputs)
	want(t, err, CodeDuplicateCode)
	want(t, r.RenameAttributeCode(ctx, admin, a, "SHARED_D"), CodeDuplicateCode)

	// Without the app's look-up.
	direct := func(q string, args ...any) error {
		return e.runner.WithUserTx(ctx, admin, func(tx pgx.Tx) error {
			_, err := tx.Exec(ctx, q, args...)
			return err
		})
	}
	want(t, direct(`SELECT app.dict_rename_attribute_code($1::uuid, 'SHARED_D')`, a), CodeDuplicateCode)
	for _, q := range []string{
		`INSERT INTO public.derived_values (code) VALUES ('SHARED_A')`,
		`INSERT INTO public.attributes (code) VALUES ('SHARED_D')`,
	} {
		_, err = e.sql.Exec(ctx, q)
		want(t, err, CodeDuplicateCode)
	}

	// Two writes at once: one wins, the other is told the code is used.
	for i := range 20 {
		code := fmt.Sprintf("RACE_%d", i)
		start, results := make(chan struct{}), make(chan error, 2)
		attribute, derived := e.def("count"), dd
		go func() {
			<-start
			_, err := r.CreateAttribute(ctx, admin, code, attribute)
			results <- err
		}()
		go func() {
			<-start
			_, err := r.SaveDerived(ctx, admin, nil, code, 0, derived, inputs)
			results <- err
		}()
		close(start)
		first, second := codeOf(<-results), codeOf(<-results)
		if first+"|"+second != "|"+CodeDuplicateCode && first+"|"+second != CodeDuplicateCode+"|" {
			t.Fatalf("%s: %q and %q", code, first, second)
		}
		if n := e.text(`SELECT ((SELECT count(*) FROM public.attributes WHERE code = $1)
			+ (SELECT count(*) FROM public.derived_values WHERE code = $1))::text`, code); n != "1" {
			t.Fatalf("%s is held %s times", code, n)
		}
	}
}

func TestRepositoryDerivedAndFormulaHistory(t *testing.T) {
	e := newPGEnv(t)
	ctx := context.Background()
	r, admin := e.repo, e.admin
	ann := e.owner("ann@example.test")
	v, err := r.CreateAttribute(ctx, admin, "HIST_A", e.def("count"))
	a := ok(t, v, err)
	x := []DerivedInputSpec{{Symbol: "x", AttributeID: &a, TimeRule: TimeRuleCurrent}}
	y := []DerivedInputSpec{{Symbol: "y", AttributeID: &a, TimeRule: TimeRuleCurrent}}
	dd := DerivedDefinition{Name: "First", FormulaText: "x", UnitID: e.def("ratio").UnitID, TimeRule: TimeRuleCurrent}
	v, err = r.SaveDerived(ctx, admin, nil, "HIST_D", 0, dd, x)
	d := ok(t, v, err)
	dd.Name, dd.FormulaText = "Second", "y"
	v, err = r.SaveDerived(ctx, admin, &d, "", 1, dd, y)
	ok(t, v, err)
	derived, err := r.DerivedVersions(ctx, admin, d)
	if ok(t, derived, err); len(derived) != 2 || derived[0].Version.VersionNo != 2 || derived[1].Version.Name != "First" ||
		len(derived[0].Version.Inputs) != 1 || derived[0].Version.Inputs[0].Symbol != "y" ||
		derived[1].Version.Inputs[0].Symbol != "x" || derived[1].Code != "HIST_D" {
		t.Errorf("derived history = %+v", derived)
	}

	v, err = r.SaveFormat(ctx, admin, nil, FormatInput{Code: "HIST", Name: "History", Active: true})
	format := ok(t, v, err)
	v, err = r.CreateFormatVersion(ctx, admin, format, "2025", CategoryUniversity, nil)
	fv := ok(t, v, err)
	formula := FormulaDefinition{Name: "First", ResultLabel: "S", FormulaText: "x"}
	v, err = r.SaveFormula(ctx, admin, fv, nil, "HIST_F", 0, formula,
		[]ParameterSpec{{Symbol: "x", AttributeID: &a, TimeRule: TimeRuleCurrent}})
	f := ok(t, v, err)
	formula.Name, formula.FormulaText = "Second", "z"
	v, err = r.SaveFormula(ctx, admin, fv, &f, "", 1, formula,
		[]ParameterSpec{{Symbol: "z", DerivedValueID: &d, TimeRule: TimeRuleCurrent}})
	ok(t, v, err)
	formulas, err := r.FormulaVersions(ctx, admin, f)
	if ok(t, formulas, err); len(formulas) != 2 || formulas[0].Version.VersionNo != 2 || formulas[1].Version.Name != "First" ||
		len(formulas[0].Version.Parameters) != 1 || formulas[0].Version.Parameters[0].Code != "HIST_D" ||
		len(formulas[1].Version.Parameters) != 1 || formulas[1].Version.Parameters[0].Code != "HIST_A" {
		t.Errorf("formula history = %+v", formulas)
	}

	for _, id := range []string{d, f, uid, "x"} {
		_, err = r.DerivedVersions(ctx, ann, id)
		want(t, err, CodeForbidden)
		_, err = r.FormulaVersions(ctx, ann, id)
		want(t, err, CodeForbidden)
	}
	// Each takes only its own ids.
	for _, id := range []string{f, uid, "x"} {
		_, err = r.DerivedVersions(ctx, admin, id)
		want(t, err, CodeNotFound)
	}
	for _, id := range []string{d, uid, "x"} {
		_, err = r.FormulaVersions(ctx, admin, id)
		want(t, err, CodeNotFound)
	}
}

// An attribute whose item is taken is reported before a difference of unit.
func TestRepositoryMapItemRefusalOrder(t *testing.T) {
	e := newPGEnv(t)
	ctx := context.Background()
	r, admin := e.repo, e.admin
	v, err := r.CreateAttribute(ctx, admin, "MAP_TAKEN", e.def("count"))
	taken := ok(t, v, err)
	e.assign(taken, admin)
	v, err = r.CreateAttribute(ctx, admin, "MAP_FREE", e.def("count"))
	free := ok(t, v, err)
	item := e.text(`SELECT id::text FROM public.data_items WHERE framework <> 'DICTIONARY'
		AND jsonb_array_length(entries) = 0 ORDER BY code LIMIT 1`)
	e.exec(`UPDATE public.data_items SET unit = 'hours' WHERE id = $1`, item)

	want(t, r.MapItem(ctx, admin, item, free), CodeUnitMismatch)
	want(t, e.runner.WithUserTx(ctx, admin, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `SELECT app.dict_map_item($1::uuid, $2::uuid)`, item, taken)
		return err
	}), CodeItemAlreadyLinked)
	want(t, r.MapItem(ctx, admin, item, taken), CodeItemAlreadyLinked)
}

// Mapping an old item looks at the values it already holds (contract 8b).
func TestRepositoryMapItemChecksValues(t *testing.T) {
	e := newPGEnv(t)
	ctx := context.Background()
	r, admin := e.repo, e.admin
	call := func(q string, args ...any) error {
		return e.runner.WithUserTx(ctx, admin, func(tx pgx.Tx) error {
			_, err := tx.Exec(ctx, q, args...)
			return err
		})
	}
	save := func(item, period, value string) {
		t.Helper()
		want(t, call(`SELECT app.save_item_value($1::uuid, $2, $3, '')`, item, period, value), "")
	}
	// review sets the status of the entry of a period.
	review := func(item, period, status string) {
		t.Helper()
		entry := strings.SplitN(e.text(`SELECT x.j ->> 'id' || '|' || (x.j ->> 'updated_at')
			FROM public.data_items i CROSS JOIN LATERAL jsonb_array_elements(i.entries) AS x (j)
			WHERE i.id = $1 AND x.j ->> 'period' = $2`, item, period), "|", 2)
		want(t, call(`SELECT app.set_entry_status($1::uuid, $2, 'note', $3::timestamptz)`, entry[0], status, entry[1]), "")
	}
	n := 0
	// pair makes an unmapped old item counted in unit, and a count attribute from 1 to 10.
	pair := func(unit string) (item, attribute string) {
		t.Helper()
		n++
		d := e.def("count")
		d.MinValue, d.MaxValue, d.EvidenceRequired = num(1), num(10), true
		v, err := r.CreateAttribute(ctx, admin, fmt.Sprintf("FIT_%d", n), d)
		attribute = ok(t, v, err)
		item = e.text(`SELECT id::text FROM public.data_items WHERE framework <> 'DICTIONARY' AND attribute_id IS NULL
			AND jsonb_array_length(entries) = 0 AND unit NOT IN ('%', 'percent', 'ratio') ORDER BY code LIMIT 1`)
		e.exec(`UPDATE public.data_items SET unit = $2 WHERE id = $1`, item, unit)
		return item, attribute
	}
	// refused checks both the app and the database, and that nothing was mapped.
	refused := func(item, attribute, code string) {
		t.Helper()
		want(t, r.MapItem(ctx, admin, item, attribute), code)
		want(t, call(`SELECT app.dict_map_item($1::uuid, $2::uuid)`, item, attribute), code)
		if got := e.text(`SELECT COALESCE(attribute_id::text, '') FROM public.data_items WHERE id = $1`, item); got != "" {
			t.Errorf("mapped although refused with %s", code)
		}
	}
	allowed := func(item, attribute string) {
		t.Helper()
		want(t, r.MapItem(ctx, admin, item, attribute), "")
		if got := e.text(`SELECT COALESCE(attribute_id::text, '') FROM public.data_items WHERE id = $1`, item); got != attribute {
			t.Error("not mapped")
		}
	}

	// A waiting value of the wrong type or out of range blocks until corrected.
	item, attribute := pair("count")
	save(item, "2023-24", "5")
	for _, bad := range []string{"abc", "0", "11", "1.5"} {
		save(item, "2024-25", bad)
		refused(item, attribute, CodeValuesDoNotFit)
		save(item, "2024-25", "10")
	}
	allowed(item, attribute)

	// Draft and needs_review values wait too; rejecting frees the mapping.
	item, attribute = pair("count")
	code := strings.SplitN(e.text(`SELECT framework || '|' || code FROM public.data_items WHERE id = $1`, item), "|", 2)
	want(t, call(`SELECT app.submit_entry($1, $2, 'Old', 'count', '2024-25', 'abc', '', 'draft')`, code[0], code[1]), "")
	refused(item, attribute, CodeValuesDoNotFit)
	review(item, "2024-25", "needs_review")
	refused(item, attribute, CodeValuesDoNotFit)
	review(item, "2024-25", "rejected")
	allowed(item, attribute)

	// Verified values, and values verified once, are ignored.
	item, attribute = pair("count")
	save(item, "2023-24", "abc")
	review(item, "2023-24", "verified")
	save(item, "2024-25", "99")
	review(item, "2024-25", "verified")
	review(item, "2024-25", "needs_review")
	allowed(item, attribute)

	// Missing evidence notes are not looked at.
	item, attribute = pair("count")
	save(item, "2024-25", "5")
	allowed(item, attribute)

	// The unit is compared before the values.
	item, attribute = pair("hours")
	save(item, "2024-25", "abc")
	refused(item, attribute, CodeUnitMismatch)
	e.exec(`UPDATE public.data_items SET unit = 'count' WHERE id = $1`, item)
	refused(item, attribute, CodeValuesDoNotFit)
}
