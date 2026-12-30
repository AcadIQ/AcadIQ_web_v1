package auth

import (
	"cmp"
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

type claimsContextKey struct{}

// Permission represents an action + resource tuple checked against the canonical RBAC matrix.
type Permission struct {
	Action   string
	Resource string
}

// canonicalRolePermissions says what each role may do. public.users.is_admin decides between admin and owner;
// no account can hold the other three.
var canonicalRolePermissions = buildCanonicalRolePermissions()

func buildCanonicalRolePermissions() map[string]map[Permission]struct{} {
	m := map[string]map[Permission]struct{}{
		"admin":    make(map[Permission]struct{}),
		"owner":    make(map[Permission]struct{}),
		"reviewer": make(map[Permission]struct{}),
		"viewer":   make(map[Permission]struct{}),
		"guest":    make(map[Permission]struct{}),
	}
	add := func(role string, actions, resources []string) {
		for _, res := range resources {
			for _, act := range actions {
				m[role][Permission{Action: act, Resource: res}] = struct{}{}
			}
		}
	}

	allActions := []string{"read", "write", "verify", "publish", "manage"}
	add("admin", allActions, []string{"element", "record", "import", "finding", "snapshot", "report", "user", "ownership"})
	add("admin", []string{"read"}, []string{"audit"})

	add("owner", []string{"read", "write"}, []string{"record", "import"})
	// The data dictionary, limited to the attributes assigned to them.
	add("owner", []string{"read"}, []string{"element"})

	add("reviewer", []string{"read"}, []string{"element", "record", "import", "finding", "snapshot", "report", "user", "ownership", "audit"})
	add("reviewer", []string{"verify"}, []string{"record"})
	add("reviewer", []string{"write"}, []string{"finding"})

	add("viewer", []string{"read"}, []string{"element", "record", "snapshot", "report"})

	add("guest", []string{"read"}, []string{"snapshot"})

	return m
}

// PermissionsForRole returns a deterministically sorted slice of canonical permissions for role.
func PermissionsForRole(role string) []Permission {
	perms, ok := canonicalRolePermissions[role]
	if !ok || len(perms) == 0 {
		return []Permission{}
	}
	out := make([]Permission, 0, len(perms))
	for p := range perms {
		out = append(out, p)
	}
	slices.SortFunc(out, func(a, b Permission) int {
		if c := cmp.Compare(a.Resource, b.Resource); c != 0 {
			return c
		}
		return cmp.Compare(a.Action, b.Action)
	})
	return out
}

// RoleHasAnyPermission reports whether role holds at least one of perms in the canonical RBAC matrix.
func RoleHasAnyPermission(role string, perms ...Permission) bool {
	rolePerms, ok := canonicalRolePermissions[role]
	if !ok {
		return false
	}
	for _, p := range perms {
		if _, allowed := rolePerms[p]; allowed {
			return true
		}
	}
	return false
}

// PermissionChecker verifies whether an authenticated user's active DB user record
// holds at least one of the requested permissions.
type PermissionChecker interface {
	HasAnyPermission(ctx context.Context, claims Claims, perms ...Permission) (bool, error)
}

// PGPermissionChecker enforces RBAC against live public.users and the canonical Go RBAC matrix.
type PGPermissionChecker struct {
	runner db.TxRunner
}

// NewPGPermissionChecker creates a PostgreSQL-backed PermissionChecker.
func NewPGPermissionChecker(runner db.TxRunner) *PGPermissionChecker {
	return &PGPermissionChecker{runner: runner}
}

// HasAnyPermission checks the live user active status and role, then verifies
// (role, action, resource) against the canonical Go RBAC matrix. The state loaded by
// RequirePasswordChanged is reused when present; otherwise public.users is queried.
func (c *PGPermissionChecker) HasAnyPermission(ctx context.Context, claims Claims, perms ...Permission) (bool, error) {
	if c == nil || c.runner == nil {
		return false, db.ErrPoolUnavailable
	}
	if len(perms) == 0 {
		return false, nil
	}

	if state, ok := gateStateFromContext(ctx, claims.UserID); ok && state.Role != "" {
		return state.Exists && state.Active && RoleHasAnyPermission(state.Role, perms...), nil
	}

	var role string
	err := c.runner.WithUserTx(ctx, claims.UserID, func(tx pgx.Tx) error {
		const query = `
			SELECT CASE WHEN is_admin THEN 'admin' ELSE 'owner' END
			FROM public.users
			WHERE id = app.current_user_id()
			  AND active = true
		`
		return tx.QueryRow(ctx, query).Scan(&role)
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return false, nil
		}
		return false, err
	}
	return RoleHasAnyPermission(role, perms...), nil
}

// WithClaims stores verified Claims in ctx.
func WithClaims(ctx context.Context, claims Claims) context.Context {
	return context.WithValue(ctx, claimsContextKey{}, claims)
}

// ClaimsFromContext retrieves verified Claims from ctx.
func ClaimsFromContext(ctx context.Context) (Claims, bool) {
	claims, ok := ctx.Value(claimsContextKey{}).(Claims)
	return claims, ok
}

// Authenticate verifies the Bearer JWT on incoming requests (fail-closed).
func Authenticate(verifier TokenVerifier) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if verifier == nil {
				httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication verifier unavailable")
				return
			}

			token, ok := extractBearerToken(r.Header.Get("Authorization"))
			if !ok {
				httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "missing or malformed bearer token")
				return
			}

			claims, err := verifier.Verify(r.Context(), token)
			if err != nil {
				httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "invalid or expired bearer token")
				return
			}

			next.ServeHTTP(w, r.WithContext(WithClaims(r.Context(), claims)))
		})
	}
}

// RequireRole rejects requests whose claims role (the live database role once
// RequirePasswordChanged has run) is not in allowedRoles with 403 Forbidden.
func RequireRole(allowedRoles ...string) func(http.Handler) http.Handler {
	allowed := make(map[string]struct{}, len(allowedRoles))
	for _, role := range allowedRoles {
		allowed[role] = struct{}{}
	}

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			claims, ok := ClaimsFromContext(r.Context())
			if !ok {
				httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
				return
			}

			if _, permitted := allowed[claims.Role]; !permitted {
				httpx.WriteError(w, http.StatusForbidden, "forbidden", "insufficient role privileges")
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}

// RequirePermission enforces a single (action, resource) permission from the canonical RBAC matrix.
func RequirePermission(checker PermissionChecker, action, resource string) func(http.Handler) http.Handler {
	return RequireAnyPermission(checker, Permission{Action: action, Resource: resource})
}

// RequireAnyPermission enforces that the caller holds at least one of the listed permissions.
func RequireAnyPermission(checker PermissionChecker, perms ...Permission) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			claims, ok := ClaimsFromContext(r.Context())
			if !ok {
				httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
				return
			}
			if checker == nil {
				httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "permission checker unavailable")
				return
			}

			allowed, err := checker.HasAnyPermission(r.Context(), claims, perms...)
			if err != nil {
				httpx.WriteRepoError(w, err)
				return
			}
			if !allowed {
				httpx.WriteError(w, http.StatusForbidden, "forbidden", "missing required permission or inactive account")
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}

func extractBearerToken(header string) (string, bool) {
	if len(header) < 8 {
		return "", false
	}
	if !strings.EqualFold(header[:7], "Bearer ") {
		return "", false
	}
	token := strings.TrimSpace(header[7:])
	if token == "" {
		return "", false
	}
	return token, true
}
