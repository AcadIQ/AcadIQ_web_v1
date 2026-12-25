package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

const (
	defaultResetTTL        = 30 * time.Minute
	defaultResetMaxPerHour = 3
	resetTokenBytes        = 32

	// Together these stay below the server's 15 s write timeout.
	resetTxTimeout     = 9 * time.Second
	resetRevokeTimeout = 4 * time.Second

	forgotPasswordMessage = "If an account exists for this email address, a password reset link is on its way."
)

// PasswordResetMessage is the content of a password reset email. ResetURL carries the
// secret token and must never be logged.
type PasswordResetMessage struct {
	ToEmail        string
	FullName       string
	ResetURL       string
	IdempotencyKey string
	ExpiresAt      time.Time
}

// ResetMailer delivers password reset emails.
type ResetMailer interface {
	SendPasswordReset(ctx context.Context, msg PasswordResetMessage) error
}

// ForgotPasswordRequest is the request body for POST /api/v1/auth/forgot-password.
type ForgotPasswordRequest struct {
	Email          string `json:"email"`
	TurnstileToken string `json:"turnstile_token,omitempty"`
}

// ResetPasswordRequest is the request body for POST /api/v1/auth/reset-password.
type ResetPasswordRequest struct {
	Token       string `json:"token"`
	NewPassword string `json:"new_password"`
}

// weakPasswordError carries policy violations out of the reset transaction.
type weakPasswordError struct {
	reasons []string
}

func (*weakPasswordError) Error() string { return "password does not meet policy requirements" }

// ForgotPassword handles POST /api/v1/auth/forgot-password.
//
// Everything that depends on the account runs after the response, so neither status, body
// nor timing tells whether the account exists. Where the host may pause the process after
// the response (resetHold > 0), the response waits for the work instead, and never comes
// sooner than resetHold, so that timing still says nothing.
func (h *Handler) ForgotPassword(w http.ResponseWriter, r *http.Request) {
	if h == nil || h.repo == nil || h.resetMailer == nil || h.resetURL == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "password reset is unavailable")
		return
	}

	var req ForgotPasswordRequest
	if !decodeAuthRequest(w, r, &req) {
		return
	}
	email, err := validateEmail(req.Email)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	clientIP := h.resolveClientIP(r)
	if h.turnstile == nil || h.turnstile.Verify(r.Context(), req.TurnstileToken, clientIP) != nil {
		httpx.WriteError(w, http.StatusForbidden, "human_verification_failed", "human verification failed")
		return
	}

	var hold <-chan time.Time
	if h.resetHold > 0 {
		hold = time.After(h.resetHold)
	}
	done := make(chan struct{})
	if !h.resetLimiter.allow(clientIP) {
		close(done)
		h.logger.Warn("password reset request dropped", "reason", "too many requests from one IP", "ip", clientIP)
	} else if !h.background.start(r.Context(), "password_reset", func(ctx context.Context) {
		defer close(done)
		h.sendPasswordReset(ctx, email, clientIP)
	}) {
		close(done)
		h.logger.Warn("password reset request dropped", "reason", "too many pending requests")
	}

	if hold != nil {
		<-hold
		<-done
	}
	httpx.WriteJSON(w, http.StatusAccepted, map[string]string{"message": forgotPasswordMessage})
}

// WaitBackground blocks until the work started by ForgotPassword has finished or ctx is
// done. Call it after http.Server.Shutdown and before closing the database pool.
func (h *Handler) WaitBackground(ctx context.Context) error {
	if h == nil {
		return nil
	}
	return h.background.wait(ctx)
}

func (h *Handler) sendPasswordReset(ctx context.Context, email, clientIP string) {
	token, tokenHash := newResetToken()
	expiresAt := time.Now().UTC().Add(h.resetTTL)

	account, stored, err := h.repo.CreatePasswordReset(ctx, PasswordResetRequest{
		Email:      email,
		TokenHash:  tokenHash,
		ClientIP:   clientIP,
		TTL:        h.resetTTL,
		MaxPerHour: h.resetMaxPerHour,
	})
	if err != nil {
		h.logger.Error("failed to store password reset token", "reason", safeErrorReason(err))
		return
	}
	if !stored {
		return
	}

	err = h.resetMailer.SendPasswordReset(ctx, PasswordResetMessage{
		ToEmail:        account.Email,
		FullName:       account.FullName,
		ResetURL:       resetLink(h.resetURL, token),
		IdempotencyKey: "password-reset-" + account.UserID + "-" + rand.Text(),
		ExpiresAt:      expiresAt,
	})
	if err != nil {
		h.logger.Error("password reset email delivery failed", "user_id", account.UserID, "reason", safeErrorReason(err))
	}
}

