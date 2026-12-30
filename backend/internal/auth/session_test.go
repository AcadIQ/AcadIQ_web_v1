package auth

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5/middleware"
	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// --- fakes for the PostgreSQL layer ---

type fakeRow struct {
	vals []any
	err  error
}

func (r fakeRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	if len(dest) != len(r.vals) {
		return fmt.Errorf("scan: %d destinations for %d columns", len(dest), len(r.vals))
	}
	for i, d := range dest {
		switch d := d.(type) {
		case *string:
			*d = r.vals[i].(string)
		case *bool:
			*d = r.vals[i].(bool)
		case **time.Time:
			*d, _ = r.vals[i].(*time.Time)
		default:
			return fmt.Errorf("scan: unsupported destination %T", d)
		}
	}
	return nil
}

type recordedSQL struct {
	sql  string
	args []any
}

type fakeTx struct {
	pgx.Tx
	row     fakeRow
	execErr error
	execTag string
	queries []recordedSQL
	execs   []recordedSQL
}

func (f *fakeTx) QueryRow(_ context.Context, sql string, args ...any) pgx.Row {
	f.queries = append(f.queries, recordedSQL{sql, args})
	return f.row
}

func (f *fakeTx) Exec(_ context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	f.execs = append(f.execs, recordedSQL{sql, args})
	return pgconn.NewCommandTag(f.execTag), f.execErr
}

type fakeRunner struct {
	tx                 *fakeTx
	userTx, plainTx    int
	userID             string
	commits, rollbacks int
}

func (r *fakeRunner) WithUserTx(ctx context.Context, userID string, fn func(pgx.Tx) error) error {
	r.userTx++
	r.userID = userID
	return r.run(fn)
}

func (r *fakeRunner) WithTx(_ context.Context, fn func(pgx.Tx) error) error {
	r.plainTx++
	return r.run(fn)
}

func (r *fakeRunner) run(fn func(pgx.Tx) error) error {
	if err := fn(r.tx); err != nil {
		r.rollbacks++
		return err
	}
	r.commits++
	return nil
}

// --- repository ---

func TestPGRepository_GetGateState(t *testing.T) {
	cutoff := time.Now().Truncate(time.Second)
	for _, after := range []*time.Time{nil, &cutoff} {
		runner := &fakeRunner{tx: &fakeTx{row: fakeRow{vals: []any{true, true, false, false, "owner", after}}}}
		got, err := (&PGRepository{runner: runner}).GetGateState(context.Background(), testUserID)
		if err != nil {
			t.Fatal(err)
		}
		if !got.Exists || !got.Active || got.Role != "owner" || got.SessionsValidAfter != after {
			t.Fatalf("unexpected state: %+v", got)
		}
		if !strings.Contains(runner.tx.queries[0].sql, "app.get_access_state($1::uuid)") {
			t.Fatalf("unexpected query: %s", runner.tx.queries[0].sql)
		}
	}
}

var accessRow = fakeRow{vals: []any{true, true, true, false, "owner", (*time.Time)(nil)}}

