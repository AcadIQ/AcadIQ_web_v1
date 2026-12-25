package users

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

const (
	// DefaultTempPasswordTTL is the default onboarding temporary password lifetime.
	DefaultTempPasswordTTL = 24 * time.Hour
	// DefaultInstitutionName is used in invite emails when InstitutionName is omitted.
	DefaultInstitutionName = "AcadIQ University"

	authRollbackTimeout = 3 * time.Second
)

// HandlerOptions configures the admin user provisioning HTTP handler.
type HandlerOptions struct {
	Repo            Repository
	AuthAdmin       AuthAdmin
	Mailer          InviteMailer
	InstitutionName string
	LoginURL        string
	TempPasswordTTL time.Duration
	Logger          *slog.Logger
}

// Handler serves /api/v1/admin/users endpoints.
type Handler struct {
	repo            Repository
	authAdmin       AuthAdmin
	mailer          InviteMailer
	institutionName string
	loginURL        string
	tempPasswordTTL time.Duration
	logger          *slog.Logger
}

// NewHandler constructs an admin users HTTP handler.
func NewHandler(opts HandlerOptions) *Handler {
	ttl := opts.TempPasswordTTL
	if ttl <= 0 {
		ttl = DefaultTempPasswordTTL
	}
	institutionName := strings.TrimSpace(opts.InstitutionName)
	if institutionName == "" {
		institutionName = DefaultInstitutionName
	}
	logger := opts.Logger
	if logger == nil {
		logger = slog.Default()
	}
	return &Handler{
		repo:            opts.Repo,
		authAdmin:       opts.AuthAdmin,
		mailer:          opts.Mailer,
		institutionName: institutionName,
		loginURL:        strings.TrimSpace(opts.LoginURL),
		tempPasswordTTL: ttl,
		logger:          logger,
	}
}

// CreateUser handles POST /api/v1/admin/users.
func (h *Handler) CreateUser(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil || h.authAdmin == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "user provisioning service unavailable")
		return
	}

	body, ok := readBoundedBody(w, r)
	if !ok {
		return
	}

	validated, err := DecodeAndValidateCreateUserRequest(body)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	if err := h.repo.CheckUserAvailable(r.Context(), claims.UserID, validated.Email, validated.Username); err != nil {
		if errors.Is(err, ErrDuplicateAccount) {
			httpx.WriteError(w, http.StatusConflict, "conflict", "a user with this email or username already exists")
			return
		}
		httpx.WriteRepoError(w, err)
		return
	}

	tempPassword, err := GenerateTempPassword()
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "failed to generate temporary credentials")
		return
	}

	var usernameStr string
	if validated.Username != nil {
		usernameStr = *validated.Username
	}
	authUserID, err := h.authAdmin.CreateUser(r.Context(), validated.Email, tempPassword, validated.FullName, usernameStr)
	if err != nil {
		switch {
		case errors.Is(err, ErrDuplicateAccount):
			httpx.WriteError(w, http.StatusConflict, "conflict", "a user with this email or username already exists")
		case errors.Is(err, ErrAuthUnavailable):
			httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth provider is unavailable")
		default:
			httpx.WriteError(w, http.StatusBadGateway, "upstream_error", "failed to provision user in auth provider")
		}
		return
	}

	expiresAt := time.Now().UTC().Add(h.tempPasswordTTL)
	created, err := h.repo.CreateUser(r.Context(), claims.UserID, CreateUserInput{
		UserID:                authUserID,
		FullName:              validated.FullName,
		Email:                 validated.Email,
		Username:              validated.Username,
		Role:                  validated.Role,
		TempPasswordExpiresAt: expiresAt,
	})
	if err != nil {
		rollbackCtx, cancel := context.WithTimeout(context.Background(), authRollbackTimeout)
		defer cancel()
		if delErr := h.authAdmin.DeleteUser(rollbackCtx, authUserID); delErr != nil {
			h.logWarn("failed to rollback auth user after db create failure", "user_id", authUserID)
		}
		if errors.Is(err, ErrDuplicateAccount) {
			httpx.WriteError(w, http.StatusConflict, "conflict", "a user with this email or username already exists")
			return
		}
		httpx.WriteRepoError(w, err)
		return
	}

	inviteStatus, warnings := h.sendInviteEmail(r.Context(), created, tempPassword, expiresAt)
	if err := h.repo.UpdateInviteStatus(r.Context(), claims.UserID, created.ID, created.InviteSeq, inviteStatus); err != nil {
		h.logWarn("failed to update invite status", "user_id", created.ID, "invite_seq", created.InviteSeq)
	} else {
		created.InviteStatus = inviteStatus
	}

	httpx.WriteJSON(w, http.StatusCreated, CreateUserResponse{
		User: created,
		Invite: InviteInfo{
			Status:    inviteStatus,
			ExpiresAt: expiresAt,
		},
		Warnings: warnings,
	})
}

