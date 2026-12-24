package mailer

import (
	"context"
	"errors"
	"fmt"
	"time"
)

var (
	// ErrMailerUnavailable indicates the mailer is unconfigured or received invalid required message fields.
	ErrMailerUnavailable = errors.New("mailer unavailable")
	// ErrEmailDeliveryFailed indicates an upstream delivery error or timeout while sending an email.
	ErrEmailDeliveryFailed = errors.New("email delivery failed")
)

// InviteEmail describes an onboarding invitation email containing a one-time password.
type InviteEmail struct {
	UserID          string
	InviteSeq       int
	ToEmail         string
	FullName        string
	InstitutionName string
	LoginURL        string
	TempPassword    string
	ExpiresAt       time.Time
}

// IdempotencyKey returns the canonical Resend idempotency key for this invite attempt.
func (m InviteEmail) IdempotencyKey() string {
	return IdempotencyKey(m.UserID, m.InviteSeq)
}

// IdempotencyKey formats the canonical idempotency key for a user invite sequence.
func IdempotencyKey(userID string, inviteSeq int) string {
	return fmt.Sprintf("invite-%s-%d", userID, inviteSeq)
}

// PasswordResetEmail describes a password reset email. ResetURL carries the secret token
// and must never be logged.
type PasswordResetEmail struct {
	ToEmail         string
	FullName        string
	InstitutionName string
	ResetURL        string
	IdempotencyKey  string
	ExpiresAt       time.Time
}

// Mailer sends transactional account emails.
type Mailer interface {
	SendInvite(ctx context.Context, msg InviteEmail) error
	SendPasswordReset(ctx context.Context, msg PasswordResetEmail) error
}