func TestPGRepository_ChangePasswordEndsSessions(t *testing.T) {
	runner := &fakeRunner{tx: &fakeTx{execTag: "UPDATE 1", row: accessRow}}
	if err := (&PGRepository{runner: runner}).ChangePassword(context.Background(), testUserID, func(context.Context, GateState) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if want := "sessions_valid_after = date_trunc('second', now() - interval '2 seconds')"; !strings.Contains(runner.tx.execs[1].sql, want) {
		t.Fatalf("update misses %q", want)
	}

	runner = &fakeRunner{tx: &fakeTx{execTag: "UPDATE 0", row: accessRow}}
	if err := (&PGRepository{runner: runner}).ChangePassword(context.Background(), testUserID, func(context.Context, GateState) error { return nil }); !errors.Is(err, ErrAccountNotFound) {
		t.Fatalf("err = %v, want ErrAccountNotFound", err)
	}
}

func TestPGRepository_CreatePasswordReset(t *testing.T) {
	req := PasswordResetRequest{Email: "a@b.edu", TokenHash: "h", TTL: 30 * time.Minute, MaxPerHour: 3}

	runner := &fakeRunner{tx: &fakeTx{row: fakeRow{vals: []any{testUserID, "a@b.edu", "Alice"}}}}
	account, stored, err := (&PGRepository{runner: runner}).CreatePasswordReset(context.Background(), req)
	if err != nil || !stored || account.UserID != testUserID || account.FullName != "Alice" {
		t.Fatalf("got %+v %v %v", account, stored, err)
	}
	args := runner.tx.queries[0].args
	if args[0] != "a@b.edu" || args[1] != "h" || args[2] != (*string)(nil) || args[3] != "1800 seconds" || args[4] != 3 {
		t.Fatalf("unexpected args: %v", args)
	}

	runner.tx.row = fakeRow{err: pgx.ErrNoRows}
	if _, stored, err = (&PGRepository{runner: runner}).CreatePasswordReset(context.Background(), req); stored || err != nil {
		t.Fatalf("no row: stored=%v err=%v, want false and nil", stored, err)
	}
	runner.tx.row = fakeRow{err: errors.New("boom")}
	if _, stored, err = (&PGRepository{runner: runner}).CreatePasswordReset(context.Background(), req); stored || err == nil {
		t.Fatalf("error: stored=%v err=%v, want false and an error", stored, err)
	}
}

func TestPGRepository_ResetPasswordTransaction(t *testing.T) {
	callbackErr := errors.New("supabase failed")
	execErr := errors.New("complete failed")
	row := fakeRow{vals: []any{testUserID, "a@b.edu", "alice"}}
	cases := []struct {
		name         string
		row          fakeRow
		callbackErr  error
		execErr      error
		want         error
		wantCallback bool
		wantComplete bool
	}{
		{"success", row, nil, nil, nil, true, true},
		{"nothing to claim", fakeRow{err: pgx.ErrNoRows}, nil, nil, ErrInvalidResetToken, false, false},
		{"callback fails", row, callbackErr, nil, callbackErr, true, false},
		{"complete fails", row, nil, execErr, execErr, true, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			runner := &fakeRunner{tx: &fakeTx{row: tc.row, execErr: tc.execErr}}
			called := false
			err := (&PGRepository{runner: runner}).ResetPassword(context.Background(), "hash", func(_ context.Context, c PasswordResetClaim) error {
				called = true
				if c != (PasswordResetClaim{UserID: testUserID, Email: "a@b.edu", Username: "alice"}) {
					t.Errorf("unexpected claim %+v", c)
				}
				return tc.callbackErr
			})
			if !errors.Is(err, tc.want) || called != tc.wantCallback || (len(runner.tx.execs) == 1) != tc.wantComplete {
				t.Fatalf("err=%v called=%v execs=%d", err, called, len(runner.tx.execs))
			}
			// One transaction, committed only on success: that is what keeps the link usable.
			wantCommits := 0
			if tc.want == nil {
				wantCommits = 1
			}
			if runner.plainTx != 1 || runner.commits != wantCommits || runner.rollbacks != 1-wantCommits {
				t.Fatalf("tx=%d commits=%d rollbacks=%d", runner.plainTx, runner.commits, runner.rollbacks)
			}
		})
	}
}

func TestPGRepository_RecordDenial(t *testing.T) {
	runner := &fakeRunner{tx: &fakeTx{}}
	if err := (&PGRepository{runner: runner}).RecordDenial(context.Background(), testUserID, "GET /x", "req-1"); err != nil {
		t.Fatal(err)
	}
	got := runner.tx.execs[0]
	if runner.userID != testUserID || !strings.Contains(got.sql, "'access.denied'") || !strings.Contains(got.sql, "'route'") ||
		!slices.Equal(got.args, []any{"GET /x", "req-1"}) {
		t.Fatalf("user=%q exec=%+v", runner.userID, got)
	}
}

