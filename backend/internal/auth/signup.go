package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/mail"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

const (
	authProvisionHTTPTimeout = 5 * time.Second
	maxAuthProvisionBody     = 64 * 1024
)

var (
	// ErrInvalidCredentials indicates login identifier resolution found no matching active user.
	ErrInvalidCredentials = errors.New("invalid credentials")
	// ErrTenantNotFound indicates the requested tenant slug does not exist.
	ErrTenantNotFound = errors.New("tenant not found")
	// ErrTenantInactive indicates the requested tenant is not active.
	ErrTenantInactive = errors.New("tenant is not active")
	// ErrDuplicateAccount indicates email or username is already registered.
	ErrDuplicateAccount = errors.New("account already exists")
	// ErrAuthProvisionerUnavailable indicates Supabase Auth Admin API configuration is missing.
	ErrAuthProvisionerUnavailable = errors.New("auth provisioner unavailable")
	// ErrAuthProvisionUpstream indicates an unexpected upstream error from Supabase Auth Admin API.
	ErrAuthProvisionUpstream = errors.New("auth provisioning failed")
)

var (
	usernamePattern   = regexp.MustCompile(`^[a-z0-9_.-]{3,32}$`)
	tenantSlugPattern = regexp.MustCompile(`^[a-z0-9-]{2,40}$`)
)

// ResolveLoginRequest is the request body for POST /api/v1/auth/resolve-login.
type ResolveLoginRequest struct {
	Identifier string `json:"identifier"`
	Username   string `json:"username,omitempty"`
	TenantSlug string `json:"tenant_slug,omitempty"`
}

// ResolveLoginResponse is the response body for POST /api/v1/auth/resolve-login.
type ResolveLoginResponse struct {
	Email string `json:"email"`
}

// SignupRequest is the request body for POST /api/v1/auth/signup.
type SignupRequest struct {
	FullName            string `json:"full_name"`
	Username            string `json:"username"`
	Email               string `json:"email"`
	TenantSlug          string `json:"tenant_slug"`
	Password            string `json:"password"`
	AccountType         string `json:"account_type"`
	AdminCode           string `json:"admin_code,omitempty"`
	TurnstileToken      string `json:"turnstile_token,omitempty"`
	CFTurnstileResponse string `json:"cf_turnstile_response,omitempty"`
}

// SignupResponse is returned with 201 Created upon successful account provisioning.
type SignupResponse struct {
	UserID      string `json:"user_id"`
	TenantID    string `json:"tenant_id"`
	FullName    string `json:"full_name"`
	Username    string `json:"username"`
	Email       string `json:"email"`
	Role        string `json:"role"`
	IsApexAdmin bool   `json:"is_apex_admin"`
	Active      bool   `json:"active"`
}

// CreateAuthUserInput contains validated fields sent to Supabase Auth Admin API.
type CreateAuthUserInput struct {
	Email       string
	Password    string
	FullName    string
	Username    string
	TenantID    string
	Role        string
	IsApexAdmin bool
}

// CreateProfileInput contains validated fields persisted in public.profiles.
type CreateProfileInput struct {
	UserID      string
	TenantID    string
	FullName    string
	Username    string
	Email       string
	Role        string
	IsApexAdmin bool
}

// AuthProvisioner provisions and rolls back Supabase Auth users via the Admin API.
type AuthProvisioner interface {
	CreateUser(ctx context.Context, input CreateAuthUserInput) (string, error)
	DeleteUser(ctx context.Context, userID string) error
}

// AuthRepository handles parameterized PostgreSQL queries for pre-auth login resolution and signup.
type AuthRepository interface {
	ResolveLoginEmail(ctx context.Context, identifier string, tenantSlug *string) (string, error)
	LookupActiveTenantForSignup(ctx context.Context, tenantSlug string) (string, error)
	CheckAccountAvailable(ctx context.Context, tenantID, email, username string) error
	CreateProfile(ctx context.Context, input CreateProfileInput) (SignupResponse, error)
}

// SupabaseAuthProvisioner invokes ${SUPABASE_URL}/auth/v1/admin/users using SUPABASE_SERVICE_ROLE_KEY.
// Strictly scoped to user provisioning; NEVER used for tenant data queries.
type SupabaseAuthProvisioner struct {
	supabaseURL    string
	serviceRoleKey string
	httpClient     *http.Client
}

// NewSupabaseAuthProvisioner constructs a SupabaseAuthProvisioner with a 5s HTTP timeout.
func NewSupabaseAuthProvisioner(supabaseURL, serviceRoleKey string, httpClient *http.Client) *SupabaseAuthProvisioner {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: authProvisionHTTPTimeout}
	}
	return &SupabaseAuthProvisioner{
		supabaseURL:    strings.TrimRight(strings.TrimSpace(supabaseURL), "/"),
		serviceRoleKey: strings.TrimSpace(serviceRoleKey),
		httpClient:     httpClient,
	}
}

