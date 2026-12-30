package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// The fourteen Module 1 rule tests. Each rule is checked through the API and again
// directly in the database under the same person's identity (role ssdf_app, the role
// the application connects with). Test data only: one admin, two owners, four items.

// dbAs runs one statement as that person and rolls it back.
func (f *fullStack) dbAs(userID, query string, args ...any) (int, error) {
	f.t.Helper()
	ctx := context.Background()
	tx, err := f.sql.Begin(ctx)
	if err != nil {
		f.t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `SET LOCAL ROLE ssdf_app`); err != nil {
		f.t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `SELECT set_config('app.user_id', $1, true)`, userID); err != nil {
		f.t.Fatal(err)
	}
	tag, err := tx.Exec(ctx, query, args...)
	return int(tag.RowsAffected()), err
}

// dbRefuses fails the test unless the database errors or touches no row.
func (f *fullStack) dbRefuses(userID, query string, args ...any) {
	f.t.Helper()
	if n, err := f.dbAs(userID, query, args...); err == nil && n > 0 {
		f.t.Errorf("the database allowed: %s", query)
	}
}

func (f *fullStack) dbAllows(userID, query string, args ...any) {
	f.t.Helper()
	if n, err := f.dbAs(userID, query, args...); err != nil || n == 0 {
		f.t.Errorf("the database refused (%d rows, %v): %s", n, err, query)
	}
}

func (f *fullStack) exec(query string, args ...any) {
	f.t.Helper()
	if _, err := f.sql.Exec(context.Background(), query, args...); err != nil {
		f.t.Fatal(err)
	}
}

const (
	sqlSaveValue = `SELECT app.save_item_value($1::uuid, '2025-26', '7', '')`
	sqlReadItem  = `SELECT 1 FROM public.data_items WHERE id = $1::uuid`
)

