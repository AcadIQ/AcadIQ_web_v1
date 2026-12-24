package users

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

func ptr[T any](v T) *T { return &v }

func TestIsValidRole(t *testing.T) {
	for role, want := range map[string]bool{
		"admin": true, "owner": true, "reviewer": false, "viewer": false, "guest": false, "": false, "Admin": false,
	} {
		if got := IsValidRole(role); got != want {
			t.Errorf("IsValidRole(%q) = %v, want %v", role, got, want)
		}
	}
}

func TestSignInResult(t *testing.T) {
	for in, want := range map[string]string{
		"success": "success", "failure": "failure", "locked": "delayed", "disabled": "failure",
	} {
		if got := signInResult(in); got != want {
			t.Errorf("signInResult(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSignInEventJSON(t *testing.T) {
	raw, err := json.Marshal(SignInEvent{ID: "7", At: time.Unix(0, 0).UTC(), Method: "password", Result: "success"})
	if err != nil {
		t.Fatal(err)
	}
	const want = `{"id":"7","at":"1970-01-01T00:00:00Z","ip":"","method":"password","result":"success"}`
	if string(raw) != want {
		t.Fatalf("got %s, want %s", raw, want)
	}
}

func TestBuildListUsersQuery(t *testing.T) {
	at := time.Date(2026, 1, 2, 3, 4, 5, 6000, time.UTC)
	cursor := encodeCursor(at, testTargetID)

	cases := []struct {
		name     string
		filter   ListUsersFilter
		contains []string
		args     []any
		wantErr  error
	}{
		{"no filter", ListUsersFilter{}, []string{"LIMIT $1"}, []any{11}, nil},
		{
			"everything combined",
			ListUsersFilter{Cursor: cursor, Query: "asha", Role: "owner", Status: "pending"},
			[]string{
				"(created_at, id) < ($1::timestamptz, $2::uuid) AND (full_name ILIKE $3",
				"email ILIKE $3", "username ILIKE $3",
				"AND role = $4::public.app_role AND active AND must_change_password",
				"LIMIT $5",
			},
			[]any{at, testTargetID, "%asha%", "owner", 11}, nil,
		},
		{"wildcards are escaped", ListUsersFilter{Query: `50%_\x`}, nil, []any{`%50\%\_\\x%`, 11}, nil},
		{"quotes stay in the argument", ListUsersFilter{Query: `'; DROP`}, nil, []any{`%'; DROP%`, 11}, nil},
		{"disabled", ListUsersFilter{Status: "disabled"}, []string{"WHERE NOT active"}, []any{11}, nil},
		{"bad cursor", ListUsersFilter{Cursor: "!!"}, nil, nil, ErrInvalidCursor},
		{"bad role", ListUsersFilter{Role: "root"}, nil, nil, ErrInvalidFilter},
		{"bad status", ListUsersFilter{Status: "x' OR 1=1"}, nil, nil, ErrInvalidFilter},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			query, args, err := buildListUsersQuery(tc.filter, 10)
			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("err = %v, want %v", err, tc.wantErr)
			}
			if !slices.Equal(args, tc.args) {
				t.Fatalf("args = %v, want %v", args, tc.args)
			}
			for _, part := range tc.contains {
				if !strings.Contains(query, part) {
					t.Errorf("query lacks %q:\n%s", part, query)
				}
			}
			if strings.Contains(query, "DROP") {
				t.Error("search text reached the SQL")
			}
		})
	}
}

// The tests below run only when USERS_TEST_DATABASE_URL names a disposable local database with
// db/tests/01_stub_auth.sql and db/0001 (optionally db/0003) applied. The login must be able to
// SET ROLE ssdf_app, and the database name must contain "test".

type pgFixture struct {
	admin *pgxpool.Pool
	repo  *PGRepository
}

