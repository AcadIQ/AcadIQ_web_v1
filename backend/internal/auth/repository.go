package auth

import (
	"context"
	"errors"
	"fmt"
	"net/mail"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// ErrAccountNotFound indicates the authenticated user row does not exist in public.users.
var ErrAccountNotFound = errors.New("account not found")

var usernamePattern = regexp.MustCompile(`^[a-z0-9_.-]{3,32}$`)

// LoginResult corresponds to public.login_result enum values.
type LoginResult string

const (
	LoginResultSuccess  LoginResult = "success"
	LoginResultFailure  LoginResult = "failure"
	LoginResultLocked   LoginResult = "locked"
	LoginResultDisabled LoginResult = "disabled"
)

// LoginAccount holds the account lookup result from app.lookup_login_account.
type LoginAccount struct {
	UserID   string
	Email    string
	FullName string
	Role     string
	IsAdmin  bool
	Active   bool
}

// GateState holds the forced-password-change gate state returned by app.get_gate_state.
type GateState struct {
	Exists             bool
	Active             bool
	MustChangePassword bool
	TempExpired        bool
}

// GateRepository retrieves live account and gate state for authenticated users.
type GateRepository interface {
	GetGateState(ctx context.Context, userID string) (GateState, error)
}

// AuthRepository handles parameterized PostgreSQL queries for login, lockout, gate, and password change.
type AuthRepository interface {
	GateRepository
	LookupLoginAccount(ctx context.Context, identifier string) (LoginAccount, bool, error)
	CountRecentLoginFailures(ctx context.Context, email, clientIP string, window time.Duration) (emailFailures int64, ipFailures int64, err error)
	RecordLoginEvent(ctx context.Context, userID *string, email, clientIP string, result LoginResult) error
	TouchLastLogin(ctx context.Context, userID string) error
	GetUserForPasswordChange(ctx context.Context, userID string) (email, username string, err error)
	CompletePasswordChange(ctx context.Context, userID string) error
}

// PGRepository implements AuthRepository and GateRepository using parameterized pgx queries via ssdf_app.
type PGRepository struct {
	runner *db.PoolRunner
}

// NewPGRepository creates a PostgreSQL-backed AuthRepository.
func NewPGRepository(runner *db.PoolRunner) *PGRepository {
	return &PGRepository{runner: runner}
}

// LookupLoginAccount resolves a unique account via app.lookup_login_account($1).
func (r *PGRepository) LookupLoginAccount(ctx context.Context, identifier string) (LoginAccount, bool, error) {
	if r == nil || r.runner == nil {
		return LoginAccount{}, false, db.ErrPoolUnavailable
	}

	var out LoginAccount
	err := r.runner.WithTx(ctx, func(tx pgx.Tx) error {
		return tx.QueryRow(
			ctx,
			`SELECT user_id::text, email, full_name, role, is_admin, active
			   FROM app.lookup_login_account($1)`,
			identifier,
		).Scan(
			&out.UserID,
			&out.Email,
			&out.FullName,
			&out.Role,
			&out.IsAdmin,
			&out.Active,
		)
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return LoginAccount{}, false, nil
		}
		return LoginAccount{}, false, err
	}
	return out, true, nil
}

// CountRecentLoginFailures returns recent failure counts by email/identifier and client IP.
func (r *PGRepository) CountRecentLoginFailures(ctx context.Context, email, clientIP string, window time.Duration) (int64, int64, error) {
	if r == nil || r.runner == nil {
		return 0, 0, db.ErrPoolUnavailable
	}

	var ipPtr *string
	if cleanIP := strings.TrimSpace(clientIP); cleanIP != "" {
		ipPtr = &cleanIP
	}
	intervalArg := formatPGInterval(window)

	var emailFailures, ipFailures int64
	err := r.runner.WithTx(ctx, func(tx pgx.Tx) error {
		return tx.QueryRow(
			ctx,
			`SELECT app.count_recent_login_failures($1, $3::interval), app.count_recent_login_failures_ip($2::inet, $3::interval)`,
			strings.ToLower(strings.TrimSpace(email)),
			ipPtr,
			intervalArg,
		).Scan(&emailFailures, &ipFailures)
	})
	if err != nil {
		return 0, 0, err
	}
	return emailFailures, ipFailures, nil
}

// RecordLoginEvent appends an authentication outcome via app.record_login_event.
func (r *PGRepository) RecordLoginEvent(ctx context.Context, userID *string, email, clientIP string, result LoginResult) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}

	var ipPtr *string
	if cleanIP := strings.TrimSpace(clientIP); cleanIP != "" {
		ipPtr = &cleanIP
	}

	return r.runner.WithTx(ctx, func(tx pgx.Tx) error {
		_, err := tx.Exec(
			ctx,
			`SELECT app.record_login_event($1::uuid, $2, $3::inet, $4::public.login_result)`,
			userID,
			email,
			ipPtr,
			string(result),
		)
		return err
	})
}