// ListUsers handles GET /api/v1/admin/users.
func (h *Handler) ListUsers(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "users repository unavailable")
		return
	}

	limit := defaultListLimit
	if rawLimit := strings.TrimSpace(r.URL.Query().Get("limit")); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil || parsed < 1 {
			httpx.WriteError(w, http.StatusBadRequest, "bad_request", "limit must be a positive integer")
			return
		}
		if parsed > maxListLimit {
			parsed = maxListLimit
		}
		limit = parsed
	}
	params := r.URL.Query()
	filter, err := normalizeListFilter(ListUsersFilter{
		Limit:  limit,
		Cursor: strings.TrimSpace(params.Get("cursor")),
		Query:  params.Get("q"),
		Role:   params.Get("role"),
		Status: params.Get("status"),
	})
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	resp, err := h.repo.ListUsers(r.Context(), claims.UserID, filter)
	if err != nil {
		if errors.Is(err, ErrInvalidCursor) {
			httpx.WriteError(w, http.StatusBadRequest, "bad_request", "invalid pagination cursor")
			return
		}
		httpx.WriteRepoError(w, err)
		return
	}
	if resp.Items == nil {
		resp.Items = []UserRecord{}
	}

	httpx.WriteJSON(w, http.StatusOK, resp)
}

// UpdateUser handles PATCH /api/v1/admin/users/{id}.
func (h *Handler) UpdateUser(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "users repository unavailable")
		return
	}

	targetID := strings.TrimSpace(chi.URLParam(r, "id"))
	if !db.IsValidUUID(targetID) {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "invalid user id")
		return
	}

	body, ok := readBoundedBody(w, r)
	if !ok {
		return
	}

	patch, err := DecodeAndValidateUpdateUserRequest(body)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	if strings.EqualFold(targetID, claims.UserID) && (patch.Role != nil || patch.Active != nil) {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "cannot modify your own role or active status")
		return
	}

	updated, err := h.repo.UpdateUser(r.Context(), claims.UserID, targetID, patch)
	if err != nil {
		switch {
		case errors.Is(err, ErrUserNotFound):
			httpx.WriteError(w, http.StatusNotFound, "not_found", "user not found")
		case errors.Is(err, ErrConflict):
			httpx.WriteError(w, http.StatusConflict, "conflict", "operation conflicts with active invariant")
		default:
			httpx.WriteRepoError(w, err)
		}
		return
	}

	httpx.WriteJSON(w, http.StatusOK, updated)
}

// DeleteUser handles DELETE /api/v1/admin/users/{id}. Removing the sign-in account also removes
// the user row. Accounts named on items or entered values are kept; they can be disabled.
func (h *Handler) DeleteUser(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil || h.authAdmin == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "user deletion unavailable")
		return
	}

	targetID := strings.TrimSpace(chi.URLParam(r, "id"))
	if !db.IsValidUUID(targetID) {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "invalid user id")
		return
	}
	if strings.EqualFold(targetID, claims.UserID) {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "cannot delete your own account")
		return
	}

	user, err := h.repo.CheckUserDeletable(r.Context(), claims.UserID, targetID)
	if err != nil {
		switch {
		case errors.Is(err, ErrUserNotFound):
			httpx.WriteError(w, http.StatusNotFound, "not_found", "user not found")
		case errors.Is(err, ErrLastAdmin):
			httpx.WriteError(w, http.StatusConflict, "last_admin", "At least one active admin must remain.")
		case errors.Is(err, ErrUserHasHistory):
			httpx.WriteError(w, http.StatusConflict, "user_has_history", "This person owns items or entered values. Deactivate the account instead.")
		default:
			httpx.WriteRepoError(w, err)
		}
		return
	}

	if err := h.authAdmin.DeleteUser(r.Context(), targetID); err != nil {
		h.logWarn("delete sign-in account failed", "user_id", targetID, "error", err)
		httpx.WriteError(w, http.StatusBadGateway, "auth_upstream_error", "The account could not be deleted. Try again.")
		return
	}

	// The account is gone at this point, so a failed log entry does not fail the request.
	if err := h.repo.RecordUserDeleted(context.WithoutCancel(r.Context()), claims.UserID, user); err != nil {
		h.logWarn("record user deletion failed", "user_id", targetID, "error", err)
	}
	w.WriteHeader(http.StatusNoContent)
}

