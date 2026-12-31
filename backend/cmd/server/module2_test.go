package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// Module 2 endpoints against the real router and database. See fullstack_test.go.

const fsMissingID = "00000000-0000-4000-8000-000000000000"

func TestFullStackModule2(t *testing.T) {
	f := newFullStack(t)
	ctx := context.Background()
	module2, err := os.ReadFile(filepath.Join("..", "..", "..", "db", "module2.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.sql.PgConn().Exec(ctx, string(module2)).ReadAll(); err != nil {
		t.Fatalf("module2.sql: %v", err)
	}

	const adminEmail = "m2.admin@example.edu"
	adminID := f.auth.add(ctx, adminEmail, fsPassword(adminEmail))
	f.exec(`SELECT app.bootstrap_first_admin($1::uuid, 'Admin', $2)`, adminID, adminEmail)
	f.age(time.Minute)
	admin := f.login(adminEmail, fsPassword(adminEmail))
	f.age(0)
	annID, ann := f.invite(admin, "m2.ann@example.edu", "owner")
	_, ben := f.invite(admin, "m2.ben@example.edu", "owner")

	// internal fails when a response carries anything of the server's own workings.
	internal := func(g *fullStack, r fsResponse) {
		g.t.Helper()
		for _, leak := range []string{"SQLSTATE", "pgx", "ERROR:", "relation ", "violates", "constraint", "public.", "app.dict", "goroutine"} {
			if strings.Contains(r.raw, leak) {
				g.t.Errorf("internal text %q in %d %s", leak, r.code, r.raw)
			}
		}
	}
	step := func(name string, fn func(f *fullStack)) {
		if !t.Run(name, func(t *testing.T) {
			g := *f
			g.t = t
			fn(&g)
		}) {
			t.FailNow()
		}
	}
	scalar := func(g *fullStack, q string, args ...any) string {
		g.t.Helper()
		var s string
		if err := g.sql.QueryRow(ctx, q, args...).Scan(&s); err != nil {
			g.t.Fatalf("%s: %v", q, err)
		}
		return s
	}
	list := func(r fsResponse) []any {
		items, _ := r.body["items"].([]any)
		return items
	}
	id := func(g *fullStack, r fsResponse) string {
		g.t.Helper()
		s, _ := r.body["id"].(string)
		if s == "" {
			g.t.Fatalf("no id: %d %s", r.code, r.raw)
		}
		return s
	}

	countUnit := scalar(f, `SELECT id::text FROM public.units WHERE code = 'count'`)
	ratioUnit := scalar(f, `SELECT id::text FROM public.units WHERE code = 'ratio'`)
	group := scalar(f, `SELECT id::text FROM public.attribute_groups WHERE name = 'Students'`)
	definition := func(name string) map[string]any {
		return map[string]any{"name": name, "definition": "A definition.", "group_id": group, "unit_id": countUnit,
			"value_type": "count", "min_value": nil, "max_value": nil, "time_rule": "current", "source": "college",
			"evidence_required": false, "not_confirmed_reason": nil, "change_note": ""}
	}

	var held, other, derived, format, version, draft, node, formula, unit, grp string

	step("college profile and the name it gives", func(f *fullStack) {
		r := f.want(f.call(admin, "GET", "/auth/me", nil), 200, "")
		fallback := r.body["institution_name"]
		f.want(f.call(ann, "GET", "/college-profile", nil), 200, "")
		body := map[string]any{"name": "Northfield College", "aishe_code": "C-1", "address": nil, "category": "university"}
		f.want(f.call(admin, "PUT", "/college-profile", map[string]any{"name": "Partial College"}), 400, "bad_request")
		f.want(f.call(ann, "PUT", "/college-profile", body), 403, "forbidden")
		r = f.want(f.call(admin, "PUT", "/college-profile", body), 200, "")
		if r.body["name"] != "Northfield College" || r.body["category"] != "university" {
			f.t.Errorf("saved profile: %s", r.raw)
		}
		for who, token := range map[string]string{"admin": admin, "owner": ann} {
			r = f.want(f.call(token, "GET", "/auth/me", nil), 200, "")
			if r.body["institution_name"] != "Northfield College" || fallback == "Northfield College" {
				f.t.Errorf("%s /auth/me: %s", who, r.raw)
			}
		}
		r = f.want(f.call(ann, "GET", "/institutional/overview", nil), 200, "")
		if r.body["institution_name"] != "Northfield College" {
			f.t.Errorf("overview: %s", r.raw)
		}
		f.invite(admin, "m2.late@example.edu", "owner")
		f.mail.mu.Lock()
		got := f.mail.invites[len(f.mail.invites)-1].InstitutionName
		f.mail.mu.Unlock()
		if got != "Northfield College" {
			f.t.Errorf("invitation names %q", got)
		}
		f.want(f.call("", "POST", "/auth/forgot-password", map[string]string{"email": "m2.late@example.edu"}), 202, "")
		select {
		case msg := <-f.mail.resets:
			if msg.InstitutionName != "Northfield College" {
				f.t.Errorf("reset email names %q", msg.InstitutionName)
			}
		case <-time.After(10 * time.Second):
			f.t.Error("no reset email")
		}
		r = f.want(f.call(ann, "GET", "/profile/me", nil), 200, "")
		user, _ := r.body["user"].(map[string]any)
		// username is left out when the account has none.
		if _, ok := user["last_login_at"]; !ok {
			f.t.Errorf("/profile/me lacks last_login_at: %s", r.raw)
		}
	})

	step("admin builds the dictionary", func(f *fullStack) {
		create := func(code string) string {
			r := f.want(f.call(admin, "POST", "/elements", map[string]any{"code": code, "definition": definition("Name " + code)}), 201, "")
			if r.body["code"] != code || len(r.body["versions"].([]any)) != 1 {
				f.t.Errorf("created: %s", r.raw)
			}
			return id(f, r)
		}
		held, other = create("M2_HELD"), create("M2_OTHER")
		f.want(f.call(admin, "POST", "/elements", map[string]any{"code": "M2_HELD", "definition": definition("Again")}), 409, "duplicate_code")
		f.want(f.call(admin, "POST", "/elements", map[string]any{"code": "low", "definition": definition("Low")}), 400, "invalid_code")
		f.want(f.call(admin, "POST", "/elements/"+held+"/versions", map[string]any{"expected_version_no": 1, "definition": definition("Second name")}), 201, "")
		f.want(f.call(admin, "POST", "/elements/"+held+"/versions", map[string]any{"expected_version_no": 1, "definition": definition("Stale")}), 409, "version_conflict")
		r := f.want(f.call(admin, "GET", "/elements/"+held+"/compare?from=1&to=2", nil), 200, "")
		if changed := r.body["changed"].([]any); len(changed) != 1 || changed[0] != "name" {
			f.t.Errorf("compare: %s", r.raw)
		}
		f.want(f.call(admin, "GET", "/elements/"+held+"/compare?from=1&to=9", nil), 404, "not_found")
		f.want(f.call(admin, "PATCH", "/elements/"+other+"/code", map[string]string{"code": "M2_RENAMED"}), 204, "")
		f.want(f.call(admin, "PATCH", "/elements/"+other+"/code", map[string]string{"code": "M2_HELD"}), 409, "duplicate_code")
		f.want(f.call(admin, "POST", "/elements/"+other+"/deactivate", nil), 204, "")
		f.want(f.call(admin, "POST", "/elements/"+other+"/reactivate", nil), 204, "")

		unit = id(f, f.want(f.call(admin, "POST", "/units", map[string]any{"code": "boxes"}), 201, ""))
		f.want(f.call(admin, "PATCH", "/units/"+unit, map[string]any{"code": "boxes"}), 400, "bad_request")
		f.want(f.call(admin, "PATCH", "/units/"+unit, map[string]any{"code": "crates", "derived_only": false, "active": true}), 200, "")
		grp = id(f, f.want(f.call(admin, "POST", "/groups", map[string]any{"name": "Extra", "sort_order": 9}), 201, ""))
		f.want(f.call(admin, "PATCH", "/groups/"+grp, map[string]any{"name": "Extra two", "sort_order": 9, "active": false}), 200, "")

		derivedBody := map[string]any{"code": "M2_DERIVED", "definition": map[string]any{"name": "Derived", "formula_text": "a",
			"unit_id": ratioUnit, "time_rule": "current", "not_confirmed_reason": nil, "change_note": ""},
			"inputs": []any{map[string]any{"symbol": "a", "attribute_id": held, "input_derived_id": nil, "time_rule": "current"}}}
		derived = id(f, f.want(f.call(admin, "POST", "/derived-values", derivedBody), 201, ""))
		delete(derivedBody, "code")
		derivedBody["expected_version_no"] = 1
		f.want(f.call(admin, "POST", "/derived-values/"+derived+"/versions", derivedBody), 201, "")
		f.want(f.call(admin, "POST", "/derived-values/"+derived+"/deactivate", nil), 204, "")
		f.want(f.call(admin, "POST", "/derived-values/"+derived+"/reactivate", nil), 204, "")
		f.want(f.call(admin, "POST", "/derived-values/"+fsMissingID+"/reactivate", nil), 404, "not_found")
		if len(list(f.want(f.call(admin, "GET", "/derived-values", nil), 200, ""))) != 1 {
			f.t.Error("derived list")
		}

		format = id(f, f.want(f.call(admin, "POST", "/formats", map[string]any{"code": "M2F", "name": "Format"}), 201, ""))
		f.want(f.call(admin, "PATCH", "/formats/"+format, map[string]any{"name": "Renamed", "active": false}), 200, "")
		f.want(f.call(admin, "PATCH", "/formats/"+format, map[string]any{"name": "Renamed"}), 400, "bad_request")
		f.want(f.call(admin, "PATCH", "/formats/"+format, map[string]any{"name": "Renamed", "active": true, "code": "X"}), 400, "bad_request")
		f.want(f.call(admin, "PATCH", "/formats/"+fsMissingID, map[string]any{"name": "x", "active": true}), 404, "not_found")
		f.want(f.call(admin, "PATCH", "/formats/"+format, map[string]any{"name": "Renamed", "active": true}), 200, "")
		if got := scalar(f, `SELECT code || '|' || name || '|' || active FROM public.formats WHERE id = $1`, format); got != "M2F|Renamed|true" {
			f.t.Errorf("format = %s", got)
		}

		newVersion := func(edition string) string {
			return id(f, f.want(f.call(admin, "POST", "/formats/"+format+"/versions", map[string]any{"edition": edition, "college_category": "university", "copy_from": nil}), 201, ""))
		}
		version, draft = newVersion("2025"), newVersion("2026")
		root := map[string]any{"parent_id": nil, "level": 1, "code": "C1", "title": "Criterion", "marks": 10, "weight": nil, "metric_type": nil, "sort_order": 0, "not_confirmed_reason": nil}
		node = id(f, f.want(f.call(admin, "POST", "/format-versions/"+version+"/nodes", root), 201, ""))
		child := map[string]any{"parent_id": node, "level": 2, "code": "K1", "title": "Indicator", "marks": 10, "sort_order": 0}
		spare := id(f, f.want(f.call(admin, "POST", "/format-versions/"+version+"/nodes", child), 201, ""))
		f.want(f.call(admin, "PATCH", "/format-versions/"+version+"/nodes", map[string]any{"id": node, "title": "Only a title"}), 400, "bad_request")
		root["id"], root["title"] = node, "New title"
		f.want(f.call(admin, "PATCH", "/format-versions/"+version+"/nodes", root), 200, "")
		f.want(f.call(admin, "DELETE", "/format-versions/"+draft+"/nodes/"+spare, nil), 404, "not_found")
		f.want(f.call(admin, "DELETE", "/format-versions/"+version+"/nodes/"+spare, nil), 204, "")
		mappings := map[string]any{"mappings": []any{map[string]any{"attribute_id": held, "derived_value_id": nil, "node_id": node, "code": "1.1", "note": ""}}}
		f.want(f.call(admin, "PUT", "/format-versions/"+version+"/mappings", mappings), 200, "")
		f.want(f.call(admin, "PUT", "/format-versions/"+version+"/mappings", map[string]any{}), 400, "bad_request")
		f.want(f.call(admin, "PUT", "/format-versions/"+draft+"/mappings", map[string]any{"mappings": []any{
			map[string]any{"attribute_id": held, "code": "9.9"}}}), 200, "")
		formulaBody := map[string]any{"code": "M2_FORMULA", "format_version_id": version,
			"definition": map[string]any{"node_id": nil, "name": "Score", "result_label": "S", "description": "", "formula_text": "x", "not_confirmed_reason": nil, "change_note": ""},
			"parameters": []any{map[string]any{"symbol": "x", "derived_value_id": derived, "time_rule": "current"}}}
		formula = id(f, f.want(f.call(admin, "POST", "/formulas", formulaBody), 201, ""))
		delete(formulaBody, "code")
		formulaBody["expected_version_no"] = 1
		f.want(f.call(admin, "POST", "/formulas/"+formula+"/versions", formulaBody), 201, "")
		f.want(f.call(admin, "POST", "/formulas/"+formula+"/deactivate", nil), 204, "")
		f.want(f.call(admin, "POST", "/formulas/"+formula+"/reactivate", nil), 204, "")
		f.want(f.call(admin, "POST", "/formulas/"+fsMissingID+"/reactivate", nil), 404, "not_found")
		if scalar(f, `SELECT active::text FROM public.formulas WHERE id = $1`, formula) != "true" {
			f.t.Error("not reactivated")
		}
		if len(list(f.want(f.call(admin, "GET", "/formulas?format_version="+version, nil), 200, ""))) != 1 {
			f.t.Error("formula list")
		}
		f.want(f.call(admin, "GET", "/formulas", nil), 400, "bad_request")
		f.want(f.call(admin, "POST", "/format-versions/"+version+"/publish", map[string]any{"make_current": true}), 204, "")
		f.want(f.call(admin, "PUT", "/format-versions/"+version+"/mappings", mappings), 409, "format_version_locked")
		f.want(f.call(admin, "DELETE", "/format-versions/"+version+"/nodes/"+node, nil), 409, "format_version_locked")
		r = f.want(f.call(admin, "GET", "/format-versions/"+version+"/tree", nil), 200, "")
		if len(list(r)) != 1 || len(r.body["mappings"].([]any)) != 1 {
			f.t.Errorf("tree: %s", r.raw)
		}
	})

	// Every endpoint of the contract, with a body an administrator could use.
	adminOnly := [][2]string{
		{"POST", "/elements"}, {"POST", "/elements/{a}/versions"}, {"PATCH", "/elements/{a}/code"},
		{"POST", "/elements/{a}/deactivate"}, {"POST", "/elements/{a}/reactivate"},
		{"POST", "/units"}, {"PATCH", "/units/{u}"}, {"POST", "/groups"}, {"PATCH", "/groups/{g}"},
		{"POST", "/formats"}, {"PATCH", "/formats/{f}"}, {"POST", "/formats/{f}/versions"},
		{"GET", "/format-versions/{v}/tree"}, {"POST", "/format-versions/{v}/nodes"}, {"PATCH", "/format-versions/{v}/nodes"},
		{"DELETE", "/format-versions/{v}/nodes/{n}"}, {"PUT", "/format-versions/{v}/mappings"},
		{"POST", "/format-versions/{v}/publish"}, {"POST", "/format-versions/{v}/retire"},
		{"GET", "/derived-values"}, {"POST", "/derived-values"}, {"POST", "/derived-values/{d}/versions"},
		{"POST", "/derived-values/{d}/deactivate"}, {"POST", "/derived-values/{d}/reactivate"},
		{"GET", "/formulas?format_version={v}"}, {"POST", "/formulas"}, {"POST", "/formulas/{m}/versions"},
		{"POST", "/formulas/{m}/deactivate"}, {"POST", "/formulas/{m}/reactivate"},
		{"PUT", "/college-profile"}, {"POST", "/items/{a}/map"},
		{"GET", "/derived-values/{d}/versions"}, {"GET", "/derived-values/{d}/compare?from=1&to=2"},
		{"GET", "/formulas/{m}/versions"}, {"GET", "/formulas/{m}/compare?from=1&to=2"},
	}
	reads := [][2]string{
		{"GET", "/elements"}, {"GET", "/elements/{a}"}, {"GET", "/elements/{a}/compare?from=1&to=2"}, {"GET", "/elements/{a}/used-in"},
		{"GET", "/formats"}, {"GET", "/units"}, {"GET", "/groups"}, {"GET", "/college-profile"},
	}
	path := func(p string) string {
		return strings.NewReplacer("{a}", held, "{u}", unit, "{g}", grp, "{f}", format, "{v}", version, "{n}", node, "{d}", derived, "{m}", formula).Replace(p)
	}

	step("signed out is refused everywhere", func(f *fullStack) {
		for _, c := range append(append([][2]string{}, adminOnly...), reads...) {
			for _, token := range []string{"", "not-a-token"} {
				if r := f.call(token, c[0], path(c[1]), map[string]any{}); r.code != 401 {
					f.t.Errorf("%s %s: %d %s", c[0], c[1], r.code, r.raw)
				}
			}
		}
	})

	step("owner is refused every change", func(f *fullStack) {
		before := scalar(f, `SELECT count(*)::text FROM public.activity_log WHERE action LIKE 'dictionary.%'`)
		for _, c := range adminOnly {
			r := f.call(ann, c[0], path(c[1]), map[string]any{})
			if r.code != 403 || r.body["error"] != "forbidden" {
				f.t.Errorf("%s %s: %d %s", c[0], c[1], r.code, r.raw)
			}
		}
		if after := scalar(f, `SELECT count(*)::text FROM public.activity_log WHERE action LIKE 'dictionary.%'`); after != before {
			f.t.Errorf("an owner changed the dictionary: %s to %s", before, after)
		}
	})

	step("owner sees only what is assigned to them", func(f *fullStack) {
		item := scalar(f, `SELECT id::text FROM public.data_items WHERE attribute_id = $1`, held)
		f.want(f.call(admin, "POST", "/admin/ownership/assign", map[string]any{"item_ids": []string{item}, "owner_id": annID,
			"deputy_id": nil, "start_date": time.Now().In(time.FixedZone("IST", 19800)).Format("2006-01-02"), "end_date": nil}), 200, "")
		r := f.want(f.call(ann, "GET", "/elements", nil), 200, "")
		if len(list(r)) != 1 || r.body["total"] != float64(1) || list(r)[0].(map[string]any)["id"] != held {
			f.t.Errorf("owner list: %s", r.raw)
		}
		if len(list(f.want(f.call(ben, "GET", "/elements", nil), 200, ""))) != 0 {
			f.t.Error("an owner without items sees attributes")
		}
		if len(list(f.want(f.call(admin, "GET", "/elements", nil), 200, ""))) != 2 {
			f.t.Error("the admin list")
		}
		for _, c := range reads {
			f.want(f.call(ann, c[0], path(c[1]), nil), 200, "")
		}
		for _, p := range []string{"", "/compare?from=1&to=1", "/used-in"} {
			hidden := f.want(f.call(ann, "GET", "/elements/"+other+p, nil), 404, "not_found")
			missing := f.want(f.call(ann, "GET", "/elements/"+fsMissingID+p, nil), 404, "not_found")
			if hidden.raw != missing.raw {
				f.t.Errorf("%s: a hidden attribute can be told from a missing one", p)
			}
			f.want(f.call(ben, "GET", "/elements/"+held+p, nil), 404, "not_found")
		}
		for q, n := range map[string]int{"?q=other": 0, "?format_version=" + version: 1, "?format_version=" + draft: 0} {
			if got := len(list(f.want(f.call(ann, "GET", "/elements"+q, nil), 200, ""))); got != n {
				f.t.Errorf("%s: %d items, want %d", q, got, n)
			}
		}
		f.want(f.call(ann, "GET", "/elements?owner="+adminID, nil), 403, "forbidden")
		r = f.want(f.call(ann, "GET", "/formats", nil), 200, "")
		if strings.Contains(r.raw, draft) {
			f.t.Errorf("an owner sees a draft: %s", r.raw)
		}
	})

	step("submissions cannot create items", func(f *fullStack) {
		before := scalar(f, `SELECT count(*)::text FROM public.data_items`)
		sub := map[string]any{"framework_code": "NAAC", "element_code": "NOPE_9999", "metric_label": "New",
			"metric_value": "1", "reporting_period": "2025-26", "status": "submitted"}
		r := f.want(f.call(admin, "POST", "/submissions", sub), 404, "unknown_item")
		if r.body["message"] != "There is no item with this code. Ask an administrator to add it." {
			f.t.Errorf("message: %s", r.raw)
		}
		if r := f.call(ann, "POST", "/submissions", sub); r.code != 404 && r.code != 403 {
			f.t.Errorf("owner: %d %s", r.code, r.raw)
		}
		if after := scalar(f, `SELECT count(*)::text FROM public.data_items`); after != before {
			f.t.Errorf("items went from %s to %s", before, after)
		}
	})

	step("mapping an old item", func(f *fullStack) {
		item := scalar(f, `SELECT id::text FROM public.data_items WHERE framework <> 'DICTIONARY' AND unit <> '%'
			AND unit <> 'ratio' AND jsonb_array_length(entries) = 0 LIMIT 1`)
		f.exec(`UPDATE public.data_items SET unit = 'hours' WHERE id = $1`, item)
		f.want(f.call(admin, "POST", "/items/"+item+"/map", map[string]string{"attribute_id": other}), 409, "unit_mismatch")
		f.exec(`UPDATE public.data_items SET unit = 'count' WHERE id = $1`, item)
		f.want(f.call(admin, "POST", "/items/"+item+"/map", map[string]string{"attribute_id": other}), 204, "")
		if scalar(f, `SELECT attribute_id::text FROM public.data_items WHERE id = $1`, item) != other {
			f.t.Error("not mapped")
		}
		f.want(f.call(admin, "POST", "/items/"+item+"/map", map[string]string{"attribute_id": held}), 409, "item_already_linked")
		f.want(f.call(admin, "POST", "/items/"+fsMissingID+"/map", map[string]string{"attribute_id": other}), 404, "not_found")
		f.want(f.call(admin, "POST", "/format-versions/"+version+"/retire", nil), 204, "")
	})

	step("history of derived values and formulas", func(f *fullStack) {
		input := map[string]any{"symbol": "b", "attribute_id": held, "input_derived_id": nil, "time_rule": "current"}
		f.want(f.call(admin, "POST", "/derived-values/"+derived+"/versions", map[string]any{"expected_version_no": 2,
			"definition": map[string]any{"name": "Changed", "formula_text": "b", "unit_id": ratioUnit, "time_rule": "current",
				"not_confirmed_reason": nil, "change_note": ""}, "inputs": []any{input}}), 201, "")
		f.want(f.call(admin, "POST", "/formulas/"+formula+"/versions", map[string]any{"expected_version_no": 2,
			"format_version_id": version,
			"definition": map[string]any{"node_id": nil, "name": "New score", "result_label": "S", "description": "",
				"formula_text": "x", "not_confirmed_reason": nil, "change_note": ""},
			"parameters": []any{map[string]any{"symbol": "x", "derived_value_id": derived, "time_rule": "current"}}}), 409, "format_version_locked")

		for base, c := range map[string]struct {
			versions int
			changed  string
		}{
			"/derived-values/" + derived: {3, "formula_text,inputs,name"},
			"/formulas/" + formula:       {2, ""},
		} {
			got := list(f.want(f.call(admin, "GET", base+"/versions", nil), 200, ""))
			if len(got) != c.versions || got[0].(map[string]any)["version_no"] != float64(c.versions) {
				f.t.Errorf("%s: %v", base, got)
			}
			r := f.want(f.call(admin, "GET", fmt.Sprintf("%s/compare?from=1&to=%d", base, c.versions), nil), 200, "")
			changed := []string{}
			for _, name := range r.body["changed"].([]any) {
				changed = append(changed, name.(string))
			}
			slices.Sort(changed)
			from, _ := r.body["from"].(map[string]any)
			to, _ := r.body["to"].(map[string]any)
			if strings.Join(changed, ",") != c.changed || from["version_no"] != float64(1) || to["version_no"] != float64(c.versions) {
				f.t.Errorf("%s compare: %s", base, r.raw)
			}
			f.want(f.call(admin, "GET", base+"/compare?from=1&to=9", nil), 404, "not_found")
			f.want(f.call(admin, "GET", base+"/compare?from=0&to=1", nil), 404, "not_found")
			f.want(f.call(admin, "GET", base+"/compare?from=a&to=1", nil), 400, "bad_request")
			f.want(f.call(ann, "GET", base+"/versions", nil), 403, "forbidden")
			f.want(f.call(ann, "GET", base+"/compare?from=1&to=2", nil), 403, "forbidden")
		}
		for _, kind := range []string{"/derived-values/", "/formulas/"} {
			for _, id := range []string{fsMissingID, "abc", held} {
				f.want(f.call(admin, "GET", kind+id+"/versions", nil), 404, "not_found")
				f.want(f.call(admin, "GET", kind+id+"/compare?from=1&to=1", nil), 404, "not_found")
			}
		}
	})

	step("one code for attributes and derived values", func(f *fullStack) {
		f.want(f.call(admin, "POST", "/elements", map[string]any{"code": "M2_DERIVED", "definition": definition("Taken")}), 409, "duplicate_code")
		f.want(f.call(admin, "PATCH", "/elements/"+held+"/code", map[string]string{"code": "M2_DERIVED"}), 409, "duplicate_code")
		f.want(f.call(admin, "POST", "/derived-values", map[string]any{"code": "M2_HELD",
			"definition": map[string]any{"name": "Taken", "formula_text": "a", "unit_id": ratioUnit, "time_rule": "current",
				"not_confirmed_reason": nil, "change_note": ""},
			"inputs": []any{map[string]any{"symbol": "a", "attribute_id": held, "time_rule": "current"}}}), 409, "duplicate_code")
	})

	step("entered values are checked", func(f *fullStack) {
		def := definition("Checked value")
		def["min_value"], def["max_value"], def["evidence_required"] = 1, 10, true
		checked := id(f, f.want(f.call(admin, "POST", "/elements", map[string]any{"code": "M2_VALUE", "definition": def}), 201, ""))
		old := strings.SplitN(scalar(f, `SELECT id::text || '|' || framework || '|' || code FROM public.data_items
			WHERE framework <> 'DICTIONARY' AND attribute_id IS NULL AND active AND NOT entries_frozen
			AND jsonb_array_length(entries) = 0 AND jsonb_array_length(owners) = 0
			AND unit NOT IN ('%', 'percent', 'ratio') ORDER BY code LIMIT 1`), "|", 3)
		item, framework, code := old[0], old[1], old[2]
		f.exec(`UPDATE public.data_items SET unit = 'count' WHERE id = $1`, item)
		f.want(f.call(admin, "POST", "/items/"+item+"/map", map[string]string{"attribute_id": checked}), 204, "")
		f.want(f.call(admin, "POST", "/admin/ownership/assign", map[string]any{"item_ids": []string{item}, "owner_id": annID,
			"deputy_id": nil, "start_date": time.Now().In(time.FixedZone("IST", 19800)).Format("2006-01-02"), "end_date": nil}), 200, "")

		entries := func() string {
			return scalar(f, `SELECT entries::text FROM public.data_items WHERE id = $1`, item)
		}
		save := func(value, note string) fsResponse {
			return f.call(ann, "PUT", "/workspace/items/"+item, map[string]string{"value_text": value, "evidence_note": note})
		}
		submit := func(period, value, note, status string) fsResponse {
			return f.call(ann, "POST", "/submissions", map[string]any{"framework_code": framework, "element_code": code,
				"metric_label": "Checked", "metric_value": value, "reporting_period": period, "evidence_note": note, "status": status})
		}
		review := func(entry, status string, seen any) fsResponse {
			body := map[string]any{"status": status, "review_note": "Checked by admin"}
			if seen != nil {
				body["seen_at"] = seen
			}
			return f.call(admin, "PATCH", "/submissions/"+entry+"/status", body)
		}

		for _, value := range []string{"abc", "1.5", "0", "11", "-1", "1,0"} {
			f.want(save(value, "register"), 400, "invalid_value")
			f.want(submit("2023-24", value, "register", "submitted"), 400, "invalid_value")
			f.want(submit("2023-24", value, "register", "draft"), 400, "invalid_value")
		}
		f.want(save("abc", ""), 400, "invalid_value")
		f.want(save("5", ""), 400, "evidence_required")
		f.want(submit("2023-24", "5", "  ", "submitted"), 400, "evidence_required")
		if got := entries(); got != "[]" {
			f.t.Fatalf("a refused value was stored: %s", got)
		}

		r := f.want(submit("2022-23", "5", "", "draft"), 201, "")
		draftEntry := id(f, r)
		f.want(review(draftEntry, "submitted", nil), 400, "evidence_required")

		first := id(f, f.want(submit("2023-24", "5", "register", "submitted"), 201, ""))
		second := id(f, f.want(submit("2021-22", "6", "register", "submitted"), 201, ""))
		f.want(save("7", "register"), 200, "")
		f.want(save("7", "register"), 200, "")
		f.want(save("7", ""), 400, "evidence_required")

		// The definition tightens: what is stored no longer fits it.
		def["min_value"], def["max_value"] = 100, nil
		f.want(f.call(admin, "POST", "/elements/"+checked+"/versions", map[string]any{"expected_version_no": 1, "definition": def}), 201, "")
		before := entries()
		f.want(save("8", "register"), 400, "invalid_value")
		if entries() != before {
			f.t.Error("a refused value was stored")
		}
		f.want(review(draftEntry, "submitted", nil), 400, "invalid_value")
		rejected := f.want(review(first, "rejected", nil), 200, "")
		f.want(review(first, "submitted", nil), 400, "invalid_value")
		if rejected.body["metric_value"] != "5" {
			f.t.Errorf("the old value changed: %s", rejected.raw)
		}
		seen := scalar(f, `SELECT e.j ->> 'updated_at' FROM public.data_items i
			CROSS JOIN LATERAL jsonb_array_elements(i.entries) AS e (j) WHERE e.j ->> 'id' = $1`, second)
		f.want(review(second, "verified", seen), 200, "")
		f.want(review(second, "submitted", nil), 409, "verified_value_locked")

		// The workspace's verify button on the owner's latest value.
		mine := f.want(f.call(ann, "GET", "/workspace/items", nil), 200, "")
		var lastEdited any
		for _, it := range list(mine) {
			if row := it.(map[string]any); row["id"] == item {
				lastEdited = row["last_edited_at"]
			}
		}
		f.want(f.call(admin, "POST", "/workspace/items/"+item+"/verify", map[string]any{"seen_at": lastEdited}), 200, "")
	})

	step("mapping checks the values already there", func(f *fullStack) {
		def := definition("Fitted value")
		def["max_value"] = 10
		fitted := id(f, f.want(f.call(admin, "POST", "/elements", map[string]any{"code": "M2_FITTED", "definition": def}), 201, ""))
		old := strings.SplitN(scalar(f, `SELECT id::text || '|' || framework || '|' || code FROM public.data_items
			WHERE framework <> 'DICTIONARY' AND attribute_id IS NULL AND active AND NOT entries_frozen
			AND jsonb_array_length(entries) = 0 AND jsonb_array_length(owners) = 0
			AND unit NOT IN ('%', 'percent', 'ratio') ORDER BY code LIMIT 1`), "|", 3)
		item, framework, code := old[0], old[1], old[2]
		f.exec(`UPDATE public.data_items SET unit = 'count' WHERE id = $1`, item)
		entry := id(f, f.want(f.call(admin, "POST", "/submissions", map[string]any{"framework_code": framework, "element_code": code,
			"metric_label": "Old", "metric_value": "11", "reporting_period": "2024-25", "status": "submitted"}), 201, ""))
		mapIt := func() fsResponse {
			return f.call(admin, "POST", "/items/"+item+"/map", map[string]string{"attribute_id": fitted})
		}
		r := f.want(mapIt(), 409, "values_do_not_fit")
		if r.body["message"] != "Some values on this item do not fit the attribute. Correct or reject them first." {
			f.t.Errorf("message: %s", r.raw)
		}
		internal(f, r)
		f.want(f.call(admin, "PATCH", "/submissions/"+entry+"/status", map[string]any{"status": "rejected", "review_note": "Wrong"}), 200, "")
		f.want(mapIt(), 204, "")
	})

	step("a calculated value is not typed in", func(f *fullStack) {
		send := func(framework, code string) fsResponse {
			return f.call(admin, "POST", "/submissions", map[string]any{"framework_code": framework, "element_code": code,
				"metric_label": "Typed", "metric_value": "1", "reporting_period": "2025-26", "status": "submitted"})
		}
		before := scalar(f, `SELECT count(*)::text FROM public.data_items`)
		f.want(send("NIRF", "M2_DERIVED"), 409, "calculated_value")

		formatID := scalar(f, `SELECT COALESCE((SELECT id::text FROM public.formats WHERE code = 'NIRF'), '')`)
		if formatID == "" {
			formatID = id(f, f.want(f.call(admin, "POST", "/formats", map[string]any{"code": "NIRF", "name": "NIRF"}), 201, ""))
		}
		fv := id(f, f.want(f.call(admin, "POST", "/formats/"+formatID+"/versions", map[string]any{"edition": "T1", "college_category": "university"}), 201, ""))
		leaf := id(f, f.want(f.call(admin, "POST", "/format-versions/"+fv+"/nodes", map[string]any{"level": 1, "code": "T", "title": "Top", "marks": 10}), 201, ""))
		f.want(f.call(admin, "PUT", "/format-versions/"+fv+"/mappings", map[string]any{"mappings": []any{
			map[string]any{"derived_value_id": derived, "node_id": leaf, "code": "QP.1"}}}), 200, "")
		f.want(send("NIRF", "QP.1"), 404, "unknown_item")
		f.want(f.call(admin, "POST", "/format-versions/"+fv+"/publish", map[string]any{"make_current": true}), 204, "")
		f.want(send("NIRF", "QP.1"), 409, "calculated_value")
		f.want(send("NAAC", "QP.1"), 404, "unknown_item")
		if after := scalar(f, `SELECT count(*)::text FROM public.data_items`); after != before {
			f.t.Errorf("items went from %s to %s", before, after)
		}
	})

	step("bad input never shows internal text", func(f *fullStack) {
		long := strings.Repeat("x", 3000)
		for _, c := range []struct {
			method, path string
			body         any
		}{
			{"GET", "/elements/abc", nil}, {"GET", "/elements/'%20OR%201=1--", nil}, {"GET", "/elements?group=abc", nil},
			{"GET", "/elements?cursor=%25%25", nil}, {"GET", "/elements?limit=-1", nil}, {"GET", "/elements?limit=99999999999999999999", nil},
			{"GET", "/elements?q=%00", nil}, {"GET", "/formulas?format_version=abc", nil},
			{"GET", "/format-versions/abc/tree", nil}, {"POST", "/elements", []int{1}}, {"POST", "/elements", nil},
			{"POST", "/elements", map[string]any{"code": "BIG_ONE", "definition": definition(long)}},
			{"POST", "/elements", map[string]any{"code": "BAD_ID", "definition": map[string]any{"name": "Bad", "unit_id": "x"}}},
			{"POST", "/groups", map[string]any{"name": "Huge", "sort_order": 1 << 40}},
			{"POST", "/groups", map[string]any{"name": "nul\x00"}},
			{"POST", "/units", map[string]any{"code": long}},
			{"POST", "/formats", map[string]any{"code": "M2F", "name": "Duplicate"}},
			{"POST", "/elements/" + held + "/versions", map[string]any{"expected_version_no": 1 << 40, "definition": definition("Big")}},
			{"POST", "/formats/" + format + "/versions", map[string]any{"edition": long, "college_category": "university"}},
			{"POST", "/format-versions/" + draft + "/nodes", map[string]any{"level": 1, "code": "H", "title": "t", "marks": 999999.999}},
			{"POST", "/format-versions/" + draft + "/nodes", map[string]any{"level": 1, "code": "H", "title": "t", "marks": 1, "sort_order": 1 << 40}},
			{"PUT", "/college-profile", map[string]any{"name": long, "aishe_code": nil, "address": nil, "category": nil}},
		} {
			r := f.call(admin, c.method, c.path, c.body)
			if r.code >= 500 || r.code < 400 && c.method != "GET" {
				f.t.Errorf("%s %s: %d %s", c.method, c.path, r.code, r.raw)
			}
			internal(f, r)
		}
		f.want(f.call(admin, "POST", "/elements", map[string]any{"code": "BIG_BODY", "definition": definition(strings.Repeat("x", 100_000))}), 413, "payload_too_large")

		// A broken database answers without saying how it broke.
		f.exec(`ALTER TABLE public.units RENAME TO units_broken`)
		defer f.exec(`ALTER TABLE public.units_broken RENAME TO units`)
		for _, token := range []string{admin, ann} {
			r := f.call(token, "GET", "/units", nil)
			if r.code != 500 {
				f.t.Errorf("broken: %d %s", r.code, r.raw)
			}
			internal(f, r)
			if strings.Contains(r.raw, "units") {
				f.t.Errorf("the table is named: %s", r.raw)
			}
		}
	})

	// Not a step, so that the later ones still run.
	t.Run("search text that is not UTF-8 is a bad request", func(t *testing.T) {
		g := *f
		g.t = t
		g.want(g.call(admin, "GET", "/elements?q=%FF", nil), 400, "bad_request")
	})

	step("a disabled owner reads nothing", func(f *fullStack) {
		f.want(f.call(admin, "PATCH", "/admin/users/"+annID, map[string]bool{"active": false}), 200, "")
		for _, c := range reads {
			f.want(f.call(ann, c[0], path(c[1]), nil), 403, "account_inactive")
		}
	})
}
