package admin

import (
	"errors"
	"net/http"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

// Handler serves GET /api/v1/auth/me.
type Handler struct {
	repo Repository
}

// NewHandler constructs an admin HTTP handler.
func NewHandler(repo Repository) *Handler {
	return &Handler{repo: repo}
}

// GetMe handles GET /api/v1/auth/me.
func (h *Handler) GetMe(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "admin repository unavailable")
		return
	}

	me, err := h.repo.GetMe(r.Context(), claims.UserID)
	if err != nil {
		if errors.Is(err, ErrAccountInactive) {
			httpx.WriteError(w, http.StatusForbidden, "account_inactive", "account is not active")
			return
		}
		httpx.WriteRepoError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, me)
}