type supabaseAdminCreateUserRequest struct {
	Email        string         `json:"email"`
	Password     string         `json:"password"`
	EmailConfirm bool           `json:"email_confirm"`
	UserMetadata map[string]any `json:"user_metadata"`
	AppMetadata  map[string]any `json:"app_metadata"`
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

// CreateUser provisions a user in Supabase Auth via POST /auth/v1/admin/users.
func (p *SupabaseAuthProvisioner) CreateUser(ctx context.Context, input CreateAuthUserInput) (string, error) {
	if p == nil || p.supabaseURL == "" || p.serviceRoleKey == "" {
		return "", ErrAuthProvisionerUnavailable
	}

	reqCtx := ctx
	if _, hasDeadline := ctx.Deadline(); !hasDeadline {
		var cancel context.CancelFunc
		reqCtx, cancel = context.WithTimeout(ctx, authProvisionHTTPTimeout)
		defer cancel()
	}

	payload, err := json.Marshal(supabaseAdminCreateUserRequest{
		Email:        input.Email,
		Password:     input.Password,
		EmailConfirm: true,
		UserMetadata: map[string]any{
			"full_name": input.FullName,
			"username":  input.Username,
		},
		AppMetadata: map[string]any{
			"tenant_id":     input.TenantID,
			"role":          input.Role,
			"is_apex_admin": input.IsApexAdmin,
		},
	})
	if err != nil {
		return "", fmt.Errorf("marshal auth create user payload: %w", err)
	}

	endpoint := p.supabaseURL + "/auth/v1/admin/users"
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return "", fmt.Errorf("create auth request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "Bearer "+p.serviceRoleKey)
	req.Header.Set("apikey", p.serviceRoleKey)

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrAuthProvisionUpstream, err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxAuthProvisionBody))
	if err != nil {
		return "", fmt.Errorf("%w: read response: %v", ErrAuthProvisionUpstream, err)
	}

	var parsed supabaseAdminUserResponse
	_ = json.Unmarshal(body, &parsed)

	if resp.StatusCode == http.StatusConflict || resp.StatusCode == http.StatusUnprocessableEntity {
		detail := strings.ToLower(parsed.Code + " " + parsed.Error + " " + parsed.Message + " " + parsed.Msg + " " + string(body))
		if strings.Contains(detail, "already") || strings.Contains(detail, "exists") || strings.Contains(detail, "email_exists") {
			return "", ErrDuplicateAccount
		}
		return "", fmt.Errorf("%w: status %d", ErrAuthProvisionUpstream, resp.StatusCode)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("%w: status %d", ErrAuthProvisionUpstream, resp.StatusCode)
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

// DeleteUser removes a newly created Supabase Auth user when profile persistence fails.
func (p *SupabaseAuthProvisioner) DeleteUser(ctx context.Context, userID string) error {
	if p == nil || p.supabaseURL == "" || p.serviceRoleKey == "" {
		return ErrAuthProvisionerUnavailable
	}
	if !db.IsValidUUID(userID) {
		return errors.New("invalid user id")
	}

	reqCtx := ctx
	if _, hasDeadline := ctx.Deadline(); !hasDeadline {
		var cancel context.CancelFunc
		reqCtx, cancel = context.WithTimeout(ctx, authProvisionHTTPTimeout)
		defer cancel()
	}

	endpoint := p.supabaseURL + "/auth/v1/admin/users/" + userID
	req, err := http.NewRequestWithContext(reqCtx, http.MethodDelete, endpoint, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+p.serviceRoleKey)
	req.Header.Set("apikey", p.serviceRoleKey)

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("unexpected delete user status %d", resp.StatusCode)
	}
	return nil
}

// PGRepository implements AuthRepository using parameterized pgx queries via ssdf_app.
type PGRepository struct {
	runner *db.PoolRunner
}

// NewPGRepository creates a PostgreSQL-backed AuthRepository.
func NewPGRepository(runner *db.PoolRunner) *PGRepository {
	return &PGRepository{runner: runner}
}

// ResolveLoginEmail resolves an email or username (+ optional tenant_slug) via app.resolve_login_email($1, $2).
func (r *PGRepository) ResolveLoginEmail(ctx context.Context, identifier string, tenantSlug *string) (string, error) {
	if r == nil || r.runner == nil {
		return "", db.ErrPoolUnavailable
	}

	var resolved *string
	err := r.runner.WithTx(ctx, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT app.resolve_login_email($1, $2)`, identifier, tenantSlug).Scan(&resolved)
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrInvalidCredentials
		}
		return "", err
	}
	if resolved == nil || strings.TrimSpace(*resolved) == "" {
		return "", ErrInvalidCredentials
	}
	return strings.TrimSpace(*resolved), nil
}

// LookupActiveTenantForSignup resolves an active tenant UUID for the given tenant_slug.
func (r *PGRepository) LookupActiveTenantForSignup(ctx context.Context, tenantSlug string) (string, error) {
	if r == nil || r.runner == nil {
		return "", db.ErrPoolUnavailable
	}

	var tenantID string
	var status string
	err := r.runner.WithTx(ctx, func(tx pgx.Tx) error {
		return tx.QueryRow(
			ctx,
			`SELECT id::text, status FROM app.lookup_tenant_for_signup($1)`,
			tenantSlug,
		).Scan(&tenantID, &status)
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrTenantNotFound
		}
		return "", err
	}
	if status != "active" {
		return "", ErrTenantInactive
	}
	return tenantID, nil
}

// CheckAccountAvailable verifies that neither email nor username is already taken in the tenant.
func (r *PGRepository) CheckAccountAvailable(ctx context.Context, tenantID, email, username string) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}
	if !db.IsValidUUID(tenantID) {
		return db.ErrInvalidContextID
	}

	var exists bool
	err := r.runner.WithTx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT set_config('app.tenant_id', $1, true)`, tenantID); err != nil {
			return err
		}
		return tx.QueryRow(
			ctx,
			`SELECT EXISTS (
				SELECT 1
				FROM public.profiles
				WHERE tenant_id = $1::uuid
				  AND (lower(email) = lower($2) OR lower(username) = lower($3))
			)`,
			tenantID,
			email,
			username,
		).Scan(&exists)
	})
	if err != nil {
		return err
	}
	if exists {
		return ErrDuplicateAccount
	}
	return nil
}

