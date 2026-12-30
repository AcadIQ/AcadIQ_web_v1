package main

import (
	"bytes"
	"context"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

// These tests run the command against a real database when TEST_PG_ADMIN_URL names a local
// superuser connection. Each creates its own database and drops it again.

type seedEnv struct {
	t      *testing.T
	sql    *pgx.Conn
	appURL string
	admin  string
}

func newSeedEnv(t *testing.T, suffix string) *seedEnv {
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
	name := fmt.Sprintf("acadiq_seed_test_%d_%s", os.Getpid(), suffix)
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
	e := &seedEnv{t: t, sql: conn, appURL: appURL.String()}
	e.admin = e.text(`INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), 'admin@example.test') RETURNING id::text`)
	e.exec(`SELECT app.bootstrap_first_admin($1::uuid, 'Admin', 'admin@example.test')`, e.admin)
	e.exec(`UPDATE public.users SET must_change_password = false WHERE id = $1`, e.admin)
	return e
}

func (e *seedEnv) exec(q string, args ...any) {
	e.t.Helper()
	if _, err := e.sql.Exec(context.Background(), q, args...); err != nil {
		e.t.Fatalf("%s: %v", q, err)
	}
}

func (e *seedEnv) text(q string, args ...any) string {
	e.t.Helper()
	var s string
	if err := e.sql.QueryRow(context.Background(), q, args...).Scan(&s); err != nil {
		e.t.Fatalf("%s: %v", q, err)
	}
	return s
}

func (e *seedEnv) load(args ...string) (string, error) {
	var out, errOut bytes.Buffer
	err := execute(append([]string{"-admin", e.admin}, args...), func(k string) string {
		if k == "DATABASE_URL" {
			return e.appURL
		}
		return ""
	}, &out, &errOut)
	return out.String(), err
}

func (e *seedEnv) mustLoad(args ...string) string {
	e.t.Helper()
	out, err := e.load(args...)
	if err != nil {
		e.t.Fatalf("load %v: %v\n%s", args, err, out)
	}
	return out
}

// state is a fingerprint of everything the dictionary holds and has logged.
func (e *seedEnv) state() string {
	e.t.Helper()
	var parts []string
	for _, table := range []string{"units", "attribute_groups", "attributes", "attribute_versions", "derived_values",
		"derived_value_versions", "derived_value_inputs", "formats", "format_versions", "framework_nodes",
		"format_mappings", "formulas", "formula_versions", "formula_parameters", "data_items", "activity_log"} {
		parts = append(parts, table+" "+e.text(fmt.Sprintf(
			`SELECT count(*) || ':' || md5(COALESCE(string_agg(t::text, '|' ORDER BY t::text), '')) FROM public.%s t`, table)))
	}
	return strings.Join(parts, "\n")
}

// tree counts "nodes per level / marks per level" of a format.
func (e *seedEnv) tree(format string) string {
	e.t.Helper()
	return e.text(`
		SELECT string_agg(format('%s:%s', n, m), ' ' ORDER BY level) FROM (
			SELECT fn.level, count(*) AS n, COALESCE(sum(fn.marks), 0)::float8 AS m
			FROM public.framework_nodes fn
			JOIN public.format_versions v ON v.id = fn.format_version_id
			JOIN public.formats f ON f.id = v.format_id
			WHERE f.code = $1 GROUP BY fn.level) s`, format)
}

func TestSeedFiles(t *testing.T) {
	e := newSeedEnv(t, "files")
	dir := filepath.Join("..", "..", "..", "db", "seed")

	empty := e.state()
	out := e.mustLoad("-dir", dir, "-dry-run")
	if e.state() != empty || !strings.Contains(out, "dry run:") {
		t.Fatalf("a dry run changed something:\n%s", out)
	}

	e.mustLoad("-dir", dir)
	for format, want := range map[string]string{
		"NIRF": "5:500 17:500 38:0",
		"NAAC": "7:1000 34:1000 115:1000",
	} {
		if got := e.tree(format); got != want {
			t.Errorf("%s tree = %s, want %s", format, got, want)
		}
	}
	if got := e.text(`SELECT string_agg(f.code || ' ' || v.college_category || ' ' || v.status, ', ' ORDER BY f.code)
		FROM public.format_versions v JOIN public.formats f ON f.id = v.format_id`); got != "NAAC university draft, NIRF university draft" {
		t.Logf("versions: %s", got)
	}
	// Each level's marks add up to the parent's.
	if n := e.text(`SELECT count(*)::text FROM public.framework_nodes p
		WHERE p.marks IS NOT NULL AND EXISTS (SELECT 1 FROM public.framework_nodes c WHERE c.parent_id = p.id AND c.marks IS NOT NULL)
		AND p.marks <> (SELECT sum(c.marks) FROM public.framework_nodes c WHERE c.parent_id = p.id)`); n != "0" {
		t.Errorf("%s nodes whose children's marks do not add up", n)
	}
	// Only admins and no category: nothing is active yet.
	if n := e.text(`SELECT count(*)::text FROM public.college_profile`); n != "0" {
		t.Error("the seed chose a college profile")
	}

	loaded := e.state()
	out = e.mustLoad("-dir", dir)
	if e.state() != loaded || !strings.Contains(out, "done: 0 change(s) saved") {
		t.Errorf("the second run changed something:\n%s", out)
	}

	// An administrator's edit survives a re-run.
	e.exec(`SELECT set_config('app.user_id', $1, false)`, e.admin)
	e.exec(`UPDATE public.framework_nodes SET title = 'Edited by the administrator' WHERE code =
		(SELECT code FROM public.framework_nodes WHERE level = 1 ORDER BY code LIMIT 1)`)
	edited := e.state()
	out = e.mustLoad("-dir", dir)
	if e.state() != edited || !strings.Contains(out, "differs") {
		t.Errorf("the re-run touched an edited node:\n%s", out)
	}
	e.mustLoad("-dir", dir, "-update")
	if n := e.text(`SELECT count(*)::text FROM public.framework_nodes WHERE title = 'Edited by the administrator'`); n != "0" {
		t.Error("-update did not overwrite")
	}
}

const synthetic = `{
 "attributes": [
  {"code": "SEED_ONE", "name": "One", "definition": "First.", "group": "Students", "unit": "count",
   "value_type": "count", "min_value": 0, "time_rule": "current", "source": "college", "evidence_required": true},
  {"code": "SEED_TWO", "name": "Two", "definition": "Second.", "group": "Faculty", "unit": "count",
   "value_type": "count", "time_rule": "previous_year", "source": "external"}
 ],
 "derived_values": [
  {"code": "DER_OUTER", "name": "Outer", "formula_text": "d", "unit": "ratio", "time_rule": "current",
   "inputs": [{"symbol": "d", "derived": "DER_INNER", "time_rule": "current"}]},
  {"code": "DER_INNER", "name": "Inner", "formula_text": "a/b", "unit": "ratio", "time_rule": "current",
   "inputs": [{"symbol": "a", "attribute": "SEED_ONE", "time_rule": "current"},
              {"symbol": "b", "attribute": "SEED_TWO", "time_rule": "current"}]}
 ],
 "formats": [{"code": "DEMO", "name": "Demo", "versions": [{
   "edition": "2025", "category": "university", "publish": true, "current": true,
   "nodes": [{"code": "C", "title": "Criterion", "marks": 10, "weight": 1,
     "children": [{"code": "K", "title": "Indicator", "marks": 10,
       "children": [{"code": "M", "title": "Metric", "metric_type": "quantitative"}]}]}],
   "mappings": [{"code": "1.1", "attribute": "SEED_ONE", "node": "M"}, {"code": "1.2", "derived": "DER_OUTER", "node": "M"}],
   "formulas": [{"code": "DEMO_F", "node": "C", "name": "Score", "result_label": "S", "description": "", "formula_text": "x*y",
     "parameters": [{"symbol": "x", "derived": "DER_OUTER", "time_rule": "current"},
                    {"symbol": "y", "score_node": "K", "time_rule": "current"}]}]
 }]}]
}`

func TestSeedAttributesAndFormulas(t *testing.T) {
	e := newSeedEnv(t, "synthetic")
	dir := t.TempDir()
	file := filepath.Join(dir, "demo.json")
	write := func(content string) {
		if err := os.WriteFile(file, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	// A failing record undoes the whole load.
	empty := e.state()
	write(strings.Replace(synthetic, `"score_node": "K"`, `"score_node": "NOPE"`, 1))
	if out, err := e.load("-dir", dir); err == nil || e.state() != empty {
		t.Fatalf("a broken file was partly loaded: %v\n%s", err, out)
	}

	write(synthetic)
	e.mustLoad("-dir", dir)
	counts := e.text(`SELECT concat_ws(' ',
		(SELECT count(*) FROM public.attributes), (SELECT count(*) FROM public.data_items WHERE framework = 'DICTIONARY'),
		(SELECT count(*) FROM public.derived_values), (SELECT count(*) FROM public.derived_value_inputs),
		(SELECT count(*) FROM public.format_mappings), (SELECT count(*) FROM public.formulas),
		(SELECT count(*) FROM public.formula_parameters),
		(SELECT string_agg(status || ':' || is_current, ',') FROM public.format_versions))`)
	if counts != "2 2 2 3 2 1 2 published:true" {
		t.Errorf("counts = %s", counts)
	}

	loaded := e.state()
	out := e.mustLoad("-dir", dir)
	if e.state() != loaded || !strings.Contains(out, "done: 0 change(s) saved") {
		t.Errorf("the second run changed something:\n%s", out)
	}

	// The administrator's new definition stays.
	e.exec(`SELECT set_config('app.user_id', $1, false)`, e.admin)
	e.exec(`SELECT app.dict_add_attribute_version(a.id, 1, jsonb_build_object('name', 'Admin name', 'definition', v.definition,
		'group_id', v.group_id, 'unit_id', v.unit_id, 'value_type', v.value_type, 'min_value', v.min_value,
		'max_value', v.max_value, 'time_rule', v.time_rule, 'source', v.source, 'evidence_required', v.evidence_required,
		'not_confirmed_reason', v.not_confirmed_reason, 'change_note', 'admin'))
		FROM public.attributes a JOIN public.attribute_versions v ON v.attribute_id = a.id WHERE a.code = 'SEED_ONE'`)
	edited := e.state()
	out = e.mustLoad("-dir", dir)
	if e.state() != edited || !strings.Contains(out, "differs, left alone: attribute SEED_ONE") {
		t.Errorf("the re-run overwrote the administrator:\n%s", out)
	}

	// Only an administrator may load.
	owner := e.text(`INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), 'o@example.test') RETURNING id::text`)
	e.exec(`INSERT INTO public.users (id, full_name, email, is_admin, active, must_change_password, invite_status)
		VALUES ($1::text::uuid, 'Owner', 'o@example.test', false, true, false, 'accepted')`, owner)
	before := e.state()
	admin := e.admin
	e.admin = owner
	if _, err := e.load("-dir", dir, "-update"); err == nil || e.state() != before {
		t.Errorf("an owner loaded the seed: %v", err)
	}
	e.admin = admin
}
