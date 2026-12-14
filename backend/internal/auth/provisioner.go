package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

const (
	authProvisionHTTPTimeout = 5 * time.Second
	maxAuthProvisionBody     = 64 * 1024
)

var (
	// ErrInvalidCredentials indicates unknown user or invalid password during authentication.
	ErrInvalidCredentials = errors.New("invalid credentials")
	// ErrDuplicateAccount indicates email or username is already registered.
	ErrDuplicateAccount = errors.New("account already exists")
	// ErrAuthProvisionerUnavailable indicates Supabase Auth configuration is missing.
	ErrAuthProvisionerUnavailable = errors.New("auth provisioner unavailable")
	// ErrAuthProvisionUpstream indicates an unexpected upstream error from Supabase Auth.
	ErrAuthProvisionUpstream = errors.New("auth provisioning failed")
	// ErrHookAccountInactive indicates custom_access_token_hook rejected an inactive user account.
	ErrHookAccountInactive = errors.New("account is not active")
)

// CreateAuthUserInput contains validated fields sent to Supabase Auth Admin API.
type CreateAuthUserInput struct {
	Email    string
	Password string
	FullName string
	Username string
}

// SignInTokenResult holds token fields returned by Supabase password grant authentication.
type SignInTokenResult struct {
	AccessToken  string
	RefreshToken string
	ExpiresIn    int
	TokenType    string
}

// AuthProvisioner manages Supabase Auth users, password verification, and session revocation.
type AuthProvisioner interface {
	CreateUser(ctx context.Context, input CreateAuthUserInput) (string, error)
	DeleteUser(ctx context.Context, userID string) error
	UpdateUserPassword(ctx context.Context, userID, newPassword string) error
	SignInWithPassword(ctx context.Context, email, password string) (SignInTokenResult, error)
	LogoutOthers(ctx context.Context, accessToken, userID string) error
}

// SupabaseAuthProvisioner invokes Supabase Auth Admin and token endpoints.
// Strictly scoped to identity operations; NEVER used for application data queries.
type SupabaseAuthProvisioner struct {
	supabaseURL    string
	serviceRoleKey string
	anonKey        string
	httpClient     *http.Client
}

// NewSupabaseAuthProvisioner constructs a SupabaseAuthProvisioner with a 5s HTTP timeout.
func NewSupabaseAuthProvisioner(supabaseURL, serviceRoleKey, anonKey string, httpClient *http.Client) *SupabaseAuthProvisioner {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: authProvisionHTTPTimeout}
	}
	return &SupabaseAuthProvisioner{
		supabaseURL:    strings.TrimRight(strings.TrimSpace(supabaseURL), "/"),
		serviceRoleKey: strings.TrimSpace(serviceRoleKey),
		anonKey:        strings.TrimSpace(anonKey),
		httpClient:     httpClient,
	}
}

type supabaseAdminCreateUserRequest struct {
	Email        string         `json:"email"`
	Password     string         `json:"password"`
	EmailConfirm bool           `json:"email_confirm"`
	UserMetadata map[string]any `json:"user_metadata"`
	AppMetadata  map[string]any `json:"app_metadata,omitempty"`
}

type supabaseAdminUpdatePasswordRequest struct {
	Password string `json:"password"`
}

type supabaseAdminUserResponse struct {
	ID   string `json:"id"`
	User *struct {
		ID string `json:"id"`
	} `json:"user,omitempty"`
	Code    string `json:"code,omitempty"`
	Error   string `json:"error,omitempty"`
	Message string `json:"msg,omitempty"`
	Msg     string `json:"message,omitempty"`
}

type supabasePasswordGrantRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type supabaseTokenResponse struct {
	AccessToken      string `json:"access_token"`
	RefreshToken     string `json:"refresh_token"`
	ExpiresIn        int    `json:"expires_in"`
	TokenType        string `json:"token_type"`
	Error            string `json:"error"`
	ErrorCode        string `json:"error_code"`
	ErrorDescription string `json:"error_description"`
	Msg              string `json:"msg"`
	Message          string `json:"message"`
}

type supabaseListUsersResponse struct {
	Users []struct {
		ID    string `json:"id"`
		Email string `json:"email"`
	} `json:"users"`
}

