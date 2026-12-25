package users

import (
	"context"
	"errors"
	"time"
)

var (
	// ErrDuplicateAccount indicates an email or username collision within public.users or the auth provider.
	ErrDuplicateAccount = errors.New("email or username already exists")
	// ErrAuthUnavailable indicates the upstream auth admin client is not configured or unavailable.
	ErrAuthUnavailable = errors.New("auth admin service unavailable")
	// ErrAuthUpstream indicates an unexpected upstream auth provider error.
	ErrAuthUpstream = errors.New("auth admin upstream error")
	// ErrUserNotFound indicates the target user does not exist in public.users.
	ErrUserNotFound = errors.New("user not found")
	// ErrResendNotAllowed indicates resend-invite was requested for an accepted or inactive user.
	ErrResendNotAllowed = errors.New("invite resend is only allowed for active users pending password change")
	// ErrInvalidCursor indicates a malformed or invalid keyset pagination cursor.
	ErrInvalidCursor = errors.New("invalid pagination cursor")
	// ErrInvalidFilter indicates an unsupported list filter value; wrapping errors carry a user-safe reason.
	ErrInvalidFilter = errors.New("invalid user filter")
	// ErrConflict indicates an operation conflicts with an active database invariant.
	ErrConflict = errors.New("operation conflicts with active invariant")
	// ErrUserHasHistory indicates the user is named on items or entered values, so the account must be kept.
	ErrUserHasHistory = errors.New("user owns items or entered values")
	// ErrLastAdmin indicates the user is the only active admin.
	ErrLastAdmin = errors.New("user is the last active admin")
)

// AuthAdmin manages user credentials and accounts in the external auth provider (e.g. Supabase Auth Admin API).
type AuthAdmin interface {
	CreateUser(ctx context.Context, email, password, fullName, username string) (string, error)
	DeleteUser(ctx context.Context, userID string) error
	UpdateUserPassword(ctx context.Context, userID, newPassword string) error
}

// InviteMessage contains the fields required to deliver an onboarding invite email.
type InviteMessage struct {
	UserID          string
	InviteSeq       int
	ToEmail         string
	FullName        string
	InstitutionName string
	LoginURL        string
	TempPassword    string
	ExpiresAt       time.Time
}

// InviteMailer delivers transactional onboarding and resend invite emails.
type InviteMailer interface {
	SendInvite(ctx context.Context, msg InviteMessage) error
}
