package auth

import (
	"net/http"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

// RequirePasswordChanged enforces live account active status and the
// forced first-login password-change gate via app.get_gate_state.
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

			if !state.Exists || !state.Active {
				httpx.WriteError(w, http.StatusForbidden, "account_inactive", "user account is inactive")
				return
			}

			if state.MustChangePassword {
				if state.TempExpired {
					httpx.WriteError(w, http.StatusForbidden, "temp_password_expired", "temporary password has expired; contact your administrator")
					return
				}
				if !isGateAllowlistedRoute(r) {
					httpx.WriteError(w, http.StatusForbidden, "password_change_required", "password change required before accessing this resource")
					return
				}
			}

			next.ServeHTTP(w, r)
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
