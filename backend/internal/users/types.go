package users

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/mail"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// MaxUserBodyBytes caps POST/PATCH /api/v1/admin/users request bodies at 64 KiB.
const MaxUserBodyBytes int64 = 64 * 1024

var usernamePattern = regexp.MustCompile(`^[a-z0-9_.-]{3,32}$`)

// CreateUserRequest mirrors POST /api/v1/admin/users in docs/auth-provisioning/CONTRACT.md 3.5.
type CreateUserRequest struct {
	FullName string  `json:"full_name"`
	Email    string  `json:"email"`
	Username *string `json:"username,omitempty"`
	Role     string  `json:"role"`
	IsAdmin  bool    `json:"is_admin"`
}

// ValidatedCreateUser holds normalized, validated user creation fields.
type ValidatedCreateUser struct {
	FullName string
	Email    string
	Username *string
	Role     string
}

// CreateUserInput contains fields persisted to public.users when provisioning a user.
type CreateUserInput struct {
	UserID                string
	FullName              string
	Email                 string
	Username              *string
	Role                  string
	TempPasswordExpiresAt time.Time
}

// UserRecord mirrors the user object in docs/auth-provisioning/CONTRACT.md 3.5.
type UserRecord struct {
	ID                    string     `json:"id"`
	FullName              string     `json:"full_name"`
	Username              *string    `json:"username"`
	Email                 string     `json:"email"`
	Role                  string     `json:"role"`
	IsAdmin               bool       `json:"is_admin"`
	IsApexAdmin           bool       `json:"is_apex_admin"`
	Active                bool       `json:"active"`
	MustChangePassword    bool       `json:"must_change_password"`
	TempPasswordExpiresAt *time.Time `json:"temp_password_expires_at"`
	InviteStatus          string     `json:"invite_status"`
	InviteSeq             int        `json:"invite_seq"`
	PasswordChangedAt     *time.Time `json:"password_changed_at"`
	LastLoginAt           *time.Time `json:"last_login_at"`
	CreatedAt             time.Time  `json:"created_at"`
	UpdatedAt             time.Time  `json:"updated_at"`
}

// InviteInfo mirrors the invite metadata returned on create and resend-invite responses.
type InviteInfo struct {
	Status    string    `json:"status"`
	ExpiresAt time.Time `json:"expires_at"`
}

// CreateUserResponse mirrors the 201 response of POST /api/v1/admin/users.
type CreateUserResponse struct {
	User     UserRecord `json:"user"`
	Invite   InviteInfo `json:"invite"`
	Warnings []string   `json:"warnings,omitempty"`
}

// ListUsersResponse mirrors the 200 response of GET /api/v1/admin/users.
type ListUsersResponse struct {
	Items      []UserRecord `json:"items"`
	NextCursor string       `json:"next_cursor,omitempty"`
}

// UpdateUserRequest mirrors the request body of PATCH /api/v1/admin/users/{id}.
type UpdateUserRequest struct {
	FullName *string `json:"full_name,omitempty"`
	Role     *string `json:"role,omitempty"`
	Active   *bool   `json:"active,omitempty"`
}

// UpdateUserPatch holds validated partial updates for public.users.
type UpdateUserPatch struct {
	FullName *string
	Role     *string
	Active   *bool
}

// ResendInviteResponse mirrors the 200 response of POST /api/v1/admin/users/{id}/resend-invite.
type ResendInviteResponse struct {
	Invite   InviteInfo `json:"invite"`
	Warnings []string   `json:"warnings,omitempty"`
}

// IsValidRole checks whether role is one of the 5 canonical public.app_role values.
func IsValidRole(role string) bool {
	switch role {
	case "admin", "owner", "reviewer", "viewer", "guest":
		return true
	default:
		return false
	}
}

// DecodeAndValidateCreateUserRequest strictly decodes and validates POST /api/v1/admin/users JSON.
func DecodeAndValidateCreateUserRequest(raw []byte) (ValidatedCreateUser, error) {
	var req CreateUserRequest
	if err := decodeStrictJSONObject(raw, &req); err != nil {
		return ValidatedCreateUser{}, err
	}

	fullName, err := validateFullName(req.FullName)
	if err != nil {
		return ValidatedCreateUser{}, err
	}

	email, err := validateEmail(req.Email)
	if err != nil {
		return ValidatedCreateUser{}, err
	}

	username, err := validateUsername(req.Username)
	if err != nil {
		return ValidatedCreateUser{}, err
	}

	role := strings.ToLower(strings.TrimSpace(req.Role))
	if req.IsAdmin {
		if role != "" && !IsValidRole(role) {
			return ValidatedCreateUser{}, errors.New("role must be one of admin, owner, reviewer, viewer, guest")
		}
		role = "admin"
	} else if !IsValidRole(role) {
		return ValidatedCreateUser{}, errors.New("role must be one of admin, owner, reviewer, viewer, guest")
	}

	return ValidatedCreateUser{
		FullName: fullName,
		Email:    email,
		Username: username,
		Role:     role,
	}, nil
}

