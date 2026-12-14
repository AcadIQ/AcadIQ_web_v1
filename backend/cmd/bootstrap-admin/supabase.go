package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

const (
	defaultSupabaseHTTPTimeout = 10 * time.Second
	maxAdminResponseBody       = 1 << 20
	listUsersPerPage           = 100
	maxListUsersPages          = 100
)

var (
	// ErrUserAlreadyExists indicates the Supabase Auth user email is already registered.
	ErrUserAlreadyExists = errors.New("auth user already exists")
	// ErrUserNotFound indicates no Supabase Auth user matched the requested email.
	ErrUserNotFound = errors.New("auth user not found")
	// ErrAuthUpstream indicates an unexpected Supabase Auth Admin API failure.
	ErrAuthUpstream = errors.New("supabase auth admin error")
)

// AuthAdminClient abstracts the Supabase Auth Admin API operations needed for bootstrap.
type AuthAdminClient interface {
	CreateUser(ctx context.Context, email, password, fullName, username string) (string, error)
	FindUserByEmail(ctx context.Context, email string) (string, error)
	UpdateUserPassword(ctx context.Context, userID, password string) error
}

// SupabaseAdminClient implements AuthAdminClient against {SUPABASE_URL}/auth/v1/admin/users.
type SupabaseAdminClient struct {
	supabaseURL    string
	serviceRoleKey string
	httpClient     *http.Client
}

// NewSupabaseAdminClient constructs a SupabaseAdminClient with bounded HTTP timeouts.
func NewSupabaseAdminClient(supabaseURL, serviceRoleKey string, httpClient *http.Client) *SupabaseAdminClient {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: defaultSupabaseHTTPTimeout}
	}
	return &SupabaseAdminClient{
		supabaseURL:    strings.TrimRight(strings.TrimSpace(supabaseURL), "/"),
		serviceRoleKey: strings.TrimSpace(serviceRoleKey),
		httpClient:     httpClient,
	}
}

type supabaseCreateUserRequest struct {
	Email        string         `json:"email"`
	Password     string         `json:"password"`
	EmailConfirm bool           `json:"email_confirm"`
	UserMetadata map[string]any `json:"user_metadata,omitempty"`
}

type supabaseUpdatePasswordRequest struct {
	Password string `json:"password"`
}

type supabaseAdminUserResponse struct {
	ID   string `json:"id"`
	User *struct {
		ID string `json:"id"`
	} `json:"user,omitempty"`
	Code      string `json:"code,omitempty"`
	ErrorCode string `json:"error_code,omitempty"`
	Error     string `json:"error,omitempty"`
	Msg       string `json:"msg,omitempty"`
	Message   string `json:"message,omitempty"`
}

type supabaseListUsersResponse struct {
	Users []struct {
		ID    string `json:"id"`
		Email string `json:"email"`
	} `json:"users"`
	NextPage *int `json:"nextPage,omitempty"`
}

// CreateUser provisions a confirmed Supabase Auth user via POST /auth/v1/admin/users.
func (c *SupabaseAdminClient) CreateUser(ctx context.Context, email, password, fullName, username string) (string, error) {
	if c == nil || c.supabaseURL == "" || c.serviceRoleKey == "" {
		return "", fmt.Errorf("%w: client not configured", ErrAuthUpstream)
	}

	metadata := map[string]any{
		"full_name": fullName,
	}
	if username != "" {
		metadata["username"] = username
	}

	payload, err := json.Marshal(supabaseCreateUserRequest{
		Email:        email,
		Password:     password,
		EmailConfirm: true,
		UserMetadata: metadata,
	})
	if err != nil {
		return "", fmt.Errorf("%w: marshal create user payload", ErrAuthUpstream)
	}

	endpoint := c.supabaseURL + "/auth/v1/admin/users"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return "", fmt.Errorf("%w: build create user request", ErrAuthUpstream)
	}
	c.setAdminHeaders(req, true)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("%w: create user request failed", ErrAuthUpstream)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxAdminResponseBody))
	if err != nil {
		return "", fmt.Errorf("%w: read create user response", ErrAuthUpstream)
	}

	var parsed supabaseAdminUserResponse
	_ = json.Unmarshal(body, &parsed)

	if resp.StatusCode == http.StatusConflict ||
		resp.StatusCode == http.StatusUnprocessableEntity ||
		resp.StatusCode == http.StatusBadRequest {
		if indicatesDuplicateUser(parsed, body) {
			return "", ErrUserAlreadyExists
		}
		return "", fmt.Errorf("%w: create user returned status %d", ErrAuthUpstream, resp.StatusCode)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("%w: create user returned status %d", ErrAuthUpstream, resp.StatusCode)
	}

	userID := parsed.ID
	if userID == "" && parsed.User != nil {
		userID = parsed.User.ID
	}
	if !db.IsValidUUID(userID) {
		return "", fmt.Errorf("%w: create user response missing valid user id", ErrAuthUpstream)
	}
	return userID, nil
}

