package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

const (
	maxAuthBodyBytes     int64 = 32 * 1024
	defaultMaxFailures         = 10
	defaultMaxFailuresIP       = 50
	defaultLockoutWindow       = 10 * time.Minute
	defaultDummyWorkTime       = 150 * time.Millisecond
)

// HandlerOptions configures the auth HTTP Handler.
type HandlerOptions struct {
	Repo         AuthRepository
	Provisioner  AuthProvisioner
	TrustedCIDRs []*net.IPNet
	// MaxFailures limits failed logins per email within LockoutWindow (default 10).
	MaxFailures int
	// MaxFailuresIP limits failed logins, and separately password reset requests, per
	// client IP within LockoutWindow (default 50, because a campus can share one IP).
	MaxFailuresIP int
	LockoutWindow time.Duration
	DummyWork     func(context.Context)

	// ResetMailer and ResetURL (absolute http(s) URL of the reset page) are both required
	// for ForgotPassword, which answers 503 without them.
	ResetMailer ResetMailer
	ResetURL    string
	// ResetHold, when positive, makes forgot-password wait for its work and reply no sooner
	// than this. Set it only where the host may pause the process after the response.
	ResetHold time.Duration
	// ResetTTL is the lifetime of a reset link (default 30 minutes).
	ResetTTL time.Duration
	// ResetMaxPerHour limits reset links per account (default 3).
	ResetMaxPerHour int
	// Logger defaults to slog.Default().
	Logger *slog.Logger
}

// Handler serves the /api/v1/auth login, change-password, forgot-password and
// reset-password endpoints.
type Handler struct {
	repo          AuthRepository
	provisioner   AuthProvisioner
	trustedCIDRs  []*net.IPNet
	maxFailures   int
	maxFailuresIP int
	lockoutWindow time.Duration
	dummyWork     func(context.Context)

	resetMailer     ResetMailer
	resetURL        *url.URL
	resetTTL        time.Duration
	resetHold       time.Duration
	resetMaxPerHour int
	resetLimiter    *ipLimiter
	background      *backgroundTasks
	logger          *slog.Logger

	inFlight attemptCounter
}

// LoginRequest is the request body for POST /api/v1/auth/login.
type LoginRequest struct {
	Identifier string `json:"identifier"`
	Password   string `json:"password"`
}

// LoginUserDTO is the user summary returned inside LoginResponse.
type LoginUserDTO struct {
	ID       string `json:"id"`
	Email    string `json:"email"`
	FullName string `json:"full_name"`
	Role     string `json:"role"`
	IsAdmin  bool   `json:"is_admin"`
}

// LoginResponse is the 200 OK response body for POST /api/v1/auth/login.
type LoginResponse struct {
	AccessToken        string       `json:"access_token"`
	RefreshToken       string       `json:"refresh_token"`
	ExpiresIn          int          `json:"expires_in"`
	TokenType          string       `json:"token_type"`
	MustChangePassword bool         `json:"must_change_password"`
	User               LoginUserDTO `json:"user"`
}

// ChangePasswordRequest is the request body for POST /api/v1/auth/change-password.
// CurrentPassword is required except while a temporary password is being replaced.
type ChangePasswordRequest struct {
	CurrentPassword string `json:"current_password,omitempty"`
	NewPassword     string `json:"new_password"`
}

type weakPasswordErrorBody struct {
	Error   string   `json:"error"`
	Message string   `json:"message"`
	Reasons []string `json:"reasons"`
}

type tooManyAttemptsErrorBody struct {
	Error             string `json:"error"`
	Message           string `json:"message"`
	RetryAfterSeconds int    `json:"retry_after_seconds"`
}

