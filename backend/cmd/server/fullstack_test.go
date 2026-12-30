package main

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/config"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/mailer"
)

// The full-stack test drives the real router, handlers and repositories against a real
// PostgreSQL with the real db/module1.sql. Only Supabase Auth and email are faked.
// It runs when TEST_PG_ADMIN_URL names a local superuser connection, for example
// postgres://postgres@localhost:5432/postgres, and uses its own throwaway database.

const fsJWTSecret = "full-stack-test-secret-not-a-real-secret"

type fsUser struct{ id, email, password string }

type fsSupabase struct {
	mu           sync.Mutex
	srv          *httptest.Server
	admin        *pgx.Conn
	users        map[string]*fsUser // by id
	age          time.Duration      // how long ago issued tokens were created
	failPassword bool
}

func (f *fsSupabase) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	ctx := r.Context()
	reply := func(status int, v any) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(v)
	}
	var in struct{ Email, Password string }
	_ = json.NewDecoder(r.Body).Decode(&in)

	switch path := strings.TrimPrefix(r.URL.Path, "/auth/v1"); {
	case path == "/token":
		for _, u := range f.users {
			if u.email != in.Email || u.password != in.Password {
				continue
			}
			iat := time.Now().Add(-f.age)
			event := fmt.Sprintf(`{"user_id":%q,"claims":{"app_metadata":{}}}`, u.id)
			var out []byte
			if err := f.admin.QueryRow(ctx, `SELECT public.custom_access_token_hook($1::jsonb)::text`, event).Scan(&out); err != nil {
				reply(500, map[string]string{"error": err.Error()})
				return
			}
			var hook struct {
				Claims map[string]any  `json:"claims"`
				Error  json.RawMessage `json:"error"`
			}
			_ = json.Unmarshal(out, &hook)
			if len(hook.Error) > 0 {
				var e struct{ Message string }
				_ = json.Unmarshal(hook.Error, &e)
				reply(403, map[string]any{"code": 403, "error_code": "hook_payload_invalid", "msg": e.Message})
				return
			}
			claims := jwt.MapClaims(hook.Claims)
			claims["sub"], claims["email"] = u.id, u.email
			claims["iss"], claims["aud"] = f.srv.URL+"/auth/v1", "authenticated"
			claims["iat"], claims["exp"] = iat.Unix(), time.Now().Add(time.Hour).Unix()
			tok, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(fsJWTSecret))
			reply(200, map[string]any{"access_token": tok, "refresh_token": "r", "expires_in": 3600, "token_type": "bearer"})
			return
		}
		reply(400, map[string]string{"error": "invalid_grant", "error_code": "invalid_credentials"})
	case path == "/user": // supabase-js reads the user after it is given a session
		claims := jwt.MapClaims{}
		_, err := jwt.ParseWithClaims(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "), claims,
			func(*jwt.Token) (any, error) { return []byte(fsJWTSecret), nil })
		if err != nil {
			reply(401, map[string]string{"error": "bad_jwt"})
			return
		}
		reply(200, map[string]any{"id": claims["sub"], "email": claims["email"], "aud": "authenticated", "app_metadata": claims["app_metadata"]})
	case path == "/admin/users" && r.Method == http.MethodPost:
		reply(200, map[string]string{"id": f.add(ctx, in.Email, in.Password), "email": in.Email})
	case strings.HasPrefix(path, "/admin/users/") && r.Method == http.MethodPut:
		if f.failPassword {
			reply(500, map[string]string{"error": "down"})
			return
		}
		u := f.users[strings.TrimPrefix(path, "/admin/users/")]
		if u == nil {
			reply(404, map[string]string{"error": "not_found"})
			return
		}
		if in.Password != "" {
			u.password = in.Password
			// GoTrue stores a new hash, which the database watches.
			if _, err := f.admin.Exec(ctx, `UPDATE auth.users SET encrypted_password = gen_random_uuid()::text WHERE id = $1`, u.id); err != nil {
				reply(500, map[string]string{"error": "update_failed"})
				return
			}
		}
		reply(200, map[string]string{"id": u.id})
	case strings.HasPrefix(path, "/admin/users/") && r.Method == http.MethodDelete:
		id := strings.TrimPrefix(path, "/admin/users/")
		if _, err := f.admin.Exec(ctx, `DELETE FROM auth.users WHERE id = $1`, id); err != nil {
			reply(500, map[string]string{"error": "delete_failed"})
			return
		}
		delete(f.users, id)
		reply(200, map[string]string{})
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (f *fsSupabase) add(ctx context.Context, email, password string) string {
	var id string
	if err := f.admin.QueryRow(ctx, `INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), $1) RETURNING id::text`, email).Scan(&id); err != nil {
		panic(err)
	}
	f.users[id] = &fsUser{id: id, email: email, password: password}
	return id
}