// FindUserByEmail scans GET /auth/v1/admin/users pages for an exact case-insensitive email match.
func (c *SupabaseAdminClient) FindUserByEmail(ctx context.Context, email string) (string, error) {
	if c == nil || c.supabaseURL == "" || c.serviceRoleKey == "" {
		return "", fmt.Errorf("%w: client not configured", ErrAuthUpstream)
	}

	target := strings.TrimSpace(email)
	page := 1
	for i := 0; i < maxListUsersPages; i++ {
		endpoint := fmt.Sprintf("%s/auth/v1/admin/users?page=%d&per_page=%d", c.supabaseURL, page, listUsersPerPage)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return "", fmt.Errorf("%w: build list users request", ErrAuthUpstream)
		}
		c.setAdminHeaders(req, false)

		resp, err := c.httpClient.Do(req)
		if err != nil {
			return "", fmt.Errorf("%w: list users request failed", ErrAuthUpstream)
		}

		body, readErr := io.ReadAll(io.LimitReader(resp.Body, maxAdminResponseBody))
		resp.Body.Close()
		if readErr != nil {
			return "", fmt.Errorf("%w: read list users response", ErrAuthUpstream)
		}

		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return "", fmt.Errorf("%w: list users returned status %d", ErrAuthUpstream, resp.StatusCode)
		}

		var parsed supabaseListUsersResponse
		if err := json.Unmarshal(body, &parsed); err != nil {
			return "", fmt.Errorf("%w: decode list users response", ErrAuthUpstream)
		}

		for _, u := range parsed.Users {
			if strings.EqualFold(strings.TrimSpace(u.Email), target) {
				if !db.IsValidUUID(u.ID) {
					return "", fmt.Errorf("%w: matched user has invalid user id", ErrAuthUpstream)
				}
				return u.ID, nil
			}
		}

		if len(parsed.Users) == 0 {
			return "", ErrUserNotFound
		}
		if parsed.NextPage != nil {
			if *parsed.NextPage <= page {
				return "", ErrUserNotFound
			}
			page = *parsed.NextPage
			continue
		}
		if len(parsed.Users) < listUsersPerPage {
			return "", ErrUserNotFound
		}
		page++
	}

	return "", ErrUserNotFound
}

// UpdateUserPassword sets the password of an existing Supabase Auth user via PUT /auth/v1/admin/users/{id}.
func (c *SupabaseAdminClient) UpdateUserPassword(ctx context.Context, userID, password string) error {
	if c == nil || c.supabaseURL == "" || c.serviceRoleKey == "" {
		return fmt.Errorf("%w: client not configured", ErrAuthUpstream)
	}
	if !db.IsValidUUID(userID) {
		return fmt.Errorf("%w: invalid user id", ErrAuthUpstream)
	}

	payload, err := json.Marshal(supabaseUpdatePasswordRequest{Password: password})
	if err != nil {
		return fmt.Errorf("%w: marshal update password payload", ErrAuthUpstream)
	}

	endpoint := c.supabaseURL + "/auth/v1/admin/users/" + userID
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, endpoint, bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("%w: build update password request", ErrAuthUpstream)
	}
	c.setAdminHeaders(req, true)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("%w: update password request failed", ErrAuthUpstream)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxAdminResponseBody))

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("%w: update password returned status %d", ErrAuthUpstream, resp.StatusCode)
	}
	return nil
}

func (c *SupabaseAdminClient) setAdminHeaders(req *http.Request, hasJSONBody bool) {
	if hasJSONBody {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	// Modern Supabase `sb_secret_...` keys are opaque non-JWT keys and must be sent
	// via `apikey` only; legacy JWT `service_role` keys also use `Authorization: Bearer`.
	if !strings.HasPrefix(c.serviceRoleKey, "sb_") {
		req.Header.Set("Authorization", "Bearer "+c.serviceRoleKey)
	}
	req.Header.Set("apikey", c.serviceRoleKey)
}

func indicatesDuplicateUser(parsed supabaseAdminUserResponse, rawBody []byte) bool {
	detail := strings.ToLower(
		parsed.Code + " " +
			parsed.ErrorCode + " " +
			parsed.Error + " " +
			parsed.Msg + " " +
			parsed.Message + " " +
			string(rawBody),
	)
	return strings.Contains(detail, "email_exists") ||
		strings.Contains(detail, "already") ||
		strings.Contains(detail, "exists") ||
		strings.Contains(detail, "duplicate")
}