func newPGFixture(t *testing.T) *pgFixture {
	t.Helper()
	raw := os.Getenv("USERS_TEST_DATABASE_URL")
	if raw == "" {
		t.Skip("USERS_TEST_DATABASE_URL is not set")
	}
	u, err := url.Parse(raw)
	if err != nil || !strings.Contains(u.Path, "test") {
		t.Fatal("USERS_TEST_DATABASE_URL must name a test database")
	}
	ctx := context.Background()
	admin, err := db.NewPool(ctx, raw)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)

	q := u.Query()
	q.Set("options", "-c role=ssdf_app")
	u.RawQuery = strings.ReplaceAll(q.Encode(), "+", "%20")
	app, err := db.NewPool(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Close)

	var role string
	if err := app.QueryRow(ctx, "SELECT current_user").Scan(&role); err != nil || role != "ssdf_app" {
		t.Fatalf("current_user = %q, err = %v; want ssdf_app", role, err)
	}
	f := &pgFixture{admin: admin, repo: NewPGRepository(db.NewPoolRunner(app, 0))}
	f.exec(t, "TRUNCATE auth.users, public.users, public.login_events, public.audit_log CASCADE")
	return f
}

func (f *pgFixture) exec(t *testing.T, sql string, args ...any) {
	t.Helper()
	if _, err := f.admin.Exec(context.Background(), sql, args...); err != nil {
		t.Fatalf("%s: %v", sql, err)
	}
}

func testID(n int) string { return fmt.Sprintf("aaaaaaaa-0000-4000-8000-%012d", n) }

// addUser inserts user n. Users 1 and 2 share created_at, 3 and 4 the next one, and so on, so that
// pagination has to use the id as a tie breaker.
func (f *pgFixture) addUser(t *testing.T, n int, name, role string, active, mustChange bool) string {
	t.Helper()
	id := testID(n)
	email := fmt.Sprintf("u%d@example.edu", n)
	f.exec(t, "INSERT INTO auth.users (id, email) VALUES ($1::uuid, $2)", id, email)
	f.exec(t, `INSERT INTO public.users (id, full_name, username, email, role, active, must_change_password, created_at)
		VALUES ($1::uuid, $2, $3, $4, $5::public.app_role, $6, $7, $8)`,
		id, name, fmt.Sprintf("user_%d", n), email, role, active, mustChange,
		time.Date(2026, 1, 1, 0, 0, (n+1)/2, 123456000, time.UTC))
	return id
}

func (f *pgFixture) state(t *testing.T) map[string]string {
	t.Helper()
	rows, err := f.admin.Query(context.Background(), "SELECT id::text, role::text || ':' || active::text FROM public.users")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, s string
		if err := rows.Scan(&id, &s); err != nil {
			t.Fatal(err)
		}
		out[id] = s
	}
	return out
}

func ids(users []UserRecord) []string {
	out := make([]string, 0, len(users))
	for _, u := range users {
		out = append(out, u.ID)
	}
	return out
}

