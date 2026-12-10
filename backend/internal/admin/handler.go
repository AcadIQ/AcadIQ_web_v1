package admin

import (
	"errors"
	"io"
	"net/http"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

// MaxControlStateBodyBytes caps PUT /api/v1/admin/control-state payloads at 1 MiB.
const MaxControlStateBodyBytes int64 = 1 << 20

// Handler serves /api/v1/auth/me and /api/v1/admin/control-state endpoints.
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

	me, err := h.repo.GetMe(r.Context(), claims.TenantID, claims.UserID)
	if err != nil {
		if errors.Is(err, ErrAccountInactive) {
			httpx.WriteError(w, http.StatusForbidden, "forbidden", "account or tenant is not active")
			return
		}
		httpx.WriteRepoError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, me)
}

// GetControlState handles GET /api/v1/admin/control-state.
func (h *Handler) GetControlState(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "admin repository unavailable")
		return
	}

	state, err := h.repo.GetControlState(r.Context(), claims.TenantID, claims.UserID)
	if err != nil {
		httpx.WriteRepoError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, state)
}

// PutControlState handles PUT /api/v1/admin/control-state.
func (h *Handler) PutControlState(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "admin repository unavailable")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, MaxControlStateBodyBytes)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			httpx.WriteError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "control state payload exceeds 1 MiB limit")
			return
		}
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "failed to read request body")
		return
	}

	state, err := DecodeAndValidateControlState(body)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	persisted, err := h.repo.UpsertControlState(r.Context(), claims.TenantID, claims.UserID, state)
	if err != nil {
		httpx.WriteRepoError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, persisted)
}