// NewHandler constructs an auth HTTP Handler with secure defaults.
func NewHandler(opts HandlerOptions) *Handler {
	maxFailures := opts.MaxFailures
	if maxFailures <= 0 {
		maxFailures = defaultMaxFailures
	}
	maxFailuresIP := opts.MaxFailuresIP
	if maxFailuresIP <= 0 {
		maxFailuresIP = defaultMaxFailuresIP
	}
	lockoutWindow := opts.LockoutWindow
	if lockoutWindow <= 0 {
		lockoutWindow = defaultLockoutWindow
	}
	dummyWork := opts.DummyWork
	if dummyWork == nil {
		dummyWork = defaultDummyWork
	}
	resetTTL := opts.ResetTTL
	if resetTTL <= 0 {
		resetTTL = defaultResetTTL
	}
	resetMaxPerHour := opts.ResetMaxPerHour
	if resetMaxPerHour <= 0 {
		resetMaxPerHour = defaultResetMaxPerHour
	}
	logger := opts.Logger
	if logger == nil {
		logger = slog.Default()
	}

	return &Handler{
		repo:          opts.Repo,
		provisioner:   opts.Provisioner,
		trustedCIDRs:  opts.TrustedCIDRs,
		maxFailures:   maxFailures,
		maxFailuresIP: maxFailuresIP,
		lockoutWindow: lockoutWindow,
		dummyWork:     dummyWork,

		resetMailer:     opts.ResetMailer,
		resetURL:        parseResetURL(opts.ResetURL),
		resetTTL:        resetTTL,
		resetHold:       opts.ResetHold,
		resetMaxPerHour: resetMaxPerHour,
		resetLimiter:    newIPLimiter(maxFailuresIP, lockoutWindow),
		background:      newBackgroundTasks(logger),
		logger:          logger,
	}
}