func TestPGListUsersFiltersAndPagination(t *testing.T) {
	f := newPGFixture(t)
	admin := f.addUser(t, 1, "Head Admin", "admin", true, false)
	for n := 2; n <= 8; n++ {
		f.addUser(t, n, fmt.Sprintf("Owner Number %d", n), "owner", n%2 == 0, n == 4)
	}
	f.addUser(t, 9, "Old Reviewer", "reviewer", true, false)
	f.addUser(t, 10, `Per%cent Under_score Back\slash`, "viewer", true, false)

	cases := []struct {
		name   string
		filter ListUsersFilter
		want   []int
	}{
		{"all, dormant roles included", ListUsersFilter{}, []int{10, 9, 8, 7, 6, 5, 4, 3, 2, 1}},
		{"role", ListUsersFilter{Role: "reviewer"}, []int{9}},
		{"active includes pending", ListUsersFilter{Status: "active", Role: "owner"}, []int{8, 6, 4, 2}},
		{"disabled", ListUsersFilter{Status: "disabled"}, []int{7, 5, 3}},
		{"pending", ListUsersFilter{Status: "pending"}, []int{4}},
		{"name, any case", ListUsersFilter{Query: "OWNER num"}, []int{8, 7, 6, 5, 4, 3, 2}},
		{"email", ListUsersFilter{Query: "u7@"}, []int{7}},
		{"username", ListUsersFilter{Query: "ser_9"}, []int{9}},
		{"percent is literal", ListUsersFilter{Query: "%"}, []int{10}},
		{"underscore is literal", ListUsersFilter{Query: "r_s"}, []int{10}},
		{"backslash is literal", ListUsersFilter{Query: `\`}, []int{10}},
		{"quote is harmless", ListUsersFilter{Query: `' OR '1'='1`}, []int{}},
		{"filters combine", ListUsersFilter{Query: "number", Role: "owner", Status: "disabled"}, []int{7, 5, 3}},
	}
	for _, tc := range cases {
		want := make([]string, 0, len(tc.want))
		for _, n := range tc.want {
			want = append(want, testID(n))
		}
		for _, limit := range []int{1, 2, 3, 50} {
			t.Run(fmt.Sprintf("%s, limit %d", tc.name, limit), func(t *testing.T) {
				filter := tc.filter
				filter.Limit = limit
				got := []string{}
				for page := 0; ; page++ {
					if page > len(want) {
						t.Fatal("pagination does not end")
					}
					resp, err := f.repo.ListUsers(context.Background(), admin, filter)
					if err != nil {
						t.Fatal(err)
					}
					got = append(got, ids(resp.Items)...)
					if resp.NextCursor == "" {
						break
					}
					filter.Cursor = resp.NextCursor
				}
				if !slices.Equal(got, want) {
					t.Fatalf("got %v, want %v", got, want)
				}
			})
		}
	}
}

func TestPGBulkUpdateUsers(t *testing.T) {
	ctx := context.Background()

	setup := func(t *testing.T) *pgFixture {
		f := newPGFixture(t)
		f.addUser(t, 1, "Head Admin", "admin", true, false)
		f.addUser(t, 2, "Second Admin", "admin", true, false)
		f.addUser(t, 3, "An Owner", "owner", true, false)
		f.addUser(t, 4, "Old Reviewer", "reviewer", true, false)
		return f
	}

	t.Run("updates every row, in request order, with audit", func(t *testing.T) {
		f := setup(t)
		got, err := f.repo.BulkUpdateUsers(ctx, testID(1),
			[]string{testID(4), testID(2), strings.ToUpper(testID(4)), testID(3)}, UpdateUserPatch{Active: ptr(false)})
		if err != nil {
			t.Fatal(err)
		}
		if want := []string{testID(4), testID(2), testID(3)}; !slices.Equal(ids(got), want) {
			t.Fatalf("got %v, want %v", ids(got), want)
		}
		if got[0].Role != "reviewer" || got[0].Active || got[1].Active || got[2].Active {
			t.Fatalf("unexpected records %+v", got)
		}
		var audits int
		if err := f.admin.QueryRow(ctx, `SELECT count(*) FROM public.audit_log
			WHERE action = 'user.active_changed' AND actor_id = $1::uuid`, testID(1)).Scan(&audits); err != nil || audits != 3 {
			t.Fatalf("audit rows = %d, err = %v, want 3", audits, err)
		}
		again, err := f.repo.BulkUpdateUsers(ctx, testID(1), []string{testID(4)}, UpdateUserPatch{Active: ptr(true)})
		if err != nil || again[0].Role != "reviewer" || !again[0].Active {
			t.Fatalf("re-enable: %+v, %v", again, err)
		}
	})

	t.Run("role and active together", func(t *testing.T) {
		f := setup(t)
		got, err := f.repo.BulkUpdateUsers(ctx, testID(1), []string{testID(3), testID(4)},
			UpdateUserPatch{Role: ptr("admin"), Active: ptr(true)})
		if err != nil || len(got) != 2 || !got[0].IsAdmin || !got[1].IsAdmin {
			t.Fatalf("got %+v, %v", got, err)
		}
	})

	t.Run("an unknown id changes nothing", func(t *testing.T) {
		f := setup(t)
		before := f.state(t)
		_, err := f.repo.BulkUpdateUsers(ctx, testID(1), []string{testID(3), testID(99)}, UpdateUserPatch{Active: ptr(false)})
		if !errors.Is(err, ErrUserNotFound) {
			t.Fatalf("err = %v, want ErrUserNotFound", err)
		}
		if after := f.state(t); fmt.Sprint(after) != fmt.Sprint(before) {
			t.Fatalf("state changed: %v -> %v", before, after)
		}
	})

	t.Run("removing the last admin changes nothing", func(t *testing.T) {
		for name, patch := range map[string]UpdateUserPatch{
			"disable": {Active: ptr(false)},
			"demote":  {Role: ptr("owner")},
		} {
			t.Run(name, func(t *testing.T) {
				f := setup(t)
				f.exec(t, "UPDATE public.users SET active = false WHERE id = $1::uuid", testID(2))
				before := f.state(t)
				// The handler refuses the actor's own id; the repository relies on the trigger.
				_, err := f.repo.BulkUpdateUsers(ctx, testID(1), []string{testID(3), testID(1)}, patch)
				var pgErr *pgconn.PgError
				if !errors.As(err, &pgErr) || pgErr.Code != "P0409" {
					t.Fatalf("err = %v, want P0409", err)
				}
				if after := f.state(t); fmt.Sprint(after) != fmt.Sprint(before) {
					t.Fatalf("state changed: %v -> %v", before, after)
				}
			})
		}
	})

	t.Run("invalid input is refused", func(t *testing.T) {
		f := setup(t)
		for name, call := range map[string]struct {
			ids   []string
			patch UpdateUserPatch
		}{
			"no ids":      {nil, UpdateUserPatch{Active: ptr(true)}},
			"bad id":      {[]string{"x"}, UpdateUserPatch{Active: ptr(true)}},
			"empty patch": {[]string{testID(3)}, UpdateUserPatch{}},
			"full name":   {[]string{testID(3)}, UpdateUserPatch{FullName: ptr("Same Name")}},
		} {
			if _, err := f.repo.BulkUpdateUsers(ctx, testID(1), call.ids, call.patch); err == nil {
				t.Errorf("%s: expected an error", name)
			}
		}
	})

	t.Run("overlapping updates do not deadlock", func(t *testing.T) {
		f := newPGFixture(t)
		f.addUser(t, 1, "Head Admin", "admin", true, false)
		var forward []string
		for n := 2; n <= 21; n++ {
			forward = append(forward, f.addUser(t, n, "Another Admin", "admin", true, false))
		}
		backward := slices.Clone(forward)
		slices.Reverse(backward)

		const rounds = 15
		errs := make(chan error, 3*rounds)
		for i := range rounds {
			patch := UpdateUserPatch{Active: ptr(i%2 == 0)}
			go func() { _, err := f.repo.BulkUpdateUsers(ctx, testID(1), forward, patch); errs <- err }()
			go func() { _, err := f.repo.BulkUpdateUsers(ctx, testID(1), backward, patch); errs <- err }()
			go func() { _, err := f.repo.UpdateUser(ctx, testID(1), forward[i], patch); errs <- err }()
		}
		for range 3 * rounds {
			if err := <-errs; err != nil {
				t.Error(err)
			}
		}
	})
}

func TestPGListRecentSignIns(t *testing.T) {
	f := newPGFixture(t)
	ctx := context.Background()
	admin := f.addUser(t, 1, "Head Admin", "admin", true, false)
	owner := f.addUser(t, 2, "An Owner", "owner", true, false)
	other := f.addUser(t, 3, "Other Owner", "owner", true, false)
	disabledAdmin := f.addUser(t, 4, "Former Admin", "admin", false, false)

	base := time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC)
	for i, e := range []struct {
		ip     any
		result string
	}{{"10.0.0.1", "success"}, {nil, "failure"}, {"2001:db8::1", "locked"}, {"10.0.0.2", "disabled"}} {
		f.exec(t, `INSERT INTO public.login_events (user_id, email, at, ip, result)
			VALUES ($1::uuid, 'u2@example.edu', $2, $3::inet, $4::public.login_result)`,
			owner, base.Add(time.Duration(i)*time.Minute), e.ip, e.result)
	}
	f.exec(t, "INSERT INTO public.login_events (email, result) VALUES ('u2@example.edu', 'failure')")

	want := []string{"10.0.0.2 failure", "2001:db8::1 delayed", " failure", "10.0.0.1 success"}
	cases := []struct {
		name          string
		actor, target string
		limit         int
		want          []string
	}{
		{"admin reads anyone", admin, owner, 0, want},
		{"user reads their own", owner, owner, 10, want},
		{"limit keeps the newest", owner, owner, 2, want[:2]},
		{"another user sees nothing", other, owner, 10, []string{}},
		{"a disabled admin sees nothing", disabledAdmin, owner, 10, []string{}},
		{"no history", admin, other, 10, []string{}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			events, err := f.repo.ListRecentSignIns(ctx, tc.actor, tc.target, tc.limit)
			if err != nil {
				t.Fatal(err)
			}
			if events == nil {
				t.Fatal("events must not be nil")
			}
			got := []string{}
			for _, e := range events {
				if e.ID == "" || e.At.IsZero() || e.Method != "password" {
					t.Errorf("incomplete event %+v", e)
				}
				got = append(got, e.IP+" "+e.Result)
			}
			if !slices.Equal(got, tc.want) {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}