func TestPGRepository_WithoutDatabase(t *testing.T) {
	ctx := context.Background()
	for name, repo := range map[string]*PGRepository{"nil repo": nil, "nil runner": NewPGRepository(nil), "no pool": NewPGRepository(db.NewPoolRunner(nil, 0))} {
		_, _, createErr := repo.CreatePasswordReset(ctx, PasswordResetRequest{})
		_, gateErr := repo.GetGateState(ctx, testUserID)
		for op, err := range map[string]error{
			"create": createErr,
			"gate":   gateErr,
			"reset":  repo.ResetPassword(ctx, "h", func(context.Context, PasswordResetClaim) error { return nil }),
			"denial": repo.RecordDenial(ctx, testUserID, "GET /", ""),
		} {
			if !errors.Is(err, db.ErrPoolUnavailable) {
				t.Errorf("%s/%s: err = %v, want ErrPoolUnavailable", name, op, err)
			}
		}
	}
}

// --- sessions ---

func TestVerifierIssuedAt(t *testing.T) {
	v := NewVerifier(VerifierOptions{JWTSecret: testSecret})
	claims := makeClaims(testUserID, "admin", "", time.Now().Add(time.Hour))
	issued := time.Now().Add(-time.Minute).Truncate(time.Second)
	claims.IssuedAt = jwt.NewNumericDate(issued)
	got, err := v.Verify(context.Background(), signHS256(t, testSecret, claims))
	if err != nil || !got.IssuedAt.Equal(issued) {
		t.Fatalf("IssuedAt = %v (%v), want %v", got.IssuedAt, err, issued)
	}

	claims.IssuedAt = nil
	got, err = v.Verify(context.Background(), signHS256(t, testSecret, claims))
	if err != nil || !got.IssuedAt.IsZero() {
		t.Fatalf("IssuedAt = %v (%v), want zero", got.IssuedAt, err)
	}
}

func TestSessionsValidAfter(t *testing.T) {
	// The cut-off the database stores for a password change at this moment.
	changedAt := time.Date(2026, 12, 24, 10, 0, 5, 900_000_000, time.UTC)
	cutoff := changedAt.Add(-2 * time.Second).Truncate(time.Second)
	iat := func(at time.Time) time.Time { return at.Truncate(time.Second) }

	cases := []struct {
		name     string
		issuedAt time.Time
		cutoff   *time.Time
		allowed  bool
	}{
		{"never changed", iat(changedAt.Add(-time.Hour)), nil, true},
		{"never changed, no iat", time.Time{}, nil, true},
		{"issued long before", iat(changedAt.Add(-time.Hour)), &cutoff, false},
		{"issued one second before the cut-off", cutoff.Add(-time.Second), &cutoff, false},
		{"issued at the cut-off", cutoff, &cutoff, true},
		{"issued in the same second as the change", iat(changedAt), &cutoff, true},
		{"issued by a clock one second behind", iat(changedAt.Add(-time.Second)), &cutoff, true},
		{"issued later", iat(changedAt.Add(time.Minute)), &cutoff, true},
		{"no iat", time.Time{}, &cutoff, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			state := GateState{Exists: true, Active: true, SessionsValidAfter: tc.cutoff}
			claims := Claims{UserID: testUserID, Role: "admin", IssuedAt: tc.issuedAt}

			for _, route := range [][2]string{{"GET", "/api/v1/submissions"}, {"GET", "/api/v1/auth/me"}, {"POST", "/api/v1/auth/change-password"}} {
				reached := false
				req := httptest.NewRequest(route[0], route[1], nil)
				rec := httptest.NewRecorder()
				RequirePasswordChanged(mockGateRepo{state: state})(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
					reached = true
				})).ServeHTTP(rec, req.WithContext(WithClaims(req.Context(), claims)))
				if reached != tc.allowed {
					t.Fatalf("%v reached = %v, want %v", route, reached, tc.allowed)
				}
				if !tc.allowed && (rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Body.String(), `"error":"unauthorized"`)) {
					t.Fatalf("got %d %s, want 401 unauthorized", rec.Code, rec.Body.String())
				}
			}

			// The handler refuses the old session by itself too, without the middleware.
			repo := &mockAuthRepo{gateState: state, pwEmail: "alice@christuniversity.in"}
			prov := &mockProvisioner{currentPW: testCurrentPassword}
			rec := changePasswordDirect(NewHandler(HandlerOptions{Repo: repo, Provisioner: prov}), claims)
			want := http.StatusNoContent
			if !tc.allowed {
				want = http.StatusUnauthorized
			}
			if rec.Code != want || (prov.updateCalls == 1) != tc.allowed {
				t.Fatalf("change-password = %d with %d updates, want %d", rec.Code, prov.updateCalls, want)
			}
		})
	}
}