type fsMailer struct {
	mu      sync.Mutex
	invites []mailer.InviteEmail
	resets  chan mailer.PasswordResetEmail
}

func (m *fsMailer) SendInvite(_ context.Context, e mailer.InviteEmail) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.invites = append(m.invites, e)
	return nil
}

func (m *fsMailer) SendPasswordReset(_ context.Context, e mailer.PasswordResetEmail) error {
	m.resets <- e
	return nil
}

func (m *fsMailer) oneTimePassword(email string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := len(m.invites) - 1; i >= 0; i-- {
		if m.invites[i].ToEmail == email {
			return m.invites[i].TempPassword
		}
	}
	return ""
}

type fullStack struct {
	t      *testing.T
	router http.Handler
	sql    *pgx.Conn
	auth   *fsSupabase
	mail   *fsMailer
	logs   *syncBuffer
}

type syncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

type fsResponse struct {
	code   int
	header http.Header
	raw    string
	body   map[string]any
}

func (f *fullStack) call(token, method, path string, body any) fsResponse {
	f.t.Helper()
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			f.t.Fatal(err)
		}
		rd = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, "/api/v1"+path, rd)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	f.router.ServeHTTP(rec, req)
	out := fsResponse{code: rec.Code, header: rec.Header(), raw: rec.Body.String()}
	_ = json.Unmarshal(rec.Body.Bytes(), &out.body)
	return out
}

func (f *fullStack) want(r fsResponse, code int, errCode string) fsResponse {
	f.t.Helper()
	got, _ := r.body["error"].(string)
	if r.code != code || got != errCode {
		f.t.Fatalf("got %d %q, want %d %q: %s\nlogs: %s", r.code, got, code, errCode, r.raw, f.logs)
	}
	return r
}

func (f *fullStack) login(email, password string) string {
	f.t.Helper()
	r := f.want(f.call("", "POST", "/auth/login", map[string]string{"identifier": email, "password": password}), 200, "")
	tok, _ := r.body["access_token"].(string)
	if tok == "" {
		f.t.Fatalf("no access token: %s", r.raw)
	}
	return tok
}

// invite adds a person and takes them through the forced password change.
func (f *fullStack) invite(admin, email, role string) (id, token string) {
	f.t.Helper()
	r := f.want(f.call(admin, "POST", "/admin/users", map[string]string{"email": email, "full_name": "Person " + email, "role": role}), 201, "")
	user, _ := r.body["user"].(map[string]any)
	if user == nil {
		user = r.body
	}
	id, _ = user["id"].(string)
	otp := f.mail.oneTimePassword(email)
	if id == "" || otp == "" {
		f.t.Fatalf("invite returned id %q, one-time password sent: %v: %s", id, otp != "", r.raw)
	}
	if strings.Contains(r.raw, otp) {
		f.t.Fatal("the one-time password is in the response")
	}
	tok := f.login(email, otp)
	f.want(f.call(tok, "GET", "/workspace/items", nil), 403, "password_change_required")
	f.want(f.call(tok, "POST", "/auth/change-password", map[string]string{"new_password": fsPassword(email)}), 204, "")
	f.want(f.call("", "POST", "/auth/login", map[string]string{"identifier": email, "password": otp}), 401, "invalid_credentials")
	return id, f.login(email, fsPassword(email))
}

func fsPassword(email string) string {
	return fmt.Sprintf("Granite!Lamp-%x-7Q", sha256.Sum256([]byte(email)))[:24]
}

// age makes sign-ins from now on return tokens issued that long ago.
func (f *fullStack) age(d time.Duration) {
	f.auth.mu.Lock()
	defer f.auth.mu.Unlock()
	f.auth.age = d
}