// Login handles POST /api/v1/auth/login.
func (h *Handler) Login(w http.ResponseWriter, r *http.Request) {
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth repository unavailable")
		return
	}

	var req LoginRequest
	if !decodeAuthRequest(w, r, &req) {
		return
	}

	identifier, err := validateLoginIdentifier(req.Identifier)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	if req.Password == "" || len(req.Password) > maxPasswordLen || strings.ContainsRune(req.Password, '\x00') {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "password is required and must be at most 128 characters")
		return
	}

	clientIP := h.resolveClientIP(r)
	if h.provisioner == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth provisioner unavailable")
		return
	}

	account, found, err := h.repo.LookupLoginAccount(r.Context(), identifier)
	if err != nil {
		httpx.WriteRepoError(w, err)
		return
	}

	attemptEmail := identifier
	var userPtr *string
	if found {
		attemptEmail = strings.ToLower(strings.TrimSpace(account.Email))
		userPtr = &account.UserID
	}

	// Attempts still being checked count as failures, so that many guesses sent at the same
	// moment cannot all pass the check below before the first one is recorded.
	others := h.inFlight.enter(attemptEmail)
	defer h.inFlight.leave(attemptEmail)

	emailFailures, ipFailures, err := h.repo.CountRecentLoginFailures(r.Context(), attemptEmail, clientIP, h.lockoutWindow)
	if err != nil {
		httpx.WriteRepoError(w, err)
		return
	}
	if emailFailures+int64(others) >= int64(h.maxFailures) || ipFailures >= int64(h.maxFailuresIP) {
		if err := h.repo.RecordLoginEvent(r.Context(), userPtr, attemptEmail, clientIP, LoginResultLocked); err != nil {
			httpx.WriteRepoError(w, err)
			return
		}
		h.writeTooManyAttempts(w, emailFailures, ipFailures)
		return
	}

	if !found {
		h.dummyWork(r.Context())
		if err := h.repo.RecordLoginEvent(r.Context(), nil, attemptEmail, clientIP, LoginResultFailure); err != nil {
			httpx.WriteRepoError(w, err)
			return
		}
		httpx.WriteError(w, http.StatusUnauthorized, "invalid_credentials", "invalid credentials")
		return
	}

	tokenRes, signInErr := h.provisioner.SignInWithPassword(r.Context(), account.Email, req.Password)
	if signInErr != nil && !errors.Is(signInErr, ErrHookAccountInactive) {
		if errors.Is(signInErr, ErrInvalidCredentials) {
			if err := h.repo.RecordLoginEvent(r.Context(), userPtr, attemptEmail, clientIP, LoginResultFailure); err != nil {
				httpx.WriteRepoError(w, err)
				return
			}
			httpx.WriteError(w, http.StatusUnauthorized, "invalid_credentials", "invalid credentials")
			return
		}
		if errors.Is(signInErr, ErrAuthProvisionerUnavailable) {
			httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "authentication provider unavailable")
			return
		}
		httpx.WriteError(w, http.StatusBadGateway, "upstream_error", "authentication provider failed")
		return
	}

	gate, err := h.repo.GetGateState(r.Context(), account.UserID)
	if err != nil {
		httpx.WriteRepoError(w, err)
		return
	}

	if !gate.Exists || !gate.Active || errors.Is(signInErr, ErrHookAccountInactive) {
		if err := h.repo.RecordLoginEvent(r.Context(), userPtr, attemptEmail, clientIP, LoginResultDisabled); err != nil {
			httpx.WriteRepoError(w, err)
			return
		}
		httpx.WriteError(w, http.StatusForbidden, "account_inactive", "user account is inactive")
		return
	}

	if gate.MustChangePassword && gate.TempExpired {
		if err := h.repo.RecordLoginEvent(r.Context(), userPtr, attemptEmail, clientIP, LoginResultFailure); err != nil {
			httpx.WriteRepoError(w, err)
			return
		}
		httpx.WriteError(w, http.StatusForbidden, "temp_password_expired", "temporary password has expired; contact your administrator")
		return
	}

	if err := h.repo.RecordLoginEvent(r.Context(), userPtr, attemptEmail, clientIP, LoginResultSuccess); err != nil {
		httpx.WriteRepoError(w, err)
		return
	}
	if err := h.repo.TouchLastLogin(r.Context(), account.UserID); err != nil {
		httpx.WriteRepoError(w, err)
		return
	}

	tokenType := tokenRes.TokenType
	if tokenType == "" {
		tokenType = "bearer"
	}

	httpx.WriteJSON(w, http.StatusOK, LoginResponse{
		AccessToken:        tokenRes.AccessToken,
		RefreshToken:       tokenRes.RefreshToken,
		ExpiresIn:          tokenRes.ExpiresIn,
		TokenType:          tokenType,
		MustChangePassword: gate.MustChangePassword,
		User: LoginUserDTO{
			ID:       account.UserID,
			Email:    account.Email,
			FullName: account.FullName,
			Role:     account.Role,
			IsAdmin:  account.IsAdmin,
		},
	})
}