func changePasswordDirect(h *Handler, claims Claims) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(
		`{"current_password":"`+testCurrentPassword+`","new_password":"Fake-Strong-Pass-9999"}`))
	req.Header.Set("Authorization", "Bearer caller-jwt")
	rec := httptest.NewRecorder()
	h.ChangePassword(rec, req.WithContext(WithClaims(req.Context(), claims)))
	return rec
}

func TestChangePassword_ChecksAccessItself(t *testing.T) {
	cases := []struct {
		name   string
		state  GateState
		err    error
		status int
	}{
		{"disabled user", GateState{Exists: true}, nil, http.StatusForbidden},
		{"missing user", GateState{}, nil, http.StatusForbidden},
		{"expired temporary password", GateState{Exists: true, Active: true, MustChangePassword: true, TempExpired: true}, nil, http.StatusForbidden},
		{"database unavailable", activeGate, db.ErrPoolUnavailable, http.StatusServiceUnavailable},
		{"database error", activeGate, errors.New("boom"), http.StatusInternalServerError},
		{"first sign-in", GateState{Exists: true, Active: true, MustChangePassword: true}, nil, http.StatusNoContent},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo := &mockAuthRepo{gateState: tc.state, gateErr: tc.err, pwEmail: "alice@christuniversity.in"}
			prov := &mockProvisioner{currentPW: testCurrentPassword}
			rec := changePasswordDirect(NewHandler(HandlerOptions{Repo: repo, Provisioner: prov}), Claims{UserID: testUserID, IssuedAt: time.Now()})
			if rec.Code != tc.status {
				t.Fatalf("status = %d, want %d; body=%s", rec.Code, tc.status, rec.Body.String())
			}
			if tc.status != http.StatusNoContent && prov.signInCalls+prov.updateCalls != 0 {
				t.Fatal("must not reach Supabase")
			}
		})
	}
}

func TestRequirePasswordChanged_FailsClosedOnAnyError(t *testing.T) {
	for _, err := range []error{errors.New("boom"), context.DeadlineExceeded, pgx.ErrNoRows, &pgconn.PgError{Code: "42883"}, db.ErrPoolUnavailable} {
		reached := false
		req := httptest.NewRequest(http.MethodGet, "/x", nil)
		rec := httptest.NewRecorder()
		RequirePasswordChanged(mockGateRepo{state: activeGate, err: err})(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
			reached = true
		})).ServeHTTP(rec, req.WithContext(WithClaims(req.Context(), Claims{UserID: testUserID, Role: "admin"})))
		if reached || rec.Code < 400 {
			t.Fatalf("%v: reached=%v status=%d", err, reached, rec.Code)
		}
	}
}