func (f *fullStack) count(query string, args ...any) int {
	f.t.Helper()
	var n int
	if err := f.sql.QueryRow(context.Background(), query, args...).Scan(&n); err != nil {
		f.t.Fatal(err)
	}
	return n
}

func newFullStack(t *testing.T) *fullStack {
	adminURL := os.Getenv("TEST_PG_ADMIN_URL")
	if adminURL == "" {
		t.Skip("TEST_PG_ADMIN_URL is not set")
	}
	u, err := url.Parse(adminURL)
	if err != nil {
		t.Fatal(err)
	}
	if h := u.Hostname(); h != "localhost" && h != "127.0.0.1" {
		t.Fatal("TEST_PG_ADMIN_URL must point at localhost")
	}
	ctx := context.Background()
	root, err := pgx.Connect(ctx, adminURL)
	if err != nil {
		t.Fatal(err)
	}
	name := fmt.Sprintf("acadiq_fullstack_%d", os.Getpid())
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
	for _, file := range []string{
		"tests/01_stub_auth.sql", "module1.sql", "module1_rules.sql",
	} {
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

	hookConn, err := pgx.Connect(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = hookConn.Close(ctx) })
	supa := &fsSupabase{admin: hookConn, users: map[string]*fsUser{}}
	supa.srv = httptest.NewServer(supa)
	t.Cleanup(supa.srv.Close)

	cfg, err := config.LoadFrom(func(k string) (string, bool) {
		v, ok := map[string]string{
			"APP_LOGIN_URL":  cmp.Or(os.Getenv("FULLSTACK_APP_URL"), "http://localhost:3000") + "/login",
			"ALLOWED_ORIGIN": cmp.Or(os.Getenv("FULLSTACK_APP_URL"), "http://localhost:3000"),
			"ENV":            "development", "SUPABASE_URL": supa.srv.URL, "SUPABASE_ANON_KEY": "anon",
			"SUPABASE_JWT_SECRET": fsJWTSecret, "SUPABASE_SERVICE_ROLE_KEY": "service",
		}[k]
		return v, ok
	})
	if err != nil {
		t.Fatal(err)
	}
	mail := &fsMailer{resets: make(chan mailer.PasswordResetEmail, 10)}
	logs := &syncBuffer{}
	logger := slog.New(slog.NewTextHandler(logs, nil))
	return &fullStack{
		t: t, sql: conn, auth: supa, mail: mail, logs: logs,
		router: NewRouter(newDependencies(cfg, db.NewPoolRunner(pool, 0), mail, logger)),
	}
}

func (f *fullStack) items(token, path string) map[string]map[string]any {
	f.t.Helper()
	r := f.want(f.call(token, "GET", path, nil), 200, "")
	list, ok := r.body["items"].([]any)
	if !ok {
		f.t.Fatalf("items is not a list: %s", r.raw)
	}
	out := map[string]map[string]any{}
	for _, it := range list {
		m := it.(map[string]any)
		out[m["id"].(string)] = m
	}
	return out
}

