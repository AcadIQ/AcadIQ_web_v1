package auth

import (
	"context"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

type claimsContextKey struct{}

// Permission represents an action + resource tuple checked against public.role_permissions.
type Permission struct {
	Action   string
	Resource string
}

// PermissionChecker verifies whether an authenticated user's active DB profile
// holds at least one of the requested permissions.
type PermissionChecker interface {
	HasAnyPermission(ctx context.Context, claims Claims, perms ...Permission) (bool, error)
}

// PGPermissionChecker enforces RBAC against public.role_permissions inside an RLS transaction.
type PGPermissionChecker struct {
	runner db.TxRunner
}

// NewPGPermissionChecker creates a PostgreSQL-backed PermissionChecker.
func NewPGPermissionChecker(runner db.TxRunner) *PGPermissionChecker {
	return &PGPermissionChecker{runner: runner}
}

// HasAnyPermission checks active profile/tenant status and role_permissions in one round-trip.
func (c *PGPermissionChecker) HasAnyPermission(ctx context.Context, claims Claims, perms ...Permission) (bool, error) {
	if c == nil || c.runner == nil {
		return false, db.ErrPoolUnavailable
	}
	if len(perms) == 0 {
		return false, nil
	}

	actions := make([]string, len(perms))
	resources := make([]string, len(perms))
	for i, p := range perms {
		actions[i] = p.Action
		resources[i] = p.Resource
	}

	var allowed bool
	err := c.runner.WithTenantTx(ctx, claims.TenantID, claims.UserID, func(tx pgx.Tx) error {
		const query = `
			SELECT EXISTS (
				SELECT 1
				FROM public.profiles p
				JOIN public.tenants t ON t.id = p.tenant_id
				JOIN public.role_permissions rp ON rp.role = p.role
				JOIN unnest($1::text[], $2::text[]) AS req(action, resource)
				  ON rp.action::text = req.action AND rp.resource::text = req.resource
				WHERE p.id = app.current_user_id()
				  AND p.tenant_id = app.current_tenant_id()
				  AND p.active = true
				  AND t.status = 'active'
			)
		`
		return tx.QueryRow(ctx, query, actions, resources).Scan(&allowed)
	})
	if err != nil {
		return false, err
	}
	return allowed, nil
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

// RequireRole rejects requests whose JWT role is not in allowedRoles with 403 Forbidden.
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

// RequirePermission enforces a single (action, resource) permission via public.role_permissions.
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
