package auth

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

const (
	maxAuthBodyBytes    int64 = 32 * 1024
	rollbackDeleteLimit       = 3 * time.Second
)

// HandlerOptions configures the pre-authentication auth Handler.
type HandlerOptions struct {
	Repo                 AuthRepository
	Turnstile            HumanVerifier
	Provisioner          AuthProvisioner
	AdminProvisionSecret string
}

// Handler serves public pre-authentication endpoints (/auth/resolve-login and /auth/signup).
type Handler struct {
	repo                 AuthRepository
	turnstile            HumanVerifier
	provisioner          AuthProvisioner
	adminProvisionSecret string
}

// NewHandler constructs a public auth HTTP handler.
func NewHandler(opts HandlerOptions) *Handler {
	return &Handler{
		repo:                 opts.Repo,
		turnstile:            opts.Turnstile,
		provisioner:          opts.Provisioner,
		adminProvisionSecret: strings.TrimSpace(opts.AdminProvisionSecret),
	}
}

// ResolveLogin handles POST /api/v1/auth/resolve-login.
func (h *Handler) ResolveLogin(w http.ResponseWriter, r *http.Request) {
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth repository unavailable")
		return
	}

	var req ResolveLoginRequest
	if err := decodeStrictJSON(w, r, maxAuthBodyBytes, &req); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.WriteError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "request body exceeds size limit")
			return
		}
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	rawIdent := req.Identifier
	if strings.TrimSpace(rawIdent) == "" {
		rawIdent = req.Username
	}
	identifier, err := validateLoginIdentifier(rawIdent)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	var tenantSlugPtr *string
	if strings.TrimSpace(req.TenantSlug) != "" {
		slug, err := validateTenantSlug(req.TenantSlug)
		if err != nil {
			httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
			return
		}
		tenantSlugPtr = &slug
	}

	email, err := h.repo.ResolveLoginEmail(r.Context(), identifier, tenantSlugPtr)
	if err != nil {
		if errors.Is(err, ErrInvalidCredentials) {
			httpx.WriteError(w, http.StatusUnauthorized, "invalid_credentials", "invalid credentials")
			return
		}
		httpx.WriteRepoError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusOK, ResolveLoginResponse{Email: email})
}

// Signup handles POST /api/v1/auth/signup.
func (h *Handler) Signup(w http.ResponseWriter, r *http.Request) {
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth repository unavailable")
		return
	}

	var req SignupRequest
	if err := decodeStrictJSON(w, r, maxAuthBodyBytes, &req); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.WriteError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "request body exceeds size limit")
			return
		}
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	token := req.TurnstileToken
	if strings.TrimSpace(token) == "" {
		token = req.CFTurnstileResponse
	}
	if h.turnstile == nil {
		httpx.WriteError(w, http.StatusForbidden, "forbidden", "human verification failed")
		return
	}
	if err := h.turnstile.Verify(r.Context(), token, extractClientIP(r)); err != nil {
		httpx.WriteError(w, http.StatusForbidden, "forbidden", "human verification failed")
		return
	}

	fullName, err := validateFullName(req.FullName)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	username, err := validateUsername(req.Username)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	email, err := validateEmail(req.Email)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	tenantSlug, err := validateTenantSlug(req.TenantSlug)
	if err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	if len(req.Password) < 8 || len(req.Password) > 128 || strings.ContainsRune(req.Password, '\x00') {
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "password must be between 8 and 128 characters")
		return
	}

	accountType := strings.ToLower(strings.TrimSpace(req.AccountType))
	role := "owner"
	isApexAdmin := false
	switch accountType {
	case "user":
	case "admin":
		// Fail closed: admin provisioning NEVER falls back to creating a normal user.
		if h.adminProvisionSecret == "" ||
			len(req.AdminCode) == 0 ||
			subtle.ConstantTimeCompare([]byte(req.AdminCode), []byte(h.adminProvisionSecret)) != 1 {
			httpx.WriteError(w, http.StatusForbidden, "forbidden", "Invalid admin authorization code")
			return
		}
		role = "admin"
		isApexAdmin = true
	default:
		httpx.WriteError(w, http.StatusBadRequest, "bad_request", "account_type must be 'user' or 'admin'")
		return
	}

	if h.provisioner == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth provisioner unavailable")
		return
	}

	tenantID, err := h.repo.LookupActiveTenantForSignup(r.Context(), tenantSlug)
	if err != nil {
		switch {
		case errors.Is(err, ErrTenantNotFound):
			httpx.WriteError(w, http.StatusNotFound, "not_found", "institution tenant not found")
		case errors.Is(err, ErrTenantInactive):
			httpx.WriteError(w, http.StatusForbidden, "forbidden", "institution tenant is not active")
		default:
			httpx.WriteRepoError(w, err)
		}
		return
	}

	if err := h.repo.CheckAccountAvailable(r.Context(), tenantID, email, username); err != nil {
		if errors.Is(err, ErrDuplicateAccount) {
			httpx.WriteError(w, http.StatusConflict, "conflict", "an account with this email or username already exists")
			return
		}
		httpx.WriteRepoError(w, err)
		return
	}

	userID, err := h.provisioner.CreateUser(r.Context(), CreateAuthUserInput{
		Email:       email,
		Password:    req.Password,
		FullName:    fullName,
		Username:    username,
		TenantID:    tenantID,
		Role:        role,
		IsApexAdmin: isApexAdmin,
	})
	if err != nil {
		switch {
		case errors.Is(err, ErrDuplicateAccount):
			httpx.WriteError(w, http.StatusConflict, "conflict", "an account with this email already exists")
		case errors.Is(err, ErrAuthProvisionerUnavailable):
			httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "auth provisioning service is not configured")
		default:
			httpx.WriteError(w, http.StatusBadGateway, "upstream_error", "failed to provision authentication account")
		}
		return
	}

	profile, err := h.repo.CreateProfile(r.Context(), CreateProfileInput{
		UserID:      userID,
		TenantID:    tenantID,
		FullName:    fullName,
		Username:    username,
		Email:       email,
		Role:        role,
		IsApexAdmin: isApexAdmin,
	})
	if err != nil {
		rollbackCtx, cancel := context.WithTimeout(context.Background(), rollbackDeleteLimit)
		_ = h.provisioner.DeleteUser(rollbackCtx, userID)
		cancel()
		httpx.WriteRepoError(w, err)
		return
	}

	httpx.WriteJSON(w, http.StatusCreated, profile)
}

func validateLoginIdentifier(raw string) (string, error) {
	cleaned := strings.ToLower(strings.TrimSpace(raw))
	if cleaned == "" || len(cleaned) > 254 {
		return "", errors.New("identifier must be between 1 and 254 characters")
	}
	if hasControlOrWhitespace(cleaned) {
		return "", errors.New("identifier contains invalid characters")
	}
	if strings.Contains(cleaned, "@") {
		return validateEmail(cleaned)
	}
	return validateUsername(cleaned)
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
	if err := dec.Decode(dst); err != nil {
		return errors.New("invalid JSON payload")
	}
	var trailing any
	if err := dec.Decode(&trailing); err == nil {
		return errors.New("unexpected trailing JSON data")
	}
	return nil
}

func extractClientIP(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		first := strings.TrimSpace(strings.Split(xff, ",")[0])
		if ip := net.ParseIP(first); ip != nil {
			return ip.String()
		}
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil {
		if ip := net.ParseIP(host); ip != nil {
			return ip.String()
		}
	}
	if ip := net.ParseIP(strings.TrimSpace(r.RemoteAddr)); ip != nil {
		return ip.String()
	}
	return ""
}