func TestLiveRoleReplacesTokenRole(t *testing.T) {
	cases := []struct {
		tokenRole, liveRole, wantRole string
		adminAllowed                  bool
	}{
		{"admin", "owner", "owner", false}, // demoted since the token was issued
		{"owner", "admin", "admin", true},
		{"admin", "", "admin", true}, // source without a role keeps the token's
	}
	for _, tc := range cases {
		var gotRole string
		okHandler := http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			claims, _ := ClaimsFromContext(r.Context())
			gotRole = claims.Role
		})
		gate := RequirePasswordChanged(mockGateRepo{state: GateState{Exists: true, Active: true, Role: tc.liveRole}})
		req := httptest.NewRequest(http.MethodGet, "/x", nil)
		req = req.WithContext(WithClaims(req.Context(), Claims{UserID: testUserID, Role: tc.tokenRole}))

		gate(okHandler).ServeHTTP(httptest.NewRecorder(), req)
		if gotRole != tc.wantRole {
			t.Errorf("token %q, live %q: role = %q, want %q", tc.tokenRole, tc.liveRole, gotRole, tc.wantRole)
		}
		rec := httptest.NewRecorder()
		gate(RequireRole("admin")(okHandler)).ServeHTTP(rec, req)
		if (rec.Code == http.StatusOK) != tc.adminAllowed {
			t.Errorf("token %q, live %q: admin route status = %d", tc.tokenRole, tc.liveRole, rec.Code)
		}
	}
}

// --- permissions ---

// expectedPermissions is written out by hand so that a change to the matrix must be made twice.
var expectedPermissions = map[string]map[string]string{
	"admin": {
		"element": "read write verify publish manage", "record": "read write verify publish manage",
		"import": "read write verify publish manage", "finding": "read write verify publish manage",
		"snapshot": "read write verify publish manage", "report": "read write verify publish manage",
		"user": "read write verify publish manage", "ownership": "read write verify publish manage",
		"audit": "read",
	},
	"owner": {"element": "read", "record": "read write", "import": "read write"},
	"reviewer": {
		"element": "read", "record": "read verify", "import": "read", "finding": "read write", "snapshot": "read",
		"report": "read", "user": "read", "ownership": "read", "audit": "read",
	},
	"viewer":  {"element": "read", "record": "read", "snapshot": "read", "report": "read"},
	"guest":   {"snapshot": "read"},
	"unknown": {},
}

func TestPGPermissionChecker_EveryRoleAndPermission(t *testing.T) {
	actions := []string{"read", "write", "verify", "publish", "manage", "delete"}
	resources := []string{"element", "record", "import", "finding", "snapshot", "report", "user", "ownership", "audit", "nothing"}

	for role, byResource := range expectedPermissions {
		for _, resource := range resources {
			for _, action := range actions {
				want := slices.Contains(strings.Fields(byResource[resource]), action)
				perm := Permission{Action: action, Resource: resource}
				// The token claims the opposite end of the scale: it must not matter.
				claims := Claims{UserID: testUserID, Role: "admin"}
				if role == "admin" {
					claims.Role = "guest"
				}

				queried := &fakeRunner{tx: &fakeTx{row: fakeRow{vals: []any{role}}}}
				got, err := NewPGPermissionChecker(queried).HasAnyPermission(context.Background(), claims, perm)
				if err != nil || got != want || queried.userTx != 1 || queried.userID != testUserID {
					t.Errorf("query: %s %s:%s = %v (%v, %d queries), want %v", role, action, resource, got, err, queried.userTx, want)
				}

				reused := &fakeRunner{tx: &fakeTx{row: fakeRow{err: errors.New("must not be queried")}}}
				ctx := withGateState(context.Background(), testUserID, GateState{Exists: true, Active: true, Role: role})
				got, err = NewPGPermissionChecker(reused).HasAnyPermission(ctx, claims, perm)
				if err != nil || got != want || reused.userTx != 0 {
					t.Errorf("context: %s %s:%s = %v (%v, %d queries), want %v", role, action, resource, got, err, reused.userTx, want)
				}
			}
		}
	}
}