// CreateProfile inserts the new user profile inside an RLS-scoped tenant/user transaction.
func (r *PGRepository) CreateProfile(ctx context.Context, input CreateProfileInput) (SignupResponse, error) {
	if r == nil || r.runner == nil {
		return SignupResponse{}, db.ErrPoolUnavailable
	}

	var out SignupResponse
	err := r.runner.WithTenantTx(ctx, input.TenantID, input.UserID, func(tx pgx.Tx) error {
		const query = `
			INSERT INTO public.profiles (
				id,
				tenant_id,
				full_name,
				username,
				email,
				role,
				is_apex_admin,
				active
			)
			VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::public.app_role, $7, true)
			RETURNING id::text, tenant_id::text, full_name, username, email, role::text, is_apex_admin, active
		`
		return tx.QueryRow(
			ctx,
			query,
			input.UserID,
			input.TenantID,
			input.FullName,
			input.Username,
			input.Email,
			input.Role,
			input.IsApexAdmin,
		).Scan(
			&out.UserID,
			&out.TenantID,
			&out.FullName,
			&out.Username,
			&out.Email,
			&out.Role,
			&out.IsApexAdmin,
			&out.Active,
		)
	})
	if err != nil {
		return SignupResponse{}, err
	}
	return out, nil
}

func validateEmail(raw string) (string, error) {
	cleaned := strings.ToLower(strings.TrimSpace(raw))
	if cleaned == "" || len(cleaned) > 254 {
		return "", errors.New("email must be between 1 and 254 characters")
	}
	if hasControlOrWhitespace(cleaned) {
		return "", errors.New("email contains invalid characters")
	}
	addr, err := mail.ParseAddress(cleaned)
	if err != nil || !strings.EqualFold(addr.Address, cleaned) {
		return "", errors.New("invalid email address")
	}
	atIdx := strings.IndexByte(cleaned, '@')
	if atIdx <= 0 || !strings.Contains(cleaned[atIdx+1:], ".") {
		return "", errors.New("invalid email domain")
	}
	return cleaned, nil
}

func validateUsername(raw string) (string, error) {
	cleaned := strings.ToLower(strings.TrimSpace(raw))
	if !usernamePattern.MatchString(cleaned) {
		return "", errors.New("username must be 3-32 characters matching ^[a-z0-9_.-]{3,32}$")
	}
	return cleaned, nil
}

func validateTenantSlug(raw string) (string, error) {
	cleaned := strings.ToLower(strings.TrimSpace(raw))
	if !tenantSlugPattern.MatchString(cleaned) {
		return "", errors.New("tenant_slug must be 2-40 characters matching ^[a-z0-9-]{2,40}$")
	}
	return cleaned, nil
}

func validateFullName(raw string) (string, error) {
	cleaned := strings.TrimSpace(raw)
	if len(cleaned) < 2 || len(cleaned) > 120 {
		return "", errors.New("full_name must be between 2 and 120 characters")
	}
	for i := 0; i < len(cleaned); i++ {
		b := cleaned[i]
		if b < 0x20 || b == 0x7f {
			return "", errors.New("full_name contains invalid control characters")
		}
	}
	return cleaned, nil
}

func hasControlOrWhitespace(s string) bool {
	for i := 0; i < len(s); i++ {
		b := s[i]
		if b <= 0x20 || b == 0x7f {
			return true
		}
	}
	return false
}