// CreateUser provisions a user in Supabase Auth via POST /auth/v1/admin/users.
// AppMetadata is omitted at creation; custom_access_token_hook populates role from DB.
func (p *SupabaseAuthProvisioner) CreateUser(ctx context.Context, input CreateAuthUserInput) (string, error) {
	if p == nil || p.supabaseURL == "" || p.serviceRoleKey == "" {
		return "", ErrAuthProvisionerUnavailable
	}

	reqCtx, cancel := withProvisionTimeout(ctx)
	defer cancel()

	userMeta := map[string]any{
		"full_name": input.FullName,
	}
	if strings.TrimSpace(input.Username) != "" {
		userMeta["username"] = input.Username
	}

	payload, err := json.Marshal(supabaseAdminCreateUserRequest{
		Email:        input.Email,
		Password:     input.Password,
		EmailConfirm: true,
		UserMetadata: userMeta,
	})
	if err != nil {
		return "", fmt.Errorf("%w: marshal create user payload", ErrAuthProvisionUpstream)
	}

	endpoint := p.supabaseURL + "/auth/v1/admin/users"
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return "", fmt.Errorf("%w: build create user request", ErrAuthProvisionUpstream)
	}
	p.setServiceHeaders(req, true)

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("%w: create user request failed", ErrAuthProvisionUpstream)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxAuthProvisionBody))
	if err != nil {
		return "", fmt.Errorf("%w: read create user response", ErrAuthProvisionUpstream)
	}

	var parsed supabaseAdminUserResponse
	_ = json.Unmarshal(body, &parsed)

	if resp.StatusCode == http.StatusConflict || resp.StatusCode == http.StatusUnprocessableEntity {
		detail := strings.ToLower(parsed.Code + " " + parsed.Error + " " + parsed.Message + " " + parsed.Msg + " " + string(body))
		if strings.Contains(detail, "already") || strings.Contains(detail, "exists") || strings.Contains(detail, "email_exists") {
			return "", ErrDuplicateAccount
		}
		return "", fmt.Errorf("%w: create user status %d", ErrAuthProvisionUpstream, resp.StatusCode)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("%w: create user status %d", ErrAuthProvisionUpstream, resp.StatusCode)
	}

	userID := parsed.ID
	if userID == "" && parsed.User != nil {
		userID = parsed.User.ID
	}
	if !db.IsValidUUID(userID) {
		return "", fmt.Errorf("%w: missing valid user id", ErrAuthProvisionUpstream)
	}
	return userID, nil
}

// DeleteUser removes a Supabase Auth user via DELETE /auth/v1/admin/users/{id}.
func (p *SupabaseAuthProvisioner) DeleteUser(ctx context.Context, userID string) error {
	if p == nil || p.supabaseURL == "" || p.serviceRoleKey == "" {
		return ErrAuthProvisionerUnavailable
	}
	if !db.IsValidUUID(userID) {
		return errors.New("invalid user id")
	}

	reqCtx, cancel := withProvisionTimeout(ctx)
	defer cancel()

	endpoint := p.supabaseURL + "/auth/v1/admin/users/" + userID
	req, err := http.NewRequestWithContext(reqCtx, http.MethodDelete, endpoint, nil)
	if err != nil {
		return fmt.Errorf("%w: build delete user request", ErrAuthProvisionUpstream)
	}
	p.setServiceHeaders(req, false)

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("%w: delete user request failed", ErrAuthProvisionUpstream)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxAuthProvisionBody))

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("%w: delete user status %d", ErrAuthProvisionUpstream, resp.StatusCode)
	}
	return nil
}

// UpdateUserPassword updates a user's password via PUT /auth/v1/admin/users/{id}.
func (p *SupabaseAuthProvisioner) UpdateUserPassword(ctx context.Context, userID, newPassword string) error {
	if p == nil || p.supabaseURL == "" || p.serviceRoleKey == "" {
		return ErrAuthProvisionerUnavailable
	}
	if !db.IsValidUUID(userID) {
		return errors.New("invalid user id")
	}
	if newPassword == "" {
		return errors.New("new password is required")
	}

	reqCtx, cancel := withProvisionTimeout(ctx)
	defer cancel()

	payload, err := json.Marshal(supabaseAdminUpdatePasswordRequest{Password: newPassword})
	if err != nil {
		return fmt.Errorf("%w: marshal update password payload", ErrAuthProvisionUpstream)
	}

	endpoint := p.supabaseURL + "/auth/v1/admin/users/" + userID
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPut, endpoint, bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("%w: build update password request", ErrAuthProvisionUpstream)
	}
	p.setServiceHeaders(req, true)

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("%w: update password request failed", ErrAuthProvisionUpstream)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxAuthProvisionBody))

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("%w: update password status %d", ErrAuthProvisionUpstream, resp.StatusCode)
	}
	return nil
}