// TouchLastLogin updates last_login_at via app.touch_last_login($1::uuid).
func (r *PGRepository) TouchLastLogin(ctx context.Context, userID string) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}
	if !db.IsValidUUID(userID) {
		return db.ErrInvalidContextID
	}

	return r.runner.WithTx(ctx, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `SELECT app.touch_last_login($1::uuid)`, userID)
		return err
	})
}

// GetGateState fetches live user active and password gate flags via app.get_gate_state.
func (r *PGRepository) GetGateState(ctx context.Context, userID string) (GateState, error) {
	if r == nil || r.runner == nil {
		return GateState{}, db.ErrPoolUnavailable
	}
	if !db.IsValidUUID(userID) {
		return GateState{}, db.ErrInvalidContextID
	}

	var state GateState
	err := r.runner.WithTx(ctx, func(tx pgx.Tx) error {
		return tx.QueryRow(
			ctx,
			`SELECT user_exists, active, must_change_password, temp_expired
			   FROM app.get_gate_state($1::uuid)`,
			userID,
		).Scan(
			&state.Exists,
			&state.Active,
			&state.MustChangePassword,
			&state.TempExpired,
		)
	})
	if err != nil {
		return GateState{}, err
	}
	return state, nil
}

// GetUserForPasswordChange returns the user's email and optional username inside an RLS transaction.
func (r *PGRepository) GetUserForPasswordChange(ctx context.Context, userID string) (string, string, error) {
	if r == nil || r.runner == nil {
		return "", "", db.ErrPoolUnavailable
	}

	var email, username string
	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		return tx.QueryRow(
			ctx,
			`SELECT email, COALESCE(username, '')
			   FROM public.users
			  WHERE id = app.current_user_id()`,
		).Scan(&email, &username)
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", "", ErrAccountNotFound
		}
		return "", "", err
	}
	return email, username, nil
}

// CompletePasswordChange clears the onboarding gate and records user.password_changed in one transaction.
func (r *PGRepository) CompletePasswordChange(ctx context.Context, userID string) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}

	return r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		tag, err := tx.Exec(
			ctx,
			`UPDATE public.users
			    SET must_change_password = false,
			        temp_password_expires_at = NULL,
			        password_changed_at = now(),
			        invite_status = 'accepted'
			  WHERE id = app.current_user_id()`,
		)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrAccountNotFound
		}

		_, err = tx.Exec(
			ctx,
			`INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
			 VALUES (
			     app.current_user_id(),
			     'user.password_changed',
			     'user',
			     app.current_user_id()::text,
			     '{"source":"self_service_change_password"}'::jsonb
			 )`,
		)
		return err
	})
}

func formatPGInterval(d time.Duration) string {
	if d <= 0 {
		return "0 seconds"
	}
	if d%time.Second == 0 {
		return fmt.Sprintf("%d seconds", int64(d/time.Second))
	}
	return fmt.Sprintf("%d milliseconds", d.Milliseconds())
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

func hasControlOrWhitespace(s string) bool {
	for i := 0; i < len(s); i++ {
		b := s[i]
		if b <= 0x20 || b == 0x7f {
			return true
		}
	}
	return false
}
