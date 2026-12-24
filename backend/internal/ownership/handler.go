package ownership

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/users"
)

// UserReader reads the account data shown next to owned items. users.PGRepository implements it.
type UserReader interface {
	GetUser(ctx context.Context, actorID, userID string) (users.UserRecord, error)
	ListRecentSignIns(ctx context.Context, actorID, userID string, limit int) ([]users.SignInEvent, error)
}

// HandlerOptions configures the ownership HTTP handler. Logger defaults to slog.Default().
type HandlerOptions struct {
	Repo   Repository
	Users  UserReader
	Logger *slog.Logger
}

// Handler serves the ownership, hand-over, profile and workspace endpoints.
type Handler struct {
	repo   Repository
	users  UserReader
	logger *slog.Logger
}

// NewHandler constructs an ownership HTTP handler.
func NewHandler(opts HandlerOptions) *Handler {
	logger := opts.Logger
	if logger == nil {
		logger = slog.Default()
	}
	return &Handler{repo: opts.Repo, users: opts.Users, logger: logger}
}

// ListOwnership handles GET /api/v1/admin/ownership.
func (h *Handler) ListOwnership(w http.ResponseWriter, r *http.Request) {
	claims, ok := h.begin(w, r)
	if !ok {
		return
	}
	var unownedOnly bool
	switch r.URL.Query().Get("unowned") {
	case "", "false":
	case "true":
		unownedOnly = true
	default:
		httpx.WriteError(w, http.StatusBadRequest, CodeBadRequest, "unowned must be true or false")
		return
	}

	list, err := h.repo.ListOwnership(r.Context(), claims.UserID, unownedOnly)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	list.Items = nonNilItems(list.Items)
	if list.People == nil {
		list.People = []Person{}
	}
	httpx.WriteJSON(w, http.StatusOK, list)
}

// Assign handles POST /api/v1/admin/ownership/assign.
func (h *Handler) Assign(w http.ResponseWriter, r *http.Request) {
	claims, ok := h.begin(w, r)
	if !ok {
		return
	}
	body, ok := readBody(w, r)
	if !ok {
		return
	}
	input, err := decodeAssignRequest(body)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	updated, err := h.repo.Assign(r.Context(), claims.UserID, input)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, AssignResponse{UpdatedCount: updated})
}

// End handles POST /api/v1/admin/ownership/{id}/end.
func (h *Handler) End(w http.ResponseWriter, r *http.Request) {
	claims, ok := h.begin(w, r)
	if !ok {
		return
	}
	itemID, ok := pathID(w, r, "invalid item id")
	if !ok {
		return
	}
	item, err := h.repo.End(r.Context(), claims.UserID, itemID)
	h.writeItem(w, r, item, err)
}

// PreviewHandover handles POST /api/v1/admin/handover/preview. It changes nothing.
func (h *Handler) PreviewHandover(w http.ResponseWriter, r *http.Request) {
	claims, fromID, toID, ok := h.beginHandover(w, r)
	if !ok {
		return
	}
	preview, err := h.repo.PreviewHandover(r.Context(), claims.UserID, fromID, toID)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	preview.Items = nonNilItems(preview.Items)
	httpx.WriteJSON(w, http.StatusOK, preview)
}

// ExecuteHandover handles POST /api/v1/admin/handover/execute.
func (h *Handler) ExecuteHandover(w http.ResponseWriter, r *http.Request) {
	claims, fromID, toID, ok := h.beginHandover(w, r)
	if !ok {
		return
	}
	moved, err := h.repo.ExecuteHandover(r.Context(), claims.UserID, fromID, toID)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, HandoverResponse{MovedItems: moved})
}

// GetUserDetail handles GET /api/v1/admin/users/{id}.
func (h *Handler) GetUserDetail(w http.ResponseWriter, r *http.Request) {
	claims, ok := h.begin(w, r)
	if !ok {
		return
	}
	userID, ok := pathID(w, r, "invalid user id")
	if !ok {
		return
	}
	h.writeUserDetail(w, r, claims.UserID, userID)
}

// GetProfile handles GET /api/v1/profile/me. The subject is always the caller.
func (h *Handler) GetProfile(w http.ResponseWriter, r *http.Request) {
	claims, ok := h.begin(w, r)
	if !ok {
		return
	}
	h.writeUserDetail(w, r, claims.UserID, claims.UserID)
}

// ListWorkspace handles GET /api/v1/workspace/items.
func (h *Handler) ListWorkspace(w http.ResponseWriter, r *http.Request) {
	claims, ok := h.begin(w, r)
	if !ok {
		return
	}
	items, err := h.repo.ListWorkspace(r.Context(), claims.UserID)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, ItemsResponse{Items: nonNilItems(items)})
}