// SignInWithPassword authenticates email + password via POST /auth/v1/token?grant_type=password.
func (p *SupabaseAuthProvisioner) SignInWithPassword(ctx context.Context, email, password string) (SignInTokenResult, error) {
	if p == nil || p.supabaseURL == "" || p.anonKey == "" {
		return SignInTokenResult{}, ErrAuthProvisionerUnavailable
	}
	if strings.TrimSpace(email) == "" || password == "" {
		return SignInTokenResult{}, ErrInvalidCredentials
	}

	reqCtx, cancel := withProvisionTimeout(ctx)
	defer cancel()

	payload, err := json.Marshal(supabasePasswordGrantRequest{
		Email:    strings.TrimSpace(email),
		Password: password,
	})
	if err != nil {
		return SignInTokenResult{}, fmt.Errorf("%w: marshal token payload", ErrAuthProvisionUpstream)
	}

	endpoint := p.supabaseURL + "/auth/v1/token?grant_type=password"
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return SignInTokenResult{}, fmt.Errorf("%w: build token request", ErrAuthProvisionUpstream)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("apikey", p.anonKey)

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return SignInTokenResult{}, fmt.Errorf("%w: token request failed", ErrAuthProvisionUpstream)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxAuthProvisionBody))
	if err != nil {
		return SignInTokenResult{}, fmt.Errorf("%w: read token response", ErrAuthProvisionUpstream)
	}

	var parsed supabaseTokenResponse
	_ = json.Unmarshal(body, &parsed)

	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		if strings.TrimSpace(parsed.AccessToken) == "" {
			return SignInTokenResult{}, fmt.Errorf("%w: missing access_token", ErrAuthProvisionUpstream)
		}
		tokenType := strings.TrimSpace(parsed.TokenType)
		if tokenType == "" {
			tokenType = "bearer"
		}
		return SignInTokenResult{
			AccessToken:  parsed.AccessToken,
			RefreshToken: parsed.RefreshToken,
			ExpiresIn:    parsed.ExpiresIn,
			TokenType:    tokenType,
		}, nil
	}

	detail := strings.ToLower(
		parsed.Error + " " +
			parsed.ErrorCode + " " +
			parsed.ErrorDescription + " " +
			parsed.Msg + " " +
			parsed.Message + " " +
			string(body),
	)

	switch resp.StatusCode {
	case http.StatusBadRequest, http.StatusUnauthorized:
		if strings.Contains(detail, "invalid_grant") ||
			strings.Contains(detail, "invalid_credentials") ||
			strings.Contains(detail, "invalid login credentials") ||
			resp.StatusCode == http.StatusUnauthorized {
			return SignInTokenResult{}, ErrInvalidCredentials
		}
		return SignInTokenResult{}, fmt.Errorf("%w: token status %d", ErrAuthProvisionUpstream, resp.StatusCode)

	case http.StatusForbidden:
		if strings.Contains(detail, "account is not active") {
			return SignInTokenResult{}, ErrHookAccountInactive
		}
		return SignInTokenResult{}, fmt.Errorf("%w: token status %d", ErrAuthProvisionUpstream, resp.StatusCode)

	default:
		return SignInTokenResult{}, fmt.Errorf("%w: token status %d", ErrAuthProvisionUpstream, resp.StatusCode)
	}
}