// DecodeAndValidateUpdateUserRequest strictly decodes and validates PATCH /api/v1/admin/users/{id} JSON.
func DecodeAndValidateUpdateUserRequest(raw []byte) (UpdateUserPatch, error) {
	var req UpdateUserRequest
	if err := decodeStrictJSONObject(raw, &req); err != nil {
		return UpdateUserPatch{}, err
	}

	var rawFields map[string]json.RawMessage
	if err := json.Unmarshal(bytes.TrimSpace(raw), &rawFields); err != nil {
		return UpdateUserPatch{}, fmt.Errorf("invalid JSON payload: %w", err)
	}
	for k, v := range rawFields {
		if bytes.Equal(bytes.TrimSpace(v), []byte("null")) {
			return UpdateUserPatch{}, fmt.Errorf("field %q must not be null", k)
		}
	}

	if req.FullName == nil && req.Role == nil && req.Active == nil {
		return UpdateUserPatch{}, errors.New("at least one of full_name, role, or active must be provided")
	}

	var patch UpdateUserPatch
	if req.FullName != nil {
		name, err := validateFullName(*req.FullName)
		if err != nil {
			return UpdateUserPatch{}, err
		}
		patch.FullName = &name
	}
	if req.Role != nil {
		role := strings.ToLower(strings.TrimSpace(*req.Role))
		if !IsValidRole(role) {
			return UpdateUserPatch{}, errors.New("role must be one of admin, owner, reviewer, viewer, guest")
		}
		patch.Role = &role
	}
	if req.Active != nil {
		active := *req.Active
		patch.Active = &active
	}

	return patch, nil
}

func decodeStrictJSONObject(raw []byte, dst any) error {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return errors.New("request body must be a JSON object")
	}

	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return fmt.Errorf("invalid JSON payload: %w", err)
	}

	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return errors.New("unexpected trailing JSON data")
	}
	return nil
}

func validateFullName(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(trimmed)
	if n < 2 || n > 120 {
		return "", errors.New("full_name must be between 2 and 120 characters")
	}
	if hasControlChars(trimmed) {
		return "", errors.New("full_name must not contain control characters")
	}
	return trimmed, nil
}

func validateEmail(raw string) (string, error) {
	email := strings.ToLower(strings.TrimSpace(raw))
	if len(email) == 0 || len(email) > 254 {
		return "", errors.New("email must be between 1 and 254 characters")
	}
	if hasControlOrSpace(email) {
		return "", errors.New("email must not contain whitespace or control characters")
	}
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email {
		return "", errors.New("email must be a valid email address")
	}
	at := strings.LastIndexByte(email, '@')
	if at <= 0 || at == len(email)-1 {
		return "", errors.New("email must be a valid email address")
	}
	local, domain := email[:at], email[at+1:]
	if len(local) > 64 || !strings.Contains(domain, ".") || strings.HasPrefix(domain, ".") || strings.HasSuffix(domain, ".") || strings.Contains(domain, "..") {
		return "", errors.New("email must be a valid email address")
	}
	return email, nil
}

func validateUsername(raw *string) (*string, error) {
	if raw == nil {
		return nil, nil
	}
	trimmed := strings.ToLower(strings.TrimSpace(*raw))
	if trimmed == "" {
		return nil, nil
	}
	if hasControlChars(trimmed) || !usernamePattern.MatchString(trimmed) {
		return nil, errors.New("username must match ^[a-z0-9_.-]{3,32}$")
	}
	return &trimmed, nil
}

func hasControlChars(s string) bool {
	for _, r := range s {
		if r < 0x20 || r == 0x7f || unicode.IsControl(r) {
			return true
		}
	}
	return false
}

func hasControlOrSpace(s string) bool {
	for _, r := range s {
		if r <= 0x20 || r == 0x7f || unicode.IsControl(r) || unicode.IsSpace(r) {
			return true
		}
	}
	return false
}