// SaveValue handles PUT /api/v1/workspace/items/{id}.
func (h *Handler) SaveValue(w http.ResponseWriter, r *http.Request) {
	claims, ok := h.begin(w, r)
	if !ok {
		return
	}
	itemID, ok := pathID(w, r, "invalid item id")
	if !ok {
		return
	}
	body, ok := readBody(w, r)
	if !ok {
		return
	}
	value, evidence, err := decodeSaveValueRequest(body)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	item, err := h.repo.SaveValue(r.Context(), claims.UserID, itemID, value, evidence)
	h.writeItem(w, r, item, err)
}

// VerifyValue handles POST /api/v1/workspace/items/{id}/verify.
func (h *Handler) VerifyValue(w http.ResponseWriter, r *http.Request) {
	claims, ok := h.begin(w, r)
	if !ok {
		return
	}
	itemID, ok := pathID(w, r, "invalid item id")
	if !ok {
		return
	}
	body, ok := readBody(w, r)
	if !ok {
		return
	}
	seenAt, err := decodeVerifyRequest(body)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	item, err := h.repo.VerifyValue(r.Context(), claims.UserID, itemID, seenAt)
	h.writeItem(w, r, item, err)
}

func (h *Handler) begin(w http.ResponseWriter, r *http.Request) (auth.Claims, bool) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return auth.Claims{}, false
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "ownership repository unavailable")
		return auth.Claims{}, false
	}
	return claims, true
}

func (h *Handler) beginHandover(w http.ResponseWriter, r *http.Request) (claims auth.Claims, fromID, toID string, ok bool) {
	claims, ok = h.begin(w, r)
	if !ok {
		return auth.Claims{}, "", "", false
	}
	body, ok := readBody(w, r)
	if !ok {
		return auth.Claims{}, "", "", false
	}
	fromID, toID, err := decodeHandoverRequest(body)
	if err != nil {
		h.writeError(w, r, err)
		return auth.Claims{}, "", "", false
	}
	return claims, fromID, toID, true
}

func (h *Handler) writeUserDetail(w http.ResponseWriter, r *http.Request, actorID, userID string) {
	if h.users == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "users repository unavailable")
		return
	}
	user, err := h.users.GetUser(r.Context(), actorID, userID)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	if !strings.EqualFold(user.ID, userID) {
		h.writeError(w, r, errors.New("user reader returned a different account"))
		return
	}
	items, err := h.repo.ListOwnedItems(r.Context(), actorID, userID)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	signIns, err := h.users.ListRecentSignIns(r.Context(), actorID, userID, recentSignInsLimit)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	if signIns == nil {
		signIns = []users.SignInEvent{}
	}
	httpx.WriteJSON(w, http.StatusOK, UserDetailResponse{
		User:          user,
		OwnedItems:    nonNilItems(items),
		RecentSignIns: signIns,
	})
}

func (h *Handler) writeItem(w http.ResponseWriter, r *http.Request, item Item, err error) {
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, ItemResponse{Item: item})
}

// writeError sends known ownership errors as they are and hides everything else behind a logged 500.
func (h *Handler) writeError(w http.ResponseWriter, r *http.Request, err error) {
	if apiErr, ok := AsError(err); ok {
		httpx.WriteError(w, apiErr.Status, apiErr.Code, apiErr.Message)
		return
	}
	switch {
	case errors.Is(err, users.ErrUserNotFound):
		httpx.WriteError(w, http.StatusNotFound, CodeNotFound, "user not found")
	case errors.Is(err, db.ErrPoolUnavailable), errors.Is(err, db.ErrInvalidContextID):
		httpx.WriteRepoError(w, err)
	default:
		attrs := []any{
			"method", r.Method,
			"path", r.URL.Path,
			"request_id", middleware.GetReqID(r.Context()),
			"error", err,
		}
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) {
			attrs = append(attrs, "sqlstate", pgErr.Code, "constraint", pgErr.ConstraintName)
		}
		h.logger.Error("ownership request failed", attrs...)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "an unexpected internal error occurred")
	}
}

func pathID(w http.ResponseWriter, r *http.Request, message string) (string, bool) {
	id, ok := normalizeUUID(chi.URLParam(r, "id"))
	if !ok {
		httpx.WriteError(w, http.StatusBadRequest, CodeBadRequest, message)
		return "", false
	}
	return id, true
}

func readBody(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, MaxBodyBytes)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.WriteError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "request body exceeds 64 KiB limit")
			return nil, false
		}
		httpx.WriteError(w, http.StatusBadRequest, CodeBadRequest, "failed to read request body")
		return nil, false
	}
	return body, true
}

func nonNilItems(items []Item) []Item {
	if items == nil {
		return []Item{}
	}
	return items
}