// ChangePassword handles POST /api/v1/auth/change-password.
func (h *Handler) ChangePassword(w http.ResponseWriter, r *http.Request) {
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth repository unavailable")
		return
	}

	claims, ok := ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return
	}
	bearerToken, ok := extractBearerToken(r.Header.Get("Authorization"))
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "missing or malformed bearer token")
		return
	}

	// RequirePasswordChanged has normally checked this already. Changing a password must
	// never depend on the route being wired behind it, so check again here.
	state, ok := gateStateFromContext(r.Context(), claims.UserID)
	if !ok {
		var err error
		if state, err = h.repo.GetGateState(r.Context(), claims.UserID); err != nil {
			httpx.WriteRepoError(w, err)
			return
		}
	}
	if denied := checkAccess(claims, state); denied != nil {
		httpx.WriteError(w, denied.status, denied.code, denied.message)
		return
	}

	if h.provisioner == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth provisioner unavailable")
		return
	}

	var req ChangePasswordRequest
	if !decodeAuthRequest(w, r, &req) {
		return
	}

	email, username, err := h.repo.GetUserForPasswordChange(r.Context(), claims.UserID)
	if err != nil {
		if errors.Is(err, ErrAccountNotFound) {
			httpx.WriteError(w, http.StatusForbidden, "account_inactive", "user account is inactive")
			return
		}
		httpx.WriteRepoError(w, err)
		return
	}

	if reasons := ValidateNewPassword(req.NewPassword, email, username); len(reasons) > 0 {
		httpx.WriteJSON(w, http.StatusBadRequest, weakPasswordErrorBody{
			Error:   "weak_password",
			Message: "password does not meet policy requirements",
			Reasons: reasons,
		})
		return
	}

	// A forced change of a temporary password follows a sign-in with it; any other change
	// must prove the current password.
	forced := state.MustChangePassword
	if !forced {
		if !h.checkCurrentPassword(w, r, claims.UserID, email, req.CurrentPassword) {
			return
		}
		if req.NewPassword == req.CurrentPassword {
			writeSamePassword(w)
			return
		}
	} else if _, err := h.provisioner.SignInWithPassword(r.Context(), email, req.NewPassword); err == nil {
		// The candidate is the current temporary password.
		writeSamePassword(w)
		return
	} else if !errors.Is(err, ErrInvalidCredentials) {
		writeVerifyError(w, err)
		return
	}

	// Detached from the client connection: a disconnect between the Supabase update and the
	// commit would otherwise leave a changed password with the old sessions still valid.
	detached := context.WithoutCancel(r.Context())
	txCtx, cancel := context.WithTimeout(detached, resetTxTimeout)
	defer cancel()

	var denied *accessDenial
	var authErr error
	err = h.repo.ChangePassword(txCtx, claims.UserID, func(ctx context.Context, current GateState) error {
		// Checked again under the lock: an invitation may have been resent, or the
		// account disabled, since this request was let in.
		if denied = checkAccess(claims, current); denied != nil {
			return errAccessDenied
		}
		if forced && !current.MustChangePassword {
			return errNoLongerForced
		}
		authErr = h.provisioner.UpdateUserPassword(ctx, claims.UserID, req.NewPassword)
		return authErr
	})
	if err != nil {
		switch {
		case denied != nil:
			httpx.WriteError(w, denied.status, denied.code, denied.message)
		case errors.Is(err, errNoLongerForced):
			writeWrongPassword(w)
		case errors.Is(authErr, ErrAuthProvisionerUnavailable):
			httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "authentication provider unavailable")
		case authErr != nil:
			httpx.WriteError(w, http.StatusBadGateway, "upstream_error", "failed to update password in authentication provider")
		case errors.Is(err, ErrAccountNotFound):
			httpx.WriteError(w, http.StatusForbidden, "account_inactive", "user account is inactive")
		default:
			h.logger.Error("password change failed", "user_id", claims.UserID, "reason", safeErrorReason(err))
			httpx.WriteRepoError(w, err)
		}
		return
	}

	revokeCtx, cancelRevoke := context.WithTimeout(detached, resetRevokeTimeout)
	defer cancelRevoke()
	if err := h.provisioner.LogoutOthers(revokeCtx, bearerToken, claims.UserID); err != nil {
		h.logger.Warn("failed to revoke other sessions after password change", "user_id", claims.UserID)
	}

	w.WriteHeader(http.StatusNoContent)
}