func TestPGPermissionChecker_ContextState(t *testing.T) {
	const otherUser = "33333333-3333-3333-3333-333333333333"
	perm := Permission{Action: "manage", Resource: "user"}
	cases := []struct {
		name        string
		stateUser   string
		state       GateState
		row         fakeRow
		want        bool
		wantErr     bool
		wantQueries int
	}{
		{"inactive state denies", testUserID, GateState{Exists: true, Role: "admin"}, fakeRow{}, false, false, 0},
		{"state without role queries", testUserID, activeGate, fakeRow{vals: []any{"admin"}}, true, false, 1},
		{"state of another user is ignored", otherUser, GateState{Exists: true, Active: true, Role: "admin"}, fakeRow{vals: []any{"guest"}}, false, false, 1},
		{"no active row denies", otherUser, GateState{}, fakeRow{err: pgx.ErrNoRows}, false, false, 1},
		{"database error", otherUser, GateState{}, fakeRow{err: errors.New("boom")}, false, true, 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			runner := &fakeRunner{tx: &fakeTx{row: tc.row}}
			ctx := withGateState(context.Background(), tc.stateUser, tc.state)
			got, err := NewPGPermissionChecker(runner).HasAnyPermission(ctx, Claims{UserID: testUserID, Role: "admin"}, perm)
			if got != tc.want || (err != nil) != tc.wantErr || runner.userTx != tc.wantQueries {
				t.Fatalf("got %v, %v after %d queries", got, err, runner.userTx)
			}
		})
	}

	t.Run("full chain runs no second query", func(t *testing.T) {
		runner := &fakeRunner{tx: &fakeTx{row: fakeRow{vals: []any{true, true, false, false, "admin", nil}}}}
		chain := RequirePasswordChanged(&PGRepository{runner: runner})(
			RequirePermission(NewPGPermissionChecker(runner), "manage", "user")(
				http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusTeapot) })))
		req := httptest.NewRequest(http.MethodGet, "/x", nil)
		rec := httptest.NewRecorder()
		chain.ServeHTTP(rec, req.WithContext(WithClaims(req.Context(), Claims{UserID: testUserID, Role: "viewer"})))
		if rec.Code != http.StatusTeapot || runner.plainTx != 1 || runner.userTx != 0 {
			t.Fatalf("status=%d gate queries=%d permission queries=%d", rec.Code, runner.plainTx, runner.userTx)
		}
	})
}

// --- login limits ---

func TestLoginLimitsPerEmailAndIP(t *testing.T) {
	cases := []struct {
		name      string
		opts      HandlerOptions
		email, ip int64
		locked    bool
	}{
		{"defaults below", HandlerOptions{}, 9, 49, false},
		{"default email limit", HandlerOptions{}, 10, 0, true},
		{"default IP limit", HandlerOptions{}, 0, 50, true},
		{"email limit does not apply to the IP", HandlerOptions{MaxFailures: 2}, 1, 10, false},
		{"custom IP limit", HandlerOptions{MaxFailuresIP: 3}, 0, 3, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo := &mockAuthRepo{found: true, account: LoginAccount{UserID: testUserID, Email: "a@b.edu"}, gateState: activeGate, emailFailures: tc.email, ipFailures: tc.ip}
			opts := tc.opts
			opts.Repo, opts.Provisioner = repo, &mockProvisioner{}
			rec := postJSON(NewHandler(opts).Login, "/api/v1/auth/login", `{"identifier":"a@b.edu","password":"Fake-Pass-0000"}`)
			if (rec.Code == http.StatusTooManyRequests) != tc.locked {
				t.Fatalf("status = %d, locked want %v", rec.Code, tc.locked)
			}
			if repo.gotCountWindow != 10*time.Minute {
				t.Fatalf("window = %v, want 10m", repo.gotCountWindow)
			}
		})
	}
}