// BulkUpdateUsers handles PATCH /api/v1/admin/users/bulk. Either every listed user is updated or none.
func (h *Handler) BulkUpdateUsers(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "users repository unavailable")
		return
	}

	body, ok := readBoundedBody(w, r)
	if !ok {
		return
	}
	ids, patch, err := DecodeAndValidateBulkUpdateUsersRequest(body)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	for _, id := range ids {
		if strings.EqualFold(id, claims.UserID) {
			httpx.WriteError(w, http.StatusBadRequest, "bad_request", "cannot modify your own role or active status")
			return
		}
	}

	updated, err := h.repo.BulkUpdateUsers(r.Context(), claims.UserID, ids, patch)
	if err != nil {
		switch {
		case errors.Is(err, ErrUserNotFound):
			httpx.WriteError(w, http.StatusNotFound, "not_found", "one or more users were not found; no user was changed")
		case errors.Is(err, ErrConflict):
			httpx.WriteError(w, http.StatusConflict, "conflict", "operation conflicts with active invariant")
		default:
			httpx.WriteRepoError(w, err)
		}
		return
	}
	if updated == nil {
		updated = []UserRecord{}
	}

	httpx.WriteJSON(w, http.StatusOK, BulkUpdateUsersResponse{Updated: updated})
}

// ResendInvite handles POST /api/v1/admin/users/{id}/resend-invite.
func (h *Handler) ResendInvite(w http.ResponseWriter, r *http.Request) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	if h == nil || h.repo == nil || h.authAdmin == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "user provisioning service unavailable")
		return
	}

	targetID := strings.TrimSpace(chi.URLParam(r, "id"))
	if !db.IsValidUUID(targetID) {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "invalid user id")
		return
	}

	tempPassword, err := GenerateTempPassword()
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "failed to generate temporary credentials")
		return
	}

	expiresAt := time.Now().UTC().Add(h.tempPasswordTTL)
	var authErr error
	updated, err := h.repo.PrepareResendInvite(
		r.Context(),
		claims.UserID,
		targetID,
		expiresAt,
		func(txCtx context.Context) error {
			authErr = h.authAdmin.UpdateUserPassword(txCtx, targetID, tempPassword)
			return authErr
		},
	)
	if err != nil {
		if authErr != nil {
			switch {
			case errors.Is(authErr, ErrAuthUnavailable):
				httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth provider is unavailable")
			case errors.Is(authErr, ErrUserNotFound):
				httpx.WriteError(w, http.StatusNotFound, "not_found", "user not found")
			default:
				httpx.WriteError(w, http.StatusBadGateway, "upstream_error", "failed to update user credentials in auth provider")
			}
			return
		}
		switch {
		case errors.Is(err, ErrUserNotFound):
			httpx.WriteError(w, http.StatusNotFound, "not_found", "user not found")
		case errors.Is(err, ErrResendNotAllowed):
			httpx.WriteError(w, http.StatusConflict, "conflict", "invite resend is only allowed for active users pending password change")
		case errors.Is(err, ErrAuthUnavailable):
			httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth provider is unavailable")
		case errors.Is(err, ErrAuthUpstream):
			httpx.WriteError(w, http.StatusBadGateway, "upstream_error", "failed to update user credentials in auth provider")
		default:
			httpx.WriteRepoError(w, err)
		}
		return
	}

	inviteStatus, warnings := h.sendInviteEmail(r.Context(), updated, tempPassword, expiresAt)
	if err := h.repo.UpdateInviteStatus(r.Context(), claims.UserID, updated.ID, updated.InviteSeq, inviteStatus); err != nil {
		h.logWarn("failed to update invite status", "user_id", updated.ID, "invite_seq", updated.InviteSeq)
	}

	httpx.WriteJSON(w, http.StatusOK, ResendInviteResponse{
		Invite: InviteInfo{
			Status:    inviteStatus,
			ExpiresAt: expiresAt,
		},
		Warnings: warnings,
	})
}

func (h *Handler) sendInviteEmail(ctx context.Context, user UserRecord, tempPassword string, expiresAt time.Time) (string, []string) {
	if h.mailer == nil {
		return "failed", []string{"email_delivery_failed"}
	}
	err := h.mailer.SendInvite(ctx, InviteMessage{
		UserID:          user.ID,
		InviteSeq:       user.InviteSeq,
		ToEmail:         user.Email,
		FullName:        user.FullName,
		InstitutionName: h.institutionName,
		LoginURL:        h.loginURL,
		TempPassword:    tempPassword,
		ExpiresAt:       expiresAt,
	})
	if err != nil {
		warnings := []string{"email_delivery_failed"}
		// Only errors that offer a fixed, secret-free reason are repeated to the admin and the log.
		var why interface{ DeliveryReason() string }
		reason := ""
		if errors.As(err, &why) {
			reason = why.DeliveryReason()
		}
		if reason != "" {
			warnings = append(warnings, reason)
		}
		h.logWarn("invite email delivery failed", "user_id", user.ID, "invite_seq", user.InviteSeq, "reason", reason)
		return "failed", warnings
	}
	return "sent", nil
}

func (h *Handler) logWarn(msg string, args ...any) {
	if h != nil && h.logger != nil {
		h.logger.Warn(msg, args...)
	}
}

func readBoundedBody(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, MaxUserBodyBytes)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.WriteError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "request body exceeds 64 KiB limit")
			return nil, false
		}
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "failed to read request body")
		return nil, false
	}
	return body, true
}