// ResetPassword handles POST /api/v1/auth/reset-password.
func (h *Handler) ResetPassword(w http.ResponseWriter, r *http.Request) {
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth repository unavailable")
		return
	}
	if h.provisioner == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth provisioner unavailable")
		return
	}

	var req ResetPasswordRequest
	if !decodeAuthRequest(w, r, &req) {
		return
	}
	tokenHash, ok := hashResetToken(req.Token)
	if !ok {
		writeInvalidResetToken(w)
		return
	}

	// Detached from the client connection: a disconnect between the Supabase update and the
	// commit would otherwise leave a changed password with the old sessions still valid.
	detached := context.WithoutCancel(r.Context())
	txCtx, cancel := context.WithTimeout(detached, resetTxTimeout)
	defer cancel()

	var claimed PasswordResetClaim
	var authErr error
	err := h.repo.ResetPassword(txCtx, tokenHash, func(ctx context.Context, claim PasswordResetClaim) error {
		claimed = claim
		if reasons := ValidateNewPassword(req.NewPassword, claim.Email, claim.Username); len(reasons) > 0 {
			return &weakPasswordError{reasons: reasons}
		}
		authErr = h.provisioner.UpdateUserPassword(ctx, claim.UserID, req.NewPassword)
		return authErr
	})
	if err != nil {
		var weak *weakPasswordError
		switch {
		case errors.As(err, &weak):
			httpx.WriteJSON(w, http.StatusBadRequest, weakPasswordErrorBody{
				Error:   "weak_password",
				Message: "password does not meet policy requirements",
				Reasons: weak.reasons,
			})
		case errors.Is(err, ErrInvalidResetToken):
			writeInvalidResetToken(w)
		case errors.Is(authErr, ErrAuthProvisionerUnavailable):
			httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "authentication provider unavailable")
		case authErr != nil:
			httpx.WriteError(w, http.StatusBadGateway, "upstream_error", "failed to update password in authentication provider")
		default:
			h.logger.Error("password reset failed", "user_id", claimed.UserID, "reason", safeErrorReason(err))
			httpx.WriteRepoError(w, err)
		}
		return
	}

	h.revokeSessionsAfterReset(detached, claimed, req.NewPassword)
	w.WriteHeader(http.StatusNoContent)
}

// revokeSessionsAfterReset ends every earlier Supabase session, best effort. It runs before
// the response so that it cannot end the session the user is about to open. Access tokens
// issued before the reset are refused by RequirePasswordChanged either way.
func (h *Handler) revokeSessionsAfterReset(ctx context.Context, claim PasswordResetClaim, newPassword string) {
	ctx, cancel := context.WithTimeout(ctx, resetRevokeTimeout)
	defer cancel()

	session, err := h.provisioner.SignInWithPassword(ctx, claim.Email, newPassword)
	if err == nil {
		err = h.provisioner.LogoutOthers(ctx, session.AccessToken, claim.UserID)
	}
	if err != nil {
		h.logger.Warn("failed to revoke other sessions after password reset",
			"user_id", claim.UserID, "reason", safeErrorReason(err))
	}
}

func writeInvalidResetToken(w http.ResponseWriter) {
	httpx.WriteError(w, http.StatusBadRequest, "invalid_reset_token", "this reset link is invalid or has expired; request a new one")
}

// decodeAuthRequest decodes a strict JSON body and answers 400 or 413 itself on failure.
func decodeAuthRequest(w http.ResponseWriter, r *http.Request, dst any) bool {
	err := decodeStrictJSON(w, r, maxAuthBodyBytes, dst)
	if err == nil {
		return true
	}
	var maxErr *http.MaxBytesError
	if errors.As(err, &maxErr) {
		httpx.WriteError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "request body exceeds size limit")
		return false
	}
	httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
	return false
}

// newResetToken returns a random token for the link and the hash to store.
func newResetToken() (token, tokenHash string) {
	raw := make([]byte, resetTokenBytes)
	_, _ = rand.Read(raw) // never fails: crypto/rand aborts the program instead
	token = base64.RawURLEncoding.EncodeToString(raw)
	return token, sha256Hex(token)
}

// hashResetToken returns the stored hash of a well-formed token.
func hashResetToken(token string) (string, bool) {
	token = strings.TrimSpace(token)
	raw, err := base64.RawURLEncoding.Strict().DecodeString(token)
	if err != nil || len(raw) != resetTokenBytes {
		return "", false
	}
	// Hash the canonical form: the decoder ignores line breaks inside the text.
	return sha256Hex(base64.RawURLEncoding.EncodeToString(raw)), true
}

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func parseResetURL(raw string) *url.URL {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil
	}
	return u
}

// resetLink adds the token to the reset page address as a fragment. Browsers do not send
// fragments to servers, so the token stays out of access logs and Referer headers.
func resetLink(base *url.URL, token string) string {
	link := *base
	link.Fragment = "token=" + token
	return link.String()
}