func TestFullStackModule1(t *testing.T) {
	f := newFullStack(t)
	ctx := context.Background()
	const adminEmail = "first.admin@example.edu"

	adminID := f.auth.add(ctx, adminEmail, fsPassword(adminEmail))
	if _, err := f.sql.Exec(ctx, `SELECT app.bootstrap_first_admin($1::uuid, 'First Admin', $2)`, adminID, adminEmail); err != nil {
		t.Fatal(err)
	}
	f.age(time.Minute)
	admin := f.login(adminEmail, fsPassword(adminEmail))
	f.age(0)
	annID, ann := f.invite(admin, "ann@example.edu", "owner")
	benID, ben := f.invite(admin, "ben@example.edu", "owner")

	step := func(name string, fn func(f *fullStack)) {
		if !t.Run(name, func(t *testing.T) {
			g := *f
			g.t = t
			fn(&g)
		}) {
			t.FailNow() // later steps build on this one
		}
	}
	day := func(offset int) string {
		return time.Now().In(time.FixedZone("IST", 19800)).AddDate(0, 0, offset).Format("2006-01-02")
	}
	assign := func(f *fullStack, items []string, owner, deputy any, start string, end any) fsResponse {
		return f.call(admin, "POST", "/admin/ownership/assign", map[string]any{
			"item_ids": items, "owner_id": owner, "deputy_id": deputy, "start_date": start, "end_date": end,
		})
	}

	var ids []string
	for id := range f.items(admin, "/admin/ownership?unowned=true") {
		ids = append(ids, id)
	}
	if len(ids) != 17 {
		t.Fatalf("%d items start without an owner, want 17", len(ids))
	}
	x, y, z := ids[0], ids[1], ids[2]

	step("owner is refused every admin route and the refusal is recorded", func(f *fullStack) {
		for _, c := range [][2]string{
			{"GET", "/admin/users"}, {"POST", "/admin/users"}, {"GET", "/admin/users/" + benID}, {"PATCH", "/admin/users/" + annID},
			{"PATCH", "/admin/users/bulk"}, {"DELETE", "/admin/users/" + benID}, {"POST", "/admin/users/" + benID + "/resend-invite"}, {"GET", "/admin/ownership"},
			{"POST", "/admin/ownership/assign"}, {"POST", "/admin/ownership/" + x + "/end"}, {"POST", "/admin/handover/preview"},
			{"POST", "/admin/handover/execute"},
			{"POST", "/workspace/items/" + x + "/verify"},
		} {
			before := f.count(`SELECT count(*) FROM public.activity_log WHERE action = 'access.denied' AND actor_id = $1`, annID)
			r := f.want(f.call(ann, c[0], c[1], map[string]string{}), 403, "forbidden")
			ref := r.header.Get("X-Request-Id")
			if ref == "" {
				f.t.Errorf("%v: no reference code", c)
			}
			if n := f.count(`SELECT count(*) FROM public.activity_log WHERE action = 'access.denied' AND actor_id = $1`, annID); n != before+1 {
				f.t.Errorf("%v: %d refusals recorded, want 1", c, n-before)
			}
		}
	})

	step("only admin and owner can be assigned", func(f *fullStack) {
		for _, role := range []string{"reviewer", "viewer", "guest", "root"} {
			r := f.call(admin, "PATCH", "/admin/users/"+annID, map[string]string{"role": role})
			if r.code != 400 {
				f.t.Errorf("role %s: %d %s", role, r.code, r.raw)
			}
		}
	})

	step("the last admin cannot be demoted or disabled", func(f *fullStack) {
		catID, cat := f.invite(admin, "cat@example.edu", "admin")
		f.want(f.call(cat, "PATCH", "/admin/users/"+adminID, map[string]bool{"active": false}), 200, "")
		f.want(f.call(admin, "GET", "/admin/users", nil), 403, "account_inactive")
		if n := f.count(`SELECT count(*) FROM public.activity_log WHERE action = 'access.denied' AND actor_id = $1`, adminID); n != 1 {
			f.t.Errorf("a disabled account's refusal was recorded %d times, want 1", n)
		}
		if r := f.call("", "POST", "/auth/login", map[string]string{"identifier": adminEmail, "password": fsPassword(adminEmail)}); r.code != 401 && r.code != 403 {
			f.t.Errorf("sign-in while disabled: %d %s", r.code, r.raw)
		}
		if r := f.call(cat, "PATCH", "/admin/users/"+catID, map[string]bool{"active": false}); r.code < 400 {
			f.t.Errorf("last admin disabled: %s", r.raw)
		}
		f.want(f.call(cat, "PATCH", "/admin/users/"+adminID, map[string]bool{"active": true}), 200, "")
		f.want(f.call(admin, "GET", "/admin/users", nil), 401, "unauthorized") // sessions from before stay ended
		admin = f.login(adminEmail, fsPassword(adminEmail))
		// A demoted admin loses access at once, although the token still says admin.
		f.want(f.call(admin, "PATCH", "/admin/users/"+catID, map[string]string{"role": "owner"}), 200, "")
		f.want(f.call(cat, "GET", "/admin/users", nil), 403, "forbidden")
	})

	step("bulk change is all or nothing", func(f *fullStack) {
		body := map[string]any{"user_ids": []string{annID, "00000000-0000-4000-8000-000000000000"}, "active": false}
		f.want(f.call(admin, "PATCH", "/admin/users/bulk", body), 404, "not_found")
		f.want(f.call(ann, "GET", "/profile/me", nil), 200, "")
		body["user_ids"] = []string{annID, benID}
		f.want(f.call(admin, "PATCH", "/admin/users/bulk", body), 200, "")
		f.want(f.call(ann, "GET", "/profile/me", nil), 403, "account_inactive")
		body["active"] = true
		f.want(f.call(admin, "PATCH", "/admin/users/bulk", body), 200, "")
		ann, ben = f.login("ann@example.edu", fsPassword("ann@example.edu")), f.login("ben@example.edu", fsPassword("ben@example.edu"))
		f.want(f.call(ann, "GET", "/profile/me", nil), 200, "")
	})

	step("search and filters", func(f *fullStack) {
		r := f.want(f.call(admin, "GET", "/admin/users?q=ANN%40&role=owner&status=active", nil), 200, "")
		if list := r.body["items"].([]any); len(list) != 1 || list[0].(map[string]any)["id"] != annID {
			f.t.Errorf("search: %s", r.raw)
		}
		r = f.want(f.call(admin, "GET", "/admin/users?q=%25", nil), 200, "")
		if list, _ := r.body["items"].([]any); len(list) != 0 {
			f.t.Errorf("%% matched everyone: %s", r.raw)
		}
	})

	step("owner saves only what they own", func(f *fullStack) {
		f.want(assign(f, []string{x, y}, annID, nil, day(0), nil), 200, "")
		if got := f.items(ann, "/workspace/items"); len(got) != 2 || got[x] == nil || got[y] == nil {
			f.t.Fatalf("workspace: %v", got)
		}
		if got := f.items(ben, "/workspace/items"); len(got) != 0 {
			f.t.Fatalf("someone else's items are visible: %v", got)
		}
		value := map[string]string{"value_text": "42", "evidence_note": "Register 7"}
		r := f.want(f.call(ann, "PUT", "/workspace/items/"+x, value), 200, "")
		item := r.body["item"].(map[string]any)
		if item["value_text"] != "42" || item["evidence_note"] != "Register 7" || item["last_edited_by"] != annID || item["verified"] != false {
			f.t.Errorf("saved item: %s", r.raw)
		}
		f.want(f.call(ben, "PUT", "/workspace/items/"+x, value), 403, "forbidden")
		it := f.items(admin, "/admin/ownership")[x]
		sub := map[string]any{"framework_code": it["framework"], "element_code": it["code"], "metric_label": it["title"],
			"metric_value": "1", "reporting_period": "2025-26", "status": "submitted"}
		f.want(f.call(ben, "POST", "/submissions", sub), 403, "forbidden")
		f.want(f.call(ann, "POST", "/submissions", sub), 201, "")
	})

	verify := func(f *fullStack, token, id string) fsResponse {
		seen := f.items(admin, "/admin/ownership")[id]["last_edited_at"]
		if seen == nil {
			seen = time.Now()
		}
		return f.call(token, "POST", "/workspace/items/"+id+"/verify", map[string]any{"seen_at": seen})
	}

	step("a value that changed after it was opened is not verified", func(f *fullStack) {
		before := f.items(admin, "/admin/ownership")[x]
		f.want(f.call(ann, "PUT", "/workspace/items/"+x, map[string]string{"value_text": "SWAPPED", "evidence_note": ""}), 200, "")
		f.want(f.call(admin, "POST", "/workspace/items/"+x+"/verify", map[string]any{"seen_at": before["last_edited_at"]}), 409, "value_changed")

		r := f.want(f.call(admin, "GET", "/submissions?q=SWAPPED", nil), 200, "")
		sub := r.body["items"].([]any)
		if len(sub) == 0 {
			// The search covers labels and evidence only: find the entry by its value.
			sub = f.want(f.call(admin, "GET", "/submissions", nil), 200, "").body["items"].([]any)
		}
		for _, it := range sub {
			m := it.(map[string]any)
			if m["metric_value"] != "SWAPPED" {
				continue
			}
			path := "/submissions/" + m["id"].(string) + "/status"
			f.want(f.call(ann, "PUT", "/workspace/items/"+x, map[string]string{"value_text": "42", "evidence_note": ""}), 200, "")
			f.want(f.call(admin, "PATCH", path, map[string]any{"status": "verified", "seen_at": m["updated_at"]}), 409, "value_changed")
			return
		}
		f.t.Fatal("the entry is not listed")
	})

	step("verify", func(f *fullStack) {
		f.want(f.call(admin, "PUT", "/workspace/items/"+x, map[string]string{"value_text": "43", "evidence_note": ""}), 200, "")
		r := f.want(verify(f, admin, x), 200, "")
		if item := r.body["item"].(map[string]any); item["verified"] != true || item["value_text"] != "43" {
			f.t.Errorf("an admin must be able to verify their own entry: %s", r.raw)
		}
		f.want(verify(f, admin, z), 400, "no_value")
		// A change after verification needs verifying again and keeps the verified row.
		r = f.want(f.call(ann, "PUT", "/workspace/items/"+x, map[string]string{"value_text": "44", "evidence_note": ""}), 200, "")
		if item := r.body["item"].(map[string]any); item["verified"] != false {
			f.t.Errorf("still verified: %s", r.raw)
		}
		if n := f.count(`SELECT count(*) FROM app.v_entries WHERE value = '43' AND status = 'verified'`); n != 1 {
			f.t.Errorf("verified history rows: %d", n)
		}
		r = f.want(f.call(ann, "GET", "/institutional/overview", nil), 200, "")
		confidence := r.body["data_confidence_mix"].([]any)[0].(map[string]any)
		if confidence["element_count"] != 1.0 || r.body["reporting_cycle"] != "AY 2025-26" || len(r.body["framework_readiness"].([]any)) != 6 {
			f.t.Errorf("overview: %s", r.raw)
		}
	})

	step("assignment rules", func(f *fullStack) {
		f.want(assign(f, []string{z}, annID, nil, day(0), day(-1)), 400, "invalid_dates")
		f.want(assign(f, []string{z}, annID, annID, day(0), nil), 409, "overlapping_ownership")
		f.want(f.call(admin, "PATCH", "/admin/users/"+benID, map[string]bool{"active": false}), 200, "")
		f.want(assign(f, []string{z}, benID, nil, day(0), nil), 400, "inactive_user")
		f.want(f.call(admin, "PATCH", "/admin/users/"+benID, map[string]bool{"active": true}), 200, "")
		ben = f.login("ben@example.edu", fsPassword("ben@example.edu"))
	})

	step("saving after the end date names the item and the date", func(f *fullStack) {
		f.want(assign(f, []string{z}, benID, nil, day(-30), day(-1)), 200, "")
		title := f.items(admin, "/admin/ownership")[z]["title"].(string)
		r := f.want(f.call(ben, "PUT", "/workspace/items/"+z, map[string]string{"value_text": "1", "evidence_note": ""}), 403, "ownership_expired")
		msg, _ := r.body["message"].(string)
		if !strings.Contains(msg, title) || !strings.Contains(msg, day(-1)) {
			f.t.Errorf("message: %q", msg)
		}
		if got := f.items(ben, "/workspace/items"); got[z] != nil {
			f.t.Error("a former owner still sees the item")
		}
	})

	step("hand-over", func(f *fullStack) {
		both := map[string]string{"from_user_id": annID, "to_user_id": benID}
		r := f.want(f.call(admin, "POST", "/admin/handover/preview", both), 200, "")
		if r.body["total_items"] != float64(2) {
			f.t.Errorf("preview: %s", r.raw)
		}
		f.want(f.call(admin, "PATCH", "/admin/users/"+benID, map[string]bool{"active": false}), 200, "")
		f.want(f.call(admin, "POST", "/admin/handover/execute", both), 400, "inactive_user")
		if got := f.items(ann, "/workspace/items"); len(got) != 2 {
			f.t.Fatalf("a refused hand-over moved something: %d left", len(got))
		}
		f.want(f.call(admin, "PATCH", "/admin/users/"+benID, map[string]bool{"active": true}), 200, "")
		ben = f.login("ben@example.edu", fsPassword("ben@example.edu"))
		r = f.want(f.call(admin, "POST", "/admin/handover/execute", both), 200, "")
		if r.body["moved_items"] != float64(2) {
			f.t.Errorf("execute: %s", r.raw)
		}
		if a, b := f.items(ann, "/workspace/items"), f.items(ben, "/workspace/items"); len(a) != 0 || len(b) != 2 || b[x]["value_text"] != "44" {
			f.t.Errorf("after: %d and %d items", len(a), len(b))
		}
		f.want(f.call(admin, "POST", "/admin/ownership/"+y+"/end", nil), 200, "")
		if got := f.items(ben, "/workspace/items"); len(got) != 1 {
			f.t.Errorf("after ending one: %d items", len(got))
		}
	})

	step("user detail and own profile", func(f *fullStack) {
		r := f.want(f.call(admin, "GET", "/admin/users/"+benID, nil), 200, "")
		if len(r.body["owned_items"].([]any)) != 1 || len(r.body["recent_sign_ins"].([]any)) == 0 {
			f.t.Errorf("detail: %s", r.raw)
		}
		r = f.want(f.call(ben, "GET", "/profile/me", nil), 200, "")
		if r.body["user"].(map[string]any)["id"] != benID || len(r.body["recent_sign_ins"].([]any)) == 0 {
			f.t.Errorf("profile: %s", r.raw)
		}
	})

	step("delete user", func(f *fullStack) {
		goneID, gone := f.invite(admin, "gone@example.edu", "owner")
		f.want(f.call(admin, "DELETE", "/admin/users/"+goneID, nil), 409, "user_has_history")
		r := f.want(f.call(admin, "POST", "/admin/users", map[string]string{"email": "never@example.edu", "full_name": "Never In", "role": "owner"}), 201, "")
		neverID := r.body["user"].(map[string]any)["id"].(string)
		_ = gone
		f.want(f.call(admin, "DELETE", "/admin/users/"+adminID, nil), 400, "bad_request")
		f.want(f.call(admin, "DELETE", "/admin/users/"+benID, nil), 409, "user_has_history")
		f.want(f.call(admin, "DELETE", "/admin/users/"+neverID, nil), 204, "")
		f.want(f.call(admin, "GET", "/admin/users/"+neverID, nil), 404, "not_found")
		f.want(f.call(admin, "DELETE", "/admin/users/"+neverID, nil), 404, "not_found")
		if n := f.count(`SELECT count(*) FROM public.activity_log WHERE action = 'user.removed' AND actor_id = $1 AND target_id = $2`, adminID, neverID); n != 1 {
			f.t.Errorf("%d removal records, want 1", n)
		}
	})

	step("replaced credentials stop working", func(f *fullStack) {
		const email = "dan@example.edu"
		f.age(time.Minute)
		r := f.want(f.call(admin, "POST", "/admin/users", map[string]string{"email": email, "full_name": "Dan", "role": "owner"}), 201, "")
		user, _ := r.body["user"].(map[string]any)
		if user == nil {
			user = r.body
		}
		first := f.mail.oneTimePassword(email)
		old := f.login(email, first)
		f.age(0)
		f.want(f.call(admin, "POST", "/admin/users/"+user["id"].(string)+"/resend-invite", nil), 200, "")
		change := map[string]string{"new_password": fsPassword(email)}
		f.want(f.call(old, "POST", "/auth/change-password", change), 401, "unauthorized")
		second := f.mail.oneTimePassword(email)
		f.want(f.call("", "POST", "/auth/login", map[string]string{"identifier": email, "password": first}), 401, "invalid_credentials")
		f.want(f.call(f.login(email, second), "POST", "/auth/change-password", change), 204, "")

		// A reset link requested before a password change is dead after it.
		tok := f.login(email, fsPassword(email))
		f.want(f.call("", "POST", "/auth/forgot-password", map[string]string{"email": email}), 202, "")
		link, _ := url.Parse((<-f.mail.resets).ResetURL)
		f.want(f.call(tok, "POST", "/auth/change-password", map[string]string{"new_password": "Copper#Violin-11-Q"}), 400, "current_password_wrong")
		f.want(f.call(tok, "POST", "/auth/change-password", map[string]string{"current_password": "Wrong#Guess-000-Q", "new_password": "Copper#Violin-11-Q"}), 400, "current_password_wrong")
		f.want(f.call(tok, "POST", "/auth/change-password", map[string]string{"current_password": fsPassword(email), "new_password": fsPassword(email)}), 400, "weak_password")
		f.want(f.call(tok, "POST", "/auth/change-password", map[string]string{"current_password": fsPassword(email), "new_password": "Copper#Violin-11-Q"}), 204, "")
		f.want(f.call("", "POST", "/auth/reset-password", map[string]string{
			"token": strings.TrimPrefix(link.Fragment, "token="), "new_password": "Copper#Violin-22-Q",
		}), 400, "invalid_reset_token")
	})

	step("forgotten password", func(f *fullStack) {
		const email = "ann@example.edu"
		f.age(10 * time.Minute)
		old := f.login(email, fsPassword(email))
		f.age(0)
		if r := f.call(old, "GET", "/profile/me", nil); r.code != 401 {
			f.t.Errorf("a token older than the last password change works: %d", r.code)
		}

		unknown := f.want(f.call("", "POST", "/auth/forgot-password", map[string]string{"email": "nobody@example.edu"}), 202, "")
		known := f.want(f.call("", "POST", "/auth/forgot-password", map[string]string{"email": email}), 202, "")
		if unknown.raw != known.raw {
			f.t.Error("the reply reveals whether an account exists")
		}
		var msg mailer.PasswordResetEmail
		select {
		case msg = <-f.mail.resets:
		case <-time.After(10 * time.Second):
			f.t.Fatalf("no reset email; logs: %s", f.logs)
		}
		if msg.ToEmail != email {
			f.t.Fatal("reset email went to the wrong person")
		}
		link, _ := url.Parse(msg.ResetURL)
		token := strings.TrimPrefix(link.Fragment, "token=")
		if link.Path != "/auth/reset-password" || link.RawQuery != "" || token == "" {
			f.t.Fatal("unexpected reset link")
		}
		reset := func(pw string) fsResponse {
			return f.call("", "POST", "/auth/reset-password", map[string]string{"token": token, "new_password": pw})
		}
		f.want(reset("short"), 400, "weak_password")
		f.auth.mu.Lock()
		f.auth.failPassword = true
		f.auth.mu.Unlock()
		if r := reset("Copper#Violin-88-Q"); r.code < 500 {
			f.t.Errorf("Supabase down: %d", r.code)
		}
		f.auth.mu.Lock()
		f.auth.failPassword = false
		f.auth.mu.Unlock()
		f.want(reset("Copper#Violin-88-Q"), 204, "")
		f.want(reset("Copper#Violin-99-Q"), 400, "invalid_reset_token")
		f.want(f.call("", "POST", "/auth/login", map[string]string{"identifier": email, "password": fsPassword(email)}), 401, "invalid_credentials")
		f.want(f.call(f.login(email, "Copper#Violin-88-Q"), "GET", "/profile/me", nil), 200, "")

		if strings.Contains(f.logs.String(), token) {
			f.t.Error("the reset token is in the logs")
		}
	})

	step("repeated failures delay sign-in", func(f *fullStack) {
		bad := map[string]string{"identifier": "ben@example.edu", "password": "wrong"}
		var wg sync.WaitGroup
		var checked atomic.Int32
		for range 40 {
			wg.Go(func() {
				if f.call("", "POST", "/auth/login", bad).code == 401 {
					checked.Add(1)
				}
			})
		}
		wg.Wait()
		if n := checked.Load(); n > 10 {
			f.t.Errorf("%d of 40 simultaneous guesses were checked, want at most 10", n)
		}
		var last fsResponse
		for range 6 {
			last = f.call("", "POST", "/auth/login", bad)
		}
		if last.code != 429 || last.body["retry_after_seconds"] == nil {
			f.t.Errorf("after repeated failures: %d %s", last.code, last.raw)
		}
		// Other people behind the same address are not affected.
		f.login(adminEmail, fsPassword(adminEmail))
	})

	step("no secret is stored in the audit log", func(f *fullStack) {
		for _, m := range f.mail.invites {
			if strings.Contains(f.logs.String(), m.TempPassword) {
				f.t.Error("a one-time password is in the logs")
			}
			if n := f.count(`SELECT count(*) FROM public.activity_log a WHERE strpos(a::text, $1) > 0`, m.TempPassword); n != 0 {
				f.t.Error("a one-time password is in the audit log")
			}
		}
	})
}
