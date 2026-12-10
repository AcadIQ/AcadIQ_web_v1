package overview

import (
	"net/http"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

// Handler serves Module 01 institutional overview endpoints.
type Handler struct {
	repo Repository
}

// NewHandler constructs an overview HTTP handler.
func NewHandler(repo Repository) *Handler {
	return &Handler{repo: repo}
}

// GetOverview handles GET /api/v1/institutional/overview.
func (h *Handler) GetOverview(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "overview repository unavailable")
		return
	}

	payload, err := h.repo.GetOverview(r.Context(), claims.TenantID, claims.UserID)
	if err != nil {
		httpx.WriteRepoError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, payload.ToDTO())
}