// checkCurrentPassword answers the request itself and returns false unless password is the
// account's current one. Wrong guesses count towards the same limits as failed sign-ins.
func (h *Handler) checkCurrentPassword(w http.ResponseWriter, r *http.Request, userID, email, password string) bool {
	if password == "" || len(password) > maxPasswordLen || strings.ContainsRune(password, '\x00') {
		writeWrongPassword(w)
		return false
	}

	attemptEmail := strings.ToLower(strings.TrimSpace(email))
	clientIP := h.resolveClientIP(r)
	others := h.inFlight.enter(attemptEmail)
	defer h.inFlight.leave(attemptEmail)

	emailFailures, ipFailures, err := h.repo.CountRecentLoginFailures(r.Context(), attemptEmail, clientIP, h.lockoutWindow)
	if err != nil {
		httpx.WriteRepoError(w, err)
		return false
	}
	if emailFailures+int64(others) >= int64(h.maxFailures) || ipFailures >= int64(h.maxFailuresIP) {
		if err := h.repo.RecordLoginEvent(r.Context(), &userID, attemptEmail, clientIP, LoginResultLocked); err != nil {
			httpx.WriteRepoError(w, err)
			return false
		}
		h.writeTooManyAttempts(w, emailFailures, ipFailures)
		return false
	}

	_, err = h.provisioner.SignInWithPassword(r.Context(), email, password)
	switch {
	case err == nil:
		return true
	case errors.Is(err, ErrInvalidCredentials):
		if err := h.repo.RecordLoginEvent(r.Context(), &userID, attemptEmail, clientIP, LoginResultFailure); err != nil {
			httpx.WriteRepoError(w, err)
			return false
		}
		writeWrongPassword(w)
	default:
		writeVerifyError(w, err)
	}
	return false
}

func (h *Handler) writeTooManyAttempts(w http.ResponseWriter, emailFailures, ipFailures int64) {
	retryAfter := int(h.lockoutWindow.Seconds())
	if emailFailures < int64(h.maxFailures) && ipFailures < int64(h.maxFailuresIP) {
		retryAfter = 1 // only waiting for attempts that are still being checked
	}
	if retryAfter < 1 {
		retryAfter = 1
	}
	httpx.WriteJSON(w, http.StatusTooManyRequests, tooManyAttemptsErrorBody{
		Error:             "too_many_attempts",
		Message:           "too many failed login attempts; please wait before retrying",
		RetryAfterSeconds: retryAfter,
	})
}

func writeWrongPassword(w http.ResponseWriter) {
	httpx.WriteError(w, http.StatusBadRequest, "current_password_wrong", "Your current password is not correct.")
}

func writeSamePassword(w http.ResponseWriter) {
	httpx.WriteJSON(w, http.StatusBadRequest, weakPasswordErrorBody{
		Error:   "weak_password",
		Message: "password does not meet policy requirements",
		Reasons: []string{"must_differ_from_current"},
	})
}

// writeVerifyError reports a password check that failed for another reason than a wrong password.
func writeVerifyError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrHookAccountInactive):
		httpx.WriteError(w, http.StatusForbidden, "account_inactive", "user account is inactive")
	case errors.Is(err, ErrAuthProvisionerUnavailable):
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "authentication provider unavailable")
	default:
		httpx.WriteError(w, http.StatusBadGateway, "upstream_error", "failed to verify password against authentication provider")
	}
}

func (h *Handler) resolveClientIP(r *http.Request) string {
	if ip, ok := ClientIPFromContext(r.Context()); ok && ip != "" {
		return ip
	}
	return ExtractClientIP(r, h.trustedCIDRs)
}

func defaultDummyWork(ctx context.Context) {
	timer := time.NewTimer(defaultDummyWorkTime)
	defer timer.Stop()
	select {
	case <-ctx.Done():
	case <-timer.C:
	}
}

func decodeStrictJSON(w http.ResponseWriter, r *http.Request, maxBytes int64, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		return err
	}

	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return errors.New("request body must be a JSON object")
	}

	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return errors.New("invalid JSON payload")
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return errors.New("unexpected trailing JSON data")
	}
	return nil
}

var (
	errAccessDenied   = errors.New("access denied")
	errNoLongerForced = errors.New("password change is no longer forced")
)

// attemptCounter counts the sign-in attempts being checked right now, per account.
type attemptCounter struct {
	mu     sync.Mutex
	counts map[string]int
}

// enter adds an attempt and returns how many others were already running.
func (c *attemptCounter) enter(key string) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.counts == nil {
		c.counts = make(map[string]int)
	}
	others := c.counts[key]
	c.counts[key]++
	return others
}

func (c *attemptCounter) leave(key string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.counts[key]--; c.counts[key] <= 0 {
		delete(c.counts, key)
	}
}
