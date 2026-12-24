package auth

import (
	"context"
	"net/http"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

type gateStateContextKey struct{}

// gateStateValue ties a GateState to the user it was loaded for.
type gateStateValue struct {
	userID string
	state  GateState
}

func withGateState(ctx context.Context, userID string, state GateState) context.Context {
	return context.WithValue(ctx, gateStateContextKey{}, gateStateValue{userID: userID, state: state})
}

// gateStateFromContext returns the state loaded for userID earlier in this request.
func gateStateFromContext(ctx context.Context, userID string) (GateState, bool) {
	v, ok := ctx.Value(gateStateContextKey{}).(gateStateValue)
	if !ok || v.userID != userID {
		return GateState{}, false
	}
	return v.state, true
}

type accessDenial struct {
	status  int
	code    string
	message string
}

// checkAccess applies the rules that hold on every authenticated route: the account is
// active, the session was not ended by a password change, and a temporary password has
// not expired. It returns nil when access is allowed.
func checkAccess(claims Claims, state GateState) *accessDenial {
	if !state.Exists || !state.Active {
		return &accessDenial{http.StatusForbidden, "account_inactive", "user account is inactive"}
	}
	// A token without iat has a zero IssuedAt and is refused once a cut-off exists.
	if state.SessionsValidAfter != nil && claims.IssuedAt.Before(*state.SessionsValidAfter) {
		return &accessDenial{http.StatusUnauthorized, "unauthorized", "session has ended; please sign in again"}
	}
	if state.MustChangePassword && state.TempExpired {
		return &accessDenial{http.StatusForbidden, "temp_password_expired", "temporary password has expired; contact your administrator"}
	}
	return nil
}

// RequirePasswordChanged enforces the live account state, refuses sessions older than the
// last password change, and applies the forced first-login password-change gate, all via
// app.get_access_state. It fails closed when the state cannot be loaded.
//
// Handlers further in see the live database role in their Claims instead of the role in
// the JWT, and PGPermissionChecker reuses the loaded state.
// Must run after Authenticate in the middleware chain.
func RequirePasswordChanged(repo GateRepository) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			claims, ok := ClaimsFromContext(r.Context())
			if !ok {
				httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
				return
			}
			if repo == nil {
				httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "gate repository unavailable")
				return
			}

			state, err := repo.GetGateState(r.Context(), claims.UserID)
			if err != nil {
				httpx.WriteRepoError(w, err)
				return
			}

			if denied := checkAccess(claims, state); denied != nil {
				httpx.WriteError(w, denied.status, denied.code, denied.message)
				return
			}
			if state.MustChangePassword && !isGateAllowlistedRoute(r) {
				httpx.WriteError(w, http.StatusForbidden, "password_change_required", "password change required before accessing this resource")
				return
			}

			if state.Role != "" {
				claims.Role = state.Role
			}
			ctx := withGateState(WithClaims(r.Context(), claims), claims.UserID, state)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

func isGateAllowlistedRoute(r *http.Request) bool {
	if r.Method == http.MethodGet && r.URL.Path == "/api/v1/auth/me" {
		return true
	}
	if r.Method == http.MethodPost && r.URL.Path == "/api/v1/auth/change-password" {
		return true
	}
	return false
}
