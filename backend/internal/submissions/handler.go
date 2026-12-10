package submissions

import (
	"errors"
	"io"
	"net/http"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

// Handler serves /api/v1/submissions endpoints.
type Handler struct {
	repo Repository
}

// NewHandler constructs a submissions HTTP handler.
func NewHandler(repo Repository) *Handler {
	return &Handler{repo: repo}
}

// ListSubmissions handles GET /api/v1/submissions.
func (h *Handler) ListSubmissions(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "submissions repository unavailable")
		return
	}

	rows, err := h.repo.List(r.Context(), claims.TenantID, claims.UserID)
	if err != nil {
		httpx.WriteRepoError(w, err)
		return
	}
	if rows == nil {
		rows = []SubmissionRecord{}
	}

	httpx.WriteJSON(w, http.StatusOK, ListResponse{Items: rows})
}

// CreateSubmission handles POST /api/v1/submissions.
func (h *Handler) CreateSubmission(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "submissions repository unavailable")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, MaxSubmissionBodyBytes)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.WriteError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "submission payload exceeds 64 KiB limit")
			return
		}
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "failed to read request body")
		return
	}

	validated, err := DecodeAndValidateCreateRequest(body)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	created, err := h.repo.Create(r.Context(), claims.TenantID, claims.UserID, validated)
	if err != nil {
		httpx.WriteRepoError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, created)
}