func TestModule1Rules(t *testing.T) {
	f := newFullStack(t)
	ctx := context.Background()
	const (
		adminEmail = "rules.admin@example.edu"
		annEmail   = "rules.ann@example.edu"
		benEmail   = "rules.ben@example.edu"
	)
	adminID := f.auth.add(ctx, adminEmail, fsPassword(adminEmail))
	f.exec(`SELECT app.bootstrap_first_admin($1::uuid, 'Test Admin', $2)`, adminID, adminEmail)
	f.age(time.Minute)
	admin := f.login(adminEmail, fsPassword(adminEmail))
	f.age(0)
	annID, _ := f.invite(admin, annEmail, "owner")
	benID, _ := f.invite(admin, benEmail, "owner")

	var ids []string
	for id := range f.items(admin, "/admin/ownership?unowned=true") {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	x, y, z := ids[0], ids[1], ids[2]
	today := time.Now().In(time.FixedZone("IST", 19800)).Format("2006-01-02")
	assign := func(owner string, items ...string) {
		f.want(f.call(admin, "POST", "/admin/ownership/assign", map[string]any{
			"item_ids": items, "owner_id": owner, "deputy_id": nil, "start_date": today, "end_date": nil,
		}), 200, "")
	}
	assign(annID, x, y)
	assign(benID, z)

	rule := func(name string, fn func(f *fullStack)) {
		t.Run(name, func(t *testing.T) {
			g := *f
			g.t = t
			fn(&g)
		})
	}
	signIn := func(f *fullStack, email, password string) fsResponse {
		return f.call("", "POST", "/auth/login", map[string]string{"identifier": email, "password": password})
	}
	// add invites a person who has not signed in yet.
	add := func(f *fullStack, email string) (id, oneTime string) {
		r := f.want(f.call(admin, "POST", "/admin/users", map[string]string{"email": email, "full_name": "Test Person", "role": "owner"}), 201, "")
		return r.body["user"].(map[string]any)["id"].(string), f.mail.oneTimePassword(email)
	}
	// loggedWithRef checks that the refusal just shown is in the log under its reference.
	loggedWithRef := func(f *fullStack, r fsResponse, actorID string) {
		f.t.Helper()
		ref := r.header.Get("X-Request-Id")
		if ref == "" || f.count(`SELECT count(*) FROM public.activity_log
			WHERE action = 'access.denied' AND actor_id = $1 AND detail->>'request_id' = $2 AND ip IS NOT NULL`, actorID, ref) != 1 {
			f.t.Errorf("refusal %q is not in the activity log", ref)
		}
	}

	rule("01 new person must set their own password", func(f *fullStack) {
		const email = "rules.new@example.edu"
		id, oneTime := add(f, email)
		assign(id, ids[3])
		tok := f.login(email, oneTime)
		loggedWithRef(f, f.want(f.call(tok, "GET", "/workspace/items", nil), 403, "password_change_required"), id)
		f.dbRefuses(id, sqlSaveValue, ids[3])
		f.dbRefuses(id, sqlReadItem, ids[3])
		f.want(f.call(tok, "POST", "/auth/change-password", map[string]string{"new_password": fsPassword(email)}), 204, "")
		f.want(f.call(f.login(email, fsPassword(email)), "GET", "/workspace/items", nil), 200, "")
		f.dbAllows(id, sqlSaveValue, ids[3])
	})

	rule("02 expired temporary password is refused", func(f *fullStack) {
		const email = "rules.late@example.edu"
		id, oneTime := add(f, email)
		tok := f.login(email, oneTime)
		f.exec(`UPDATE public.users SET temp_password_expires_at = now() - interval '1 minute' WHERE id = $1`, id)
		f.want(signIn(f, email, oneTime), 403, "temp_password_expired")
		f.want(f.call(tok, "POST", "/auth/change-password", map[string]string{"new_password": fsPassword(email)}), 403, "temp_password_expired")
		assign(id, ids[4])
		f.dbRefuses(id, sqlSaveValue, ids[4])
	})

	rule("03 faked role or ownership is refused", func(f *fullStack) {
		ann := f.login(annEmail, fsPassword(annEmail))
		forged, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
			"sub": annID, "aud": "authenticated", "iss": f.auth.srv.URL + "/auth/v1", "exp": time.Now().Add(time.Hour).Unix(),
			"app_metadata": map[string]any{"role": "admin"}, "user_role": "admin",
		}).SignedString([]byte("not-the-secret"))
		f.want(f.call(forged, "GET", "/admin/users", nil), 401, "unauthorized")
		f.want(f.call(ann, "PATCH", "/admin/users/"+annID, map[string]any{"role": "admin", "is_admin": true}), 403, "forbidden")
		if r := f.call(ann, "PUT", "/workspace/items/"+z, map[string]any{"value_text": "9", "evidence_note": "", "owner_id": annID}); r.code < 400 {
			f.t.Errorf("a claimed ownership was accepted: %s", r.raw)
		}
		f.dbRefuses(annID, `UPDATE public.users SET is_admin = true WHERE id = $1::uuid`, annID)
		f.dbRefuses(annID, `UPDATE public.data_items SET owners = '[]' WHERE id = $1::uuid`, z)
		f.dbRefuses(annID, `SELECT app.assign_item_owners(ARRAY[$1::uuid], $2::uuid, NULL, app.today(), NULL)`, z, annID)
	})

	rule("04 owner cannot change another owner's item", func(f *fullStack) {
		ann := f.login(annEmail, fsPassword(annEmail))
		f.want(f.call(ann, "PUT", "/workspace/items/"+z, map[string]string{"value_text": "9", "evidence_note": ""}), 403, "forbidden")
		if got := f.items(ann, "/workspace/items"); got[z] != nil {
			f.t.Error("another owner's item is visible")
		}
		f.dbRefuses(annID, sqlSaveValue, z)
		f.dbRefuses(annID, sqlReadItem, z)
		f.dbAllows(annID, sqlSaveValue, x)
	})

	rule("05 disabled person is refused at once", func(f *fullStack) {
		const email = "rules.off@example.edu"
		id, tok := f.invite(admin, email, "owner")
		assign(id, ids[5])
		f.want(f.call(tok, "GET", "/workspace/items", nil), 200, "")
		f.want(f.call(admin, "PATCH", "/admin/users/"+id, map[string]bool{"active": false}), 200, "")
		loggedWithRef(f, f.want(f.call(tok, "GET", "/workspace/items", nil), 403, "account_inactive"), id)
		f.dbRefuses(id, sqlSaveValue, ids[5])
		f.dbRefuses(id, sqlReadItem, ids[5])
	})

	rule("06 password change or reset ends old sessions", func(f *fullStack) {
		const email = "rules.pw@example.edu"
		id, _ := f.invite(admin, email, "owner")
		cutoff := func() (at time.Time) {
			if err := f.sql.QueryRow(ctx, `SELECT sessions_valid_after FROM app.get_access_state($1::uuid)`, id).Scan(&at); err != nil {
				f.t.Fatal(err)
			}
			return at
		}
		session := func(pw string) string {
			f.age(time.Minute)
			defer f.age(0)
			return f.login(email, pw)
		}
		// The sessions below are a minute old, so move the earlier cutoff further back.
		f.exec(`UPDATE public.users SET sessions_valid_after = now() - interval '1 hour' WHERE id = $1`, id)
		f.exec(`DELETE FROM public.activity_log WHERE action = 'auth.password_changed' AND target_id = $1`, id)

		check := func(how, old string, start time.Time) {
			if r := f.call(old, "GET", "/profile/me", nil); r.code != 401 {
				f.t.Errorf("%s: the old session still works (%d)", how, r.code)
			}
			if got := cutoff(); got.Before(start.Truncate(time.Second)) {
				f.t.Errorf("%s: the database cutoff did not move (%v)", how, got)
			}
		}
		old, start := session(fsPassword(email)), time.Now()
		f.want(f.call(f.login(email, fsPassword(email)), "POST", "/auth/change-password",
			map[string]string{"current_password": fsPassword(email), "new_password": "Copper#Violin-31-Q"}), 204, "")
		check("change", old, start)

		f.exec(`UPDATE public.users SET sessions_valid_after = now() - interval '1 hour' WHERE id = $1`, id)
		f.exec(`DELETE FROM public.activity_log WHERE action = 'auth.password_changed' AND target_id = $1`, id)
		old, start = session("Copper#Violin-31-Q"), time.Now()
		// Changed straight in Supabase, without the application.
		f.exec(`UPDATE auth.users SET encrypted_password = 'changed-outside-the-app' WHERE id = $1`, id)
		check("change made outside the app", old, start)

		f.exec(`UPDATE public.users SET sessions_valid_after = now() - interval '1 hour' WHERE id = $1`, id)
		f.exec(`DELETE FROM public.activity_log WHERE action = 'auth.password_changed' AND target_id = $1`, id)
		f.age(time.Minute)
		f.auth.mu.Lock()
		f.auth.users[id].password = "Copper#Violin-41-Q" // what Supabase holds after the change above
		f.auth.mu.Unlock()
		old, start = f.login(email, "Copper#Violin-41-Q"), time.Now()
		f.age(0)
		f.want(f.call("", "POST", "/auth/forgot-password", map[string]string{"email": email}), 202, "")
		var link *url.URL
		select {
		case msg := <-f.mail.resets:
			link, _ = url.Parse(msg.ResetURL)
		case <-time.After(10 * time.Second):
			f.t.Fatal("no reset email")
		}
		f.want(f.call("", "POST", "/auth/reset-password", map[string]string{
			"token": strings.TrimPrefix(link.Fragment, "token="), "new_password": "Copper#Violin-51-Q",
		}), 204, "")
		check("forgotten-password reset", old, start)
	})

	rule("07 last admin cannot be disabled or demoted", func(f *fullStack) {
		for _, body := range []map[string]any{{"active": false}, {"role": "owner"}} {
			if r := f.call(admin, "PATCH", "/admin/users/"+adminID, body); r.code < 400 {
				f.t.Errorf("%v: %s", body, r.raw)
			}
		}
		f.dbRefuses(adminID, `UPDATE public.users SET active = false WHERE id = $1::uuid`, adminID)
		f.dbRefuses(adminID, `UPDATE public.users SET is_admin = false WHERE id = $1::uuid`, adminID)
		for _, q := range []string{`UPDATE public.users SET active = false WHERE id = $1`, `UPDATE public.users SET is_admin = false WHERE id = $1`, `DELETE FROM public.users WHERE id = $1`} {
			if _, err := f.sql.Exec(ctx, q, adminID); err == nil {
				f.t.Errorf("even the database owner could run: %s", q)
			}
		}
		f.want(f.call(admin, "GET", "/admin/users", nil), 200, "")
	})

	rule("08 ten wrong passwords cause a delay, never a permanent lock", func(f *fullStack) {
		const email = "rules.slow@example.edu"
		id, _ := f.invite(admin, email, "owner")
		for i := range 9 {
			if r := signIn(f, email, "wrong"); r.code != 401 {
				f.t.Fatalf("attempt %d: %d %s", i+1, r.code, r.raw)
			}
		}
		f.want(signIn(f, email, "wrong"), 429, "too_many_attempts") // the tenth
		r := signIn(f, email, fsPassword(email))
		if r.code != 429 || r.body["retry_after_seconds"] == nil {
			f.t.Fatalf("no delay after ten: %d %s", r.code, r.raw)
		}
		if n := f.count(`SELECT app.count_recent_login_failures($1, interval '10 minutes')`, email); n != 10 {
			f.t.Errorf("the database counts %d failures", n)
		}
		// Let the ten minutes pass.
		f.exec(`SET session_replication_role = replica`)
		f.exec(`UPDATE public.activity_log SET at = at - interval '11 minutes' WHERE action LIKE 'login.%' AND (target_id = $1 OR detail->>'email' = $2)`, id, email)
		f.exec(`SET session_replication_role = origin`)
		f.login(email, fsPassword(email))
		if f.count(`SELECT count(*) FROM public.users WHERE id = $1 AND active`, id) != 1 {
			f.t.Error("the account was disabled")
		}
	})

	rule("wrong current passwords are limited like sign-ins", func(f *fullStack) {
		const email = "rules.guess@example.edu"
		id, tok := f.invite(admin, email, "owner")
		change := func(current string) fsResponse {
			return f.call(tok, "POST", "/auth/change-password",
				map[string]string{"current_password": current, "new_password": "Copper#Violin-61-Q"})
		}
		for range 10 {
			if r := change("Wrong#Guess-000-Q"); r.code != 400 && r.code != 429 {
				f.t.Fatalf("guess: %d %s", r.code, r.raw)
			}
		}
		f.want(change(fsPassword(email)), 429, "too_many_attempts")
		f.want(signIn(f, email, fsPassword(email)), 429, "too_many_attempts")
		if n := f.count(`SELECT app.count_recent_login_failures($1, interval '10 minutes')`, email); n != 10 {
			f.t.Errorf("the database counts %d failures", n)
		}
		if f.count(`SELECT count(*) FROM public.users WHERE id = $1 AND active`, id) != 1 {
			f.t.Error("the account was disabled")
		}
	})

	rule("09 owner is refused admin actions", func(f *fullStack) {
		ann := f.login(annEmail, fsPassword(annEmail))
		for _, c := range [][2]string{{"GET", "/admin/users"}, {"POST", "/admin/users"}, {"GET", "/admin/ownership"}, {"POST", "/admin/handover/execute"}} {
			loggedWithRef(f, f.want(f.call(ann, c[0], c[1], map[string]string{}), 403, "forbidden"), annID)
		}
		f.dbRefuses(annID, `SELECT app.handover_ownership($1::uuid, $2::uuid)`, benID, annID)
		f.dbRefuses(annID, `SELECT app.end_item_ownership($1::uuid)`, z)
		f.dbRefuses(annID, `UPDATE public.users SET active = false WHERE id = $1::uuid`, benID)
		f.dbRefuses(annID, `INSERT INTO public.users (id, full_name, email) VALUES (gen_random_uuid(), 'x', 'x@example.edu')`)
	})

	rule("10 hand-over moves all items or none", func(f *fullStack) {
		const fromEmail = "rules.from@example.edu"
		from, _ := f.invite(admin, fromEmail, "owner")
		assign(from, ids[6], ids[7], ids[8])
		held := func() int {
			return f.count(`SELECT count(*) FROM app.v_assignments WHERE user_id = $1 AND revoked_at IS NULL`, from)
		}
		// Fail on the last of the three rows, after the others have been written.
		f.exec(fmt.Sprintf(`CREATE FUNCTION public.test_break() RETURNS trigger LANGUAGE plpgsql AS $$
			BEGIN IF NEW.id = '%s' THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$;
			CREATE TRIGGER test_break BEFORE UPDATE ON public.data_items FOR EACH ROW EXECUTE FUNCTION public.test_break()`, ids[8]))
		defer f.exec(`DROP TRIGGER IF EXISTS test_break ON public.data_items; DROP FUNCTION IF EXISTS public.test_break()`)
		both := map[string]string{"from_user_id": from, "to_user_id": benID}
		if r := f.call(admin, "POST", "/admin/handover/execute", both); r.code < 400 {
			f.t.Fatalf("the broken hand-over reported success: %s", r.raw)
		}
		f.dbRefuses(adminID, `SELECT app.handover_ownership($1::uuid, $2::uuid)`, from, benID)
		if n := held(); n != 3 {
			f.t.Errorf("%d of 3 items left with the old owner", n)
		}
		f.exec(`DROP TRIGGER test_break ON public.data_items`)
		f.want(f.call(admin, "POST", "/admin/handover/execute", both), 200, "")
		if n := held(); n != 0 {
			f.t.Errorf("%d items did not move", n)
		}
	})

	rule("12 failed sign-ins all look the same", func(f *fullStack) {
		const email = "rules.gone@example.edu"
		id, _ := f.invite(admin, email, "owner")
		f.want(f.call(admin, "PATCH", "/admin/users/"+id, map[string]bool{"active": false}), 200, "")
		shape := func(r fsResponse) string {
			delete(r.body, "request_id")
			b, _ := json.Marshal(r.body)
			return fmt.Sprintf("%d %s", r.code, b)
		}
		unknown := shape(signIn(f, "rules.nobody@example.edu", "wrong"))
		for name, r := range map[string]fsResponse{"wrong password": signIn(f, annEmail, "wrong"), "disabled, wrong password": signIn(f, email, "wrong")} {
			if got := shape(r); got != unknown {
				f.t.Errorf("%s: %s, unknown email: %s", name, got, unknown)
			}
		}
		// Only someone who knows the password is told that the account is disabled.
		f.want(signIn(f, email, fsPassword(email)), 403, "account_inactive")
		f.dbRefuses(id, sqlReadItem, x)
	})

	rule("13 person with history cannot be deleted", func(f *fullStack) {
		f.want(f.call(admin, "DELETE", "/admin/users/"+annID, nil), 409, "user_has_history")
		for _, q := range []string{`DELETE FROM public.users WHERE id = $1`, `DELETE FROM auth.users WHERE id = $1`} {
			if _, err := f.sql.Exec(ctx, q, annID); err == nil {
				f.t.Errorf("deleted by: %s", q)
			}
		}
		f.dbRefuses(adminID, `DELETE FROM public.users WHERE id = $1::uuid`, annID)
	})

	rule("14 resent invitation replaces the old password", func(f *fullStack) {
		const email = "rules.again@example.edu"
		id, first := add(f, email)
		f.want(f.call(admin, "POST", "/admin/users/"+id+"/resend-invite", nil), 200, "")
		second := f.mail.oneTimePassword(email)
		if first == second {
			f.t.Fatal("the password did not change")
		}
		f.want(signIn(f, email, first), 401, "invalid_credentials")
		f.want(signIn(f, email, second), 200, "")
	})

	// Last, so that it covers everything the other rules did.
	rule("11 every action is logged with who, what, when and address", func(f *fullStack) {
		rows, err := f.sql.Query(ctx, `SELECT action, count(*),
				count(*) FILTER (WHERE at IS NULL),
				count(*) FILTER (WHERE ip IS NULL),
				count(*) FILTER (WHERE actor_id IS NULL)
			FROM public.activity_log GROUP BY action ORDER BY action`)
		if err != nil {
			f.t.Fatal(err)
		}
		defer rows.Close()
		var seen []string
		for rows.Next() {
			var action string
			var n, noTime, noIP, noActor int
			if err := rows.Scan(&action, &n, &noTime, &noIP, &noActor); err != nil {
				f.t.Fatal(err)
			}
			seen = append(seen, action)
			f.t.Logf("%-28s rows %3d, without time %d, address %d, person %d", action, n, noTime, noIP, noActor)
		}
		rows.Close()
		all := strings.Join(seen, " ")
		for _, want := range []string{"login.success", "login.failure", "access.denied", "user.password_changed", "reset", "ownership.", "user."} {
			if !strings.Contains(all, want) {
				f.t.Errorf("nothing logged for %q", want)
			}
		}
		// Everything done through the application carries an address and a time. The row the
		// database writes when Supabase stores a new password has neither person nor address.
		if n := f.count(`SELECT count(*) FROM public.activity_log
			WHERE action <> 'auth.password_changed' AND action <> 'user.bootstrap'
			  AND actor_id <> $1 AND (ip IS NULL OR at IS NULL)`, adminID); n != 0 {
			f.t.Errorf("%d rows without address or time", n)
		}
		if n := f.count(`SELECT count(*) FROM public.activity_log WHERE ip IS NULL AND actor_id = $1 AND action NOT LIKE '%bootstrap%'`, adminID); n != 0 {
			f.t.Errorf("%d admin rows without an address", n)
		}
		secrets := []string{"Copper#Violin-31-Q", "Copper#Violin-51-Q", fsPassword(adminEmail), fsPassword(annEmail), fsPassword(benEmail)}
		for _, m := range f.mail.invites {
			secrets = append(secrets, m.TempPassword)
		}
		for _, s := range secrets {
			if f.count(`SELECT count(*) FROM public.activity_log a WHERE strpos(a::text, $1) > 0`, s) != 0 || strings.Contains(f.logs.String(), s) {
				f.t.Fatal("a password is in a log")
			}
		}
	})
}
