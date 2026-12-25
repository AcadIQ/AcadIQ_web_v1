// Package ownershiptest gives integration tests a real PostgreSQL with db/module1.sql applied.
package ownershiptest

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// Cycle is the reporting cycle the tests work in.
const Cycle = "AY 2025-26"

// Env holds a privileged connection for fixtures and the application's own runner as ssdf_app.
type Env struct {
	t      *testing.T
	sql    *pgx.Conn
	Runner *db.PoolRunner
}

// Open connects to TEST_DATABASE_URL, or skips the test when it is not set. The URL must name a
// throwaway database (its name must contain "test") and a role that may SET ROLE ssdf_app.
func Open(t *testing.T) *Env {
	t.Helper()
	raw := os.Getenv("TEST_DATABASE_URL")
	if raw == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		t.Fatal("TEST_DATABASE_URL is not a valid URL")
	}
	if !strings.Contains(parsed.Path, "test") {
		t.Fatal("TEST_DATABASE_URL must name a database containing \"test\": these tests write data")
	}

	ctx := context.Background()
	conn, err := pgx.Connect(ctx, raw)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close(ctx) })

	query := parsed.Query()
	query.Set("role", "ssdf_app")
	parsed.RawQuery = query.Encode()
	pool, err := db.NewPool(ctx, parsed.String())
	if err != nil {
		t.Fatalf("open pool: %v", err)
	}
	t.Cleanup(pool.Close)

	var role string
	if err := pool.QueryRow(ctx, `SELECT current_user::text`).Scan(&role); err != nil || role != "ssdf_app" {
		t.Fatalf("application role is %q (%v), want ssdf_app", role, err)
	}
	return &Env{t: t, sql: conn, Runner: db.NewPoolRunner(pool, 10*time.Second)}
}

// Exec runs a privileged fixture statement.
func (e *Env) Exec(query string, args ...any) {
	e.t.Helper()
	if _, err := e.sql.Exec(context.Background(), query, args...); err != nil {
		e.t.Fatalf("fixture %s: %v", query, err)
	}
}

// Text runs a privileged query that returns one text value.
func (e *Env) Text(query string, args ...any) string {
	e.t.Helper()
	var out string
	if err := e.sql.QueryRow(context.Background(), query, args...).Scan(&out); err != nil {
		e.t.Fatalf("fixture %s: %v", query, err)
	}
	return out
}

// AddUser creates an active account (role admin or owner) that has finished onboarding.
func (e *Env) AddUser(name, role string) string {
	e.t.Helper()
	email := strings.ToLower(name) + "-" + Unique() + "@example.test"
	id := e.Text(`INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), $1) RETURNING id::text`, email)
	e.Exec(`
		INSERT INTO public.users (id, full_name, email, is_admin, active, must_change_password, invite_status)
		VALUES ($1::text::uuid, $2, $3, $4, true, false, 'accepted')
	`, id, name, email, role == "admin")
	return id
}

// AddItem creates a NAAC item and returns its id and element code.
func (e *Env) AddItem(title string) (id, code string) {
	e.t.Helper()
	code = "T-" + Unique()
	id = e.Text(`
		INSERT INTO public.data_items (framework, code, title, unit)
		VALUES ('NAAC', $1, $2, '%') RETURNING id::text
	`, code, title)
	return id, code
}

// AddAssignment inserts an assignment directly; endsIn may be nil for an open end.
func (e *Env) AddAssignment(itemID, userID, kind string, startsIn int, endsIn *int) {
	e.t.Helper()
	e.Exec(`
		UPDATE public.data_items
		SET owners = owners || jsonb_build_array(
			app.new_assignment($2::text::uuid, $3::text, app.today() + $4::int, app.today() + $5::int))
		WHERE id = $1::text::uuid
	`, itemID, userID, kind, startsIn, endsIn)
}

// RevokeAssignments revokes every assignment of an item, now.
func (e *Env) RevokeAssignments(itemID string) {
	e.t.Helper()
	e.Exec(`
		UPDATE public.data_items
		SET owners = (SELECT jsonb_agg(o || jsonb_build_object('revoked_at', now())) FROM jsonb_array_elements(owners) o)
		WHERE id = $1::text::uuid
	`, itemID)
}

// Day returns the institution's date offset by days, as YYYY-MM-DD.
func (e *Env) Day(offset int) string {
	e.t.Helper()
	return e.Text(`SELECT to_char(app.today() + $1::int, 'YYYY-MM-DD')`, offset)
}

// Unique returns a short random suffix so tests can share a database.
func Unique() string {
	var b [5]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}
