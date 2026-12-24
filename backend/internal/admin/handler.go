package admin

import (
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

// MaxControlStateBodyBytes caps PUT /api/v1/admin/control-state payloads at 1 MiB.
const MaxControlStateBodyBytes int64 = 1 << 20

// Handler serves /api/v1/auth/me, /api/v1/admin/control-state, and /api/v1/admin/observations endpoints.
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

	state, err := h.repo.GetControlState(r.Context(), claims.UserID)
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

	body, ok := readBoundedBody(w, r, MaxControlStateBodyBytes, "control state payload exceeds 1 MiB limit")
	if !ok {
		return
	}

	state, err := DecodeAndValidateControlState(body)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	persisted, err := h.repo.UpsertControlState(r.Context(), claims.UserID, state)
	if err != nil {
		httpx.WriteRepoError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, persisted)
}

// CreateObservation handles POST /api/v1/admin/observations.
func (h *Handler) CreateObservation(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "admin repository unavailable")
		return
	}

	body, ok := readBoundedBody(w, r, MaxObservationBodyBytes, "observation payload exceeds 64 KiB limit")
	if !ok {
		return
	}

	input, err := DecodeAndValidateCreateObservationRequest(body)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	created, err := h.repo.CreateObservation(r.Context(), claims.UserID, input)
	if err != nil {
		httpx.WriteRepoError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, created)
}

// UpdateObservation handles PATCH /api/v1/admin/observations/{id}.
func (h *Handler) UpdateObservation(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "admin repository unavailable")
		return
	}

	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if !db.IsValidUUID(id) {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "invalid observation id")
		return
	}

	body, ok := readBoundedBody(w, r, MaxObservationBodyBytes, "observation payload exceeds 64 KiB limit")
	if !ok {
		return
	}

	patch, err := DecodeAndValidateUpdateObservationRequest(body)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	updated, err := h.repo.UpdateObservation(r.Context(), claims.UserID, id, patch)
	if err != nil {
		switch {
		case errors.Is(err, ErrObservationNotFound):
			httpx.WriteError(w, http.StatusNotFound, "not_found", "observation not found")
		case errors.Is(err, ErrInvalidObservationID):
			httpx.WriteError(w, http.StatusBadRequest, "bad_request", "invalid observation id")
		default:
			httpx.WriteRepoError(w, err)
		}
		return
	}

	httpx.WriteJSON(w, http.StatusOK, updated)
}

// DeleteObservation handles DELETE /api/v1/admin/observations/{id}.
func (h *Handler) DeleteObservation(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "admin repository unavailable")
		return
	}

	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if !db.IsValidUUID(id) {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "invalid observation id")
		return
	}

	if err := h.repo.DeleteObservation(r.Context(), claims.UserID, id); err != nil {
		switch {
		case errors.Is(err, ErrObservationNotFound):
			httpx.WriteError(w, http.StatusNotFound, "not_found", "observation not found")
		case errors.Is(err, ErrInvalidObservationID):
			httpx.WriteError(w, http.StatusBadRequest, "bad_request", "invalid observation id")
		default:
			httpx.WriteRepoError(w, err)
		}
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func readBoundedBody(w http.ResponseWriter, r *http.Request, maxBytes int64, tooLargeMessage string) ([]byte, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			httpx.WriteError(w, http.StatusRequestEntityTooLarge, "payload_too_large", tooLargeMessage)
			return nil, false
		}
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "failed to read request body")
		return nil, false
	}
	return body, true
}