// --- denied access audit ---

type denial struct{ userID, route, requestID string }

type fakeDenialRecorder struct {
	got      []denial
	err      error
	ctxErr   error
	deadline time.Duration
}

func (f *fakeDenialRecorder) RecordDenial(ctx context.Context, userID, route, requestID string) error {
	f.got = append(f.got, denial{userID, route, requestID})
	f.ctxErr = ctx.Err()
	if d, ok := ctx.Deadline(); ok {
		f.deadline = time.Until(d)
	}
	return f.err
}

func TestRecordDenials(t *testing.T) {
	respond := func(status int) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if status != 0 {
				w.WriteHeader(status)
			}
			_, _ = w.Write([]byte("body"))
		})
	}
	gate := func(state GateState, next http.Handler) http.Handler {
		return RequirePasswordChanged(mockGateRepo{state: state})(next)
	}
	cases := []struct {
		name     string
		inner    http.Handler
		noClaims bool
		status   int
		want     int
	}{
		{"handler 403", respond(403), false, 403, 1},
		{"role gate", RequireRole("admin")(respond(200)), false, 403, 1},
		{"permission gate", RequirePermission(&mockPermChecker{}, "manage", "user")(respond(200)), false, 403, 1},
		{"inactive account gate", gate(GateState{}, respond(200)), false, 403, 1},
		{"implicit 200", respond(0), false, 200, 0},
		{"handler 401", respond(401), false, 401, 1},
		{"404", respond(404), false, 404, 0},
		{"403 without claims", respond(403), true, 403, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rcd := &fakeDenialRecorder{}
			ctx, cancel := context.WithCancel(context.Background())
			if !tc.noClaims {
				ctx = WithClaims(ctx, Claims{UserID: testUserID, Role: "owner"})
			}
			cancel() // the client is gone: recording must still work
			req := httptest.NewRequest(http.MethodPatch, "/api/v1/admin/users/7?secret=1", nil).WithContext(ctx)
			rec := httptest.NewRecorder()
			rec.Header().Set("X-Request-Id", "AB12CD")
			RecordDenials(rcd)(tc.inner).ServeHTTP(rec, req)

			if rec.Code != tc.status || rec.Body.Len() == 0 {
				t.Fatalf("response changed: %d %q", rec.Code, rec.Body.String())
			}
			if len(rcd.got) != tc.want {
				t.Fatalf("recorded %d denials, want %d", len(rcd.got), tc.want)
			}
			if tc.want == 1 {
				if rcd.got[0] != (denial{testUserID, "PATCH /api/v1/admin/users/7", "AB12CD"}) {
					t.Fatalf("unexpected denial %+v", rcd.got[0])
				}
				if rcd.ctxErr != nil || rcd.deadline <= 0 || rcd.deadline > 2*time.Second {
					t.Fatalf("context err=%v deadline=%v, want detached with at most 2s", rcd.ctxErr, rcd.deadline)
				}
			}
		})
	}

	t.Run("behind Authenticate, request id from chi", func(t *testing.T) {
		rcd := &fakeDenialRecorder{}
		chain := middleware.RequestID(Authenticate(NewVerifier(VerifierOptions{JWTSecret: testSecret}))(RecordDenials(rcd)(RequireRole("admin")(respond(200)))))
		req := httptest.NewRequest(http.MethodGet, "/x", nil)
		req.Header.Set("X-Request-Id", "from-chi")
		req.Header.Set("Authorization", "Bearer "+signHS256(t, testSecret, makeClaims(testUserID, "owner", "", time.Now().Add(time.Hour))))
		chain.ServeHTTP(httptest.NewRecorder(), req)
		if len(rcd.got) != 1 || rcd.got[0] != (denial{testUserID, "GET /x", "from-chi"}) {
			t.Fatalf("got %+v", rcd.got)
		}
	})

	t.Run("failure is only logged, without its text", func(t *testing.T) {
		var logs bytes.Buffer
		old := slog.Default()
		slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
		defer slog.SetDefault(old)

		req := httptest.NewRequest(http.MethodGet, "/x", nil)
		rec := httptest.NewRecorder()
		RecordDenials(&fakeDenialRecorder{err: errors.New("raw db text")})(respond(403)).
			ServeHTTP(rec, req.WithContext(WithClaims(req.Context(), Claims{UserID: testUserID})))
		if rec.Code != http.StatusForbidden || !strings.Contains(logs.String(), "failed to record denied access") || strings.Contains(logs.String(), "raw db text") {
			t.Fatalf("status=%d logs=%s", rec.Code, logs.String())
		}
	})

	t.Run("nil recorder passes through", func(t *testing.T) {
		rec := httptest.NewRecorder()
		RecordDenials(nil)(respond(403)).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/x", nil))
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d", rec.Code)
		}
	})
}

