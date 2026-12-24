package submissions

import (
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/ownership"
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

	query := r.URL.Query()
	framework := strings.ToUpper(strings.TrimSpace(query.Get("framework")))
	if framework != "" && !IsValidFrameworkCode(framework) {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "framework must be one of NAAC, NIRF, ESG, AQAR, IQAC, GOVERNANCE")
		return
	}

	status := strings.ToLower(strings.TrimSpace(query.Get("status")))
	if status != "" && !IsValidSubmissionStatus(status) {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "status must be one of draft, submitted, verified, needs_review, rejected")
		return
	}

	searchQuery := strings.TrimSpace(query.Get("q"))
	if !utf8.ValidString(searchQuery) || utf8.RuneCountInString(searchQuery) > 200 || hasControlChars(searchQuery) {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "q must be <= 200 printable characters")
		return
	}

	limit := DefaultListLimit
	if rawLimit := strings.TrimSpace(query.Get("limit")); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil || parsed < 1 {
			httpx.WriteError(w, http.StatusBadRequest, "bad_request", "limit must be a positive integer")
			return
		}
		if parsed > MaxListLimit {
			parsed = MaxListLimit
		}
		limit = parsed
	}

	cursor := strings.TrimSpace(query.Get("cursor"))

	res, err := h.repo.List(r.Context(), claims.UserID, ListFilter{
		Framework: framework,
		Status:    status,
		Query:     searchQuery,
		Limit:     limit,
		Cursor:    cursor,
	})
	if err != nil {
		writeSubmissionsError(w, err)
		return
	}
	if res.Items == nil {
		res.Items = []SubmissionRecord{}
	}

	httpx.WriteJSON(w, http.StatusOK, ListResponse{
		Items:      res.Items,
		Total:      res.Total,
		NextCursor: res.NextCursor,
	})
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

	body, ok := readBoundedSubmissionBody(w, r)
	if !ok {
		return
	}

	validated, err := DecodeAndValidateCreateRequest(body)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	created, err := h.repo.Create(r.Context(), claims.UserID, validated)
	if err != nil {
		writeSubmissionsError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, created)
}

// UpdateSubmissionStatus handles PATCH /api/v1/submissions/{id}/status.
func (h *Handler) UpdateSubmissionStatus(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "submissions repository unavailable")
		return
	}

	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if !db.IsValidUUID(id) {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "invalid submission id")
		return
	}

	body, ok := readBoundedSubmissionBody(w, r)
	if !ok {
		return
	}

	input, err := DecodeAndValidateStatusUpdateRequest(body)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	input.ID = id
	input.ActorID = claims.UserID
	input.ActorRole = claims.Role

	updated, err := h.repo.UpdateStatus(r.Context(), claims.UserID, input)
	if err != nil {
		writeSubmissionsError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, updated)
}

func readBoundedSubmissionBody(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, MaxSubmissionBodyBytes)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.WriteError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "submission payload exceeds 64 KiB limit")
			return nil, false
		}
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "failed to read request body")
		return nil, false
	}
	return body, true
}

func writeSubmissionsError(w http.ResponseWriter, err error) {
	if apiErr, ok := ownership.AsError(err); ok {
		httpx.WriteError(w, apiErr.Status, apiErr.Code, apiErr.Message)
		return
	}
	switch {
	case errors.Is(err, ErrActorNotPermitted):
		httpx.WriteError(w, http.StatusForbidden, "forbidden", "missing required permission or inactive account")
	case errors.Is(err, ErrValueChanged):
		httpx.WriteError(w, http.StatusConflict, "value_changed", "The value changed after you opened it. Check the new value, then verify it.")
	case errors.Is(err, ErrSelfVerificationForbidden):
		httpx.WriteError(w, http.StatusForbidden, "forbidden", "reviewers cannot self-verify their own submissions")
	case errors.Is(err, ErrSubmissionNotFound), errors.Is(err, pgx.ErrNoRows):
		httpx.WriteError(w, http.StatusNotFound, "not_found", "submission not found")
	case errors.Is(err, ErrInvalidCursor):
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "invalid pagination cursor")
	default:
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "P0403" {
			httpx.WriteError(w, http.StatusForbidden, "forbidden", "reviewers cannot self-verify their own submissions")
			return
		}
		httpx.WriteRepoError(w, err)
	}
}
