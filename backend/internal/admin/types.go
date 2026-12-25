package admin

import "time"

// PermissionDTO mirrors a single (action, resource) entry returned by /api/v1/auth/me.
type PermissionDTO struct {
	Action   string `json:"action"`
	Resource string `json:"resource"`
}

// MeResponse mirrors the GET /api/v1/auth/me response contract in docs/auth-provisioning/CONTRACT.md 3.4.
type MeResponse struct {
	UserID                string          `json:"user_id"`
	InstitutionName       string          `json:"institution_name"`
	FullName              string          `json:"full_name"`
	Username              *string         `json:"username,omitempty"`
	Email                 string          `json:"email"`
	Role                  string          `json:"role"`
	IsAdmin               bool            `json:"is_admin"`
	Active                bool            `json:"active"`
	MustChangePassword    bool            `json:"must_change_password"`
	TempPasswordExpiresAt *time.Time      `json:"temp_password_expires_at,omitempty"`
	Permissions           []PermissionDTO `json:"permissions"`
}