type hijackableWriter struct {
	*httptest.ResponseRecorder
	hijacked bool
}

func (h *hijackableWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	h.hijacked = true
	return nil, nil, nil
}

func TestRecordDenials_KeepsResponseWriterFeatures(t *testing.T) {
	inner := &hijackableWriter{ResponseRecorder: httptest.NewRecorder()}
	req := httptest.NewRequest(http.MethodGet, "/x", nil)
	RecordDenials(&fakeDenialRecorder{})(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if u, ok := w.(interface{ Unwrap() http.ResponseWriter }); !ok || u.Unwrap() != http.ResponseWriter(inner) {
			t.Error("Unwrap must return the original writer")
		}
		if _, ok := w.(http.Flusher); !ok {
			t.Error("Flusher lost")
		}
		if err := http.NewResponseController(w).Flush(); err != nil {
			t.Errorf("Flush: %v", err)
		}
		if _, _, err := http.NewResponseController(w).Hijack(); err != nil {
			t.Errorf("Hijack: %v", err)
		}
	})).ServeHTTP(inner, req.WithContext(WithClaims(req.Context(), Claims{UserID: testUserID})))
	if !inner.Flushed || !inner.hijacked {
		t.Fatalf("flushed=%v hijacked=%v, want both", inner.Flushed, inner.hijacked)
	}
}

func TestAuditText(t *testing.T) {
	for in, want := range map[string]string{
		"GET /a\x00b\nc":  "GET /abc",
		"GET /\xff\xfeok": "GET /ok",
		"0123456789":      "01234567",
		"1234567é":        "1234567", // no half character
	} {
		if got := auditText(in, 8); got != want && !(len(in) > 10 && auditText(in, 100) == want) {
			t.Errorf("auditText(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestChangePassword_ChecksAgainUnderTheLock(t *testing.T) {
	cutoff := time.Now()
	repo := &mockAuthRepo{
		pwEmail:     "a@b.edu",
		gateState:   GateState{Exists: true, Active: true, MustChangePassword: true},
		lockedState: &GateState{Exists: true, Active: true, MustChangePassword: true, SessionsValidAfter: &cutoff},
	}
	prov := &mockProvisioner{signInErr: ErrInvalidCredentials}
	h := NewHandler(HandlerOptions{Repo: repo, Provisioner: prov})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(`{"new_password":"Fake-Strong-Pass-9999"}`))
	req.Header.Set("Authorization", "Bearer jwt")
	req = req.WithContext(WithClaims(req.Context(), Claims{UserID: testUserID, IssuedAt: cutoff.Add(-time.Minute)}))
	rec := httptest.NewRecorder()
	h.ChangePassword(rec, req)
	if rec.Code != http.StatusUnauthorized || prov.updateCalls != 0 || repo.completeCalls != 0 {
		t.Fatalf("status %d, %d Supabase updates, %d completions", rec.Code, prov.updateCalls, repo.completeCalls)
	}
}