// LogoutOthers revokes all other active sessions for the user.
// Calls POST /auth/v1/logout?scope=others with the caller's token first, and falls
// back to POST /auth/v1/admin/users/{id}/logout on 404/405/501.
func (p *SupabaseAuthProvisioner) LogoutOthers(ctx context.Context, accessToken, userID string) error {
	if p == nil || p.supabaseURL == "" {
		return ErrAuthProvisionerUnavailable
	}

	reqCtx, cancel := withProvisionTimeout(ctx)
	defer cancel()

	cleanToken := strings.TrimSpace(accessToken)
	if cleanToken != "" && p.anonKey != "" {
		endpoint := p.supabaseURL + "/auth/v1/logout?scope=others"
		req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, endpoint, nil)
		if err != nil {
			return fmt.Errorf("%w: build logout request", ErrAuthProvisionUpstream)
		}
		req.Header.Set("Authorization", "Bearer "+cleanToken)
		req.Header.Set("apikey", p.anonKey)
		req.Header.Set("Accept", "application/json")

		resp, err := p.httpClient.Do(req)
		if err != nil {
			return fmt.Errorf("%w: logout request failed", ErrAuthProvisionUpstream)
		}
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxAuthProvisionBody))
		_ = resp.Body.Close()

		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			return nil
		}
		if resp.StatusCode != http.StatusNotFound &&
			resp.StatusCode != http.StatusMethodNotAllowed &&
			resp.StatusCode != http.StatusNotImplemented {
			return fmt.Errorf("%w: logout status %d", ErrAuthProvisionUpstream, resp.StatusCode)
		}
	}

	if p.serviceRoleKey == "" {
		return ErrAuthProvisionerUnavailable
	}
	if !db.IsValidUUID(userID) {
		return errors.New("invalid user id")
	}

	adminEndpoint := p.supabaseURL + "/auth/v1/admin/users/" + userID + "/logout"
	adminReq, err := http.NewRequestWithContext(reqCtx, http.MethodPost, adminEndpoint, nil)
	if err != nil {
		return fmt.Errorf("%w: build admin logout request", ErrAuthProvisionUpstream)
	}
	p.setServiceHeaders(adminReq, false)

	adminResp, err := p.httpClient.Do(adminReq)
	if err != nil {
		return fmt.Errorf("%w: admin logout request failed", ErrAuthProvisionUpstream)
	}
	defer adminResp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(adminResp.Body, maxAuthProvisionBody))

	if adminResp.StatusCode < 200 || adminResp.StatusCode >= 300 {
		return fmt.Errorf("%w: admin logout status %d", ErrAuthProvisionUpstream, adminResp.StatusCode)
	}
	return nil
}

// FindUserByEmail looks up a Supabase Auth user ID by email via GET /auth/v1/admin/users.
func (p *SupabaseAuthProvisioner) FindUserByEmail(ctx context.Context, email string) (string, bool, error) {
	if p == nil || p.supabaseURL == "" || p.serviceRoleKey == "" {
		return "", false, ErrAuthProvisionerUnavailable
	}
	cleanEmail := strings.ToLower(strings.TrimSpace(email))
	if cleanEmail == "" {
		return "", false, nil
	}

	reqCtx, cancel := withProvisionTimeout(ctx)
	defer cancel()

	endpoint := p.supabaseURL + "/auth/v1/admin/users?filter=" + url.QueryEscape(cleanEmail) + "&per_page=50"
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, endpoint, nil)
	if err != nil {
		return "", false, fmt.Errorf("%w: build find user request", ErrAuthProvisionUpstream)
	}
	p.setServiceHeaders(req, false)

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return "", false, fmt.Errorf("%w: find user request failed", ErrAuthProvisionUpstream)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxAuthProvisionBody))
	if err != nil {
		return "", false, fmt.Errorf("%w: read find user response", ErrAuthProvisionUpstream)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", false, fmt.Errorf("%w: find user status %d", ErrAuthProvisionUpstream, resp.StatusCode)
	}

	var parsed supabaseListUsersResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return "", false, fmt.Errorf("%w: decode find user response", ErrAuthProvisionUpstream)
	}

	for _, u := range parsed.Users {
		if strings.EqualFold(strings.TrimSpace(u.Email), cleanEmail) && db.IsValidUUID(u.ID) {
			return u.ID, true, nil
		}
	}
	return "", false, nil
}

func (p *SupabaseAuthProvisioner) setServiceHeaders(req *http.Request, hasJSONBody bool) {
	if hasJSONBody {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	// Modern Supabase `sb_secret_...` keys are opaque non-JWT keys and must be sent
	// via `apikey` only; legacy JWT `service_role` keys also use `Authorization: Bearer`.
	if !strings.HasPrefix(p.serviceRoleKey, "sb_") {
		req.Header.Set("Authorization", "Bearer "+p.serviceRoleKey)
	}
	req.Header.Set("apikey", p.serviceRoleKey)
}

func withProvisionTimeout(ctx context.Context) (context.Context, context.CancelFunc) {
	if _, hasDeadline := ctx.Deadline(); hasDeadline {
		return ctx, func() {}
	}
	return context.WithTimeout(ctx, authProvisionHTTPTimeout)
}
