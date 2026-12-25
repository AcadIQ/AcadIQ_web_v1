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

var (
	// ErrAccountNotFound indicates the authenticated user row does not exist in public.users.
	ErrAccountNotFound = errors.New("account not found")
	// ErrInvalidResetToken indicates a password reset token that is unknown, used or expired,
	// or whose user is inactive.
	ErrInvalidResetToken = errors.New("invalid password reset token")
)

var usernamePattern = regexp.MustCompile(`^[a-z0-9_.-]{3,32}$`)

// LoginResult is the outcome of a sign-in, stored as action 'login.<result>' in public.activity_log.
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

// GateState holds the live account, role and session state returned by app.get_access_state.
type GateState struct {
	Exists             bool
	Active             bool
	MustChangePassword bool
	TempExpired        bool
	// Role is the live public.users role; empty when the source does not supply it.
	Role string
	// SessionsValidAfter refuses every token issued before it; nil means no restriction.
	SessionsValidAfter *time.Time
}

// PasswordResetRequest describes a reset token to store. Only the token's hash is passed on.
type PasswordResetRequest struct {
	Email      string
	TokenHash  string
	ClientIP   string
	TTL        time.Duration
	MaxPerHour int
}

// PasswordResetAccount is the recipient of a stored reset token.
type PasswordResetAccount struct {
	UserID   string
	Email    string
	FullName string
}

// PasswordResetClaim identifies the user whose reset token was claimed.
type PasswordResetClaim struct {
	UserID   string
	Email    string
	Username string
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
	// ChangePassword locks the account, passes its current state to onLocked and completes
	// the change, all in one transaction. An error from onLocked changes nothing.
	ChangePassword(ctx context.Context, userID string, onLocked func(context.Context, GateState) error) error
	// CreatePasswordReset stores a reset token. It returns false when the account may not
	// reset its password now (unknown, inactive, still onboarding, or over the hourly limit).
	CreatePasswordReset(ctx context.Context, req PasswordResetRequest) (PasswordResetAccount, bool, error)
	// ResetPassword claims the token, runs onClaimed and completes the reset in one
	// transaction. Any error, including one from onClaimed, rolls the claim back so the
	// token stays usable. It returns ErrInvalidResetToken when nothing can be claimed.
	ResetPassword(ctx context.Context, tokenHash string, onClaimed func(context.Context, PasswordResetClaim) error) error
}

type txRunner interface {
	db.TxRunner
	db.PreAuthTxRunner
}

// PGRepository implements AuthRepository, GateRepository and DenialRecorder using
// parameterized pgx queries via ssdf_app.
type PGRepository struct {
	runner txRunner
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
			`SELECT app.record_login_event($1::uuid, $2, $3::inet, $4)`,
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

// GetGateState fetches the live account, role and session state via app.get_access_state.
func (r *PGRepository) GetGateState(ctx context.Context, userID string) (GateState, error) {
	if r == nil || r.runner == nil {
		return GateState{}, db.ErrPoolUnavailable
	}
	if !db.IsValidUUID(userID) {
		return GateState{}, db.ErrInvalidContextID
	}

	var state GateState
	err := r.runner.WithTx(ctx, func(tx pgx.Tx) error {
		var err error
		state, err = queryAccessState(ctx, tx, userID)
		return err
	})
	return state, err
}

func queryAccessState(ctx context.Context, tx pgx.Tx, userID string) (GateState, error) {
	var state GateState
	err := tx.QueryRow(
		ctx,
		`SELECT user_exists, active, must_change_password, temp_expired,
		        COALESCE(role, ''), sessions_valid_after
		   FROM app.get_access_state($1::uuid)`,
		userID,
	).Scan(
		&state.Exists,
		&state.Active,
		&state.MustChangePassword,
		&state.TempExpired,
		&state.Role,
		&state.SessionsValidAfter,
	)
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
			  WHERE id = (SELECT app.current_user_id())`,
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

// ChangePassword holds the account's row lock while onLocked updates Supabase, so that a
// resent invitation cannot replace the password in between. It then clears the onboarding
// gate, ends older sessions and records the change.
func (r *PGRepository) ChangePassword(ctx context.Context, userID string, onLocked func(context.Context, GateState) error) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}
	if onLocked == nil {
		return errors.New("onLocked callback must not be nil")
	}

	return r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT 1 FROM public.users WHERE id = $1::uuid FOR UPDATE`, userID); err != nil {
			return err
		}
		state, err := queryAccessState(ctx, tx, userID)
		if err != nil {
			return err
		}
		if err := onLocked(ctx, state); err != nil {
			return err
		}

		tag, err := tx.Exec(
			ctx,
			`UPDATE public.users
			    SET must_change_password = false,
			        temp_password_expires_at = NULL,
			        invite_status = 'accepted',
			        sessions_valid_after = date_trunc('second', now() - interval '2 seconds')
			  WHERE id = (SELECT app.current_user_id())`,
		)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrAccountNotFound
		}

		_, err = tx.Exec(
			ctx,
			`INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
			 VALUES (
			     (SELECT app.current_user_id()),
			     'user.password_changed',
			     'user',
			     (SELECT app.current_user_id())::text,
			     '{"source":"self_service_change_password"}'::jsonb
			 )`,
		)
		return err
	})
}

// CreatePasswordReset stores a reset token hash via app.create_password_reset.
func (r *PGRepository) CreatePasswordReset(ctx context.Context, req PasswordResetRequest) (PasswordResetAccount, bool, error) {
	if r == nil || r.runner == nil {
		return PasswordResetAccount{}, false, db.ErrPoolUnavailable
	}

	var ipPtr *string
	if cleanIP := strings.TrimSpace(req.ClientIP); cleanIP != "" {
		ipPtr = &cleanIP
	}

	var out PasswordResetAccount
	err := r.runner.WithTx(ctx, func(tx pgx.Tx) error {
		return tx.QueryRow(
			ctx,
			`SELECT user_id::text, email, full_name
			   FROM app.create_password_reset($1, $2, $3::inet, $4::interval, $5::integer)`,
			req.Email,
			req.TokenHash,
			ipPtr,
			formatPGInterval(req.TTL),
			req.MaxPerHour,
		).Scan(&out.UserID, &out.Email, &out.FullName)
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return PasswordResetAccount{}, false, nil
		}
		return PasswordResetAccount{}, false, err
	}
	return out, true, nil
}

// ResetPassword claims a reset token, runs onClaimed while the token row is locked, and
// completes the reset, all in one transaction.
func (r *PGRepository) ResetPassword(ctx context.Context, tokenHash string, onClaimed func(context.Context, PasswordResetClaim) error) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}
	if onClaimed == nil {
		return errors.New("onClaimed callback must not be nil")
	}

	return r.runner.WithTx(ctx, func(tx pgx.Tx) error {
		var claim PasswordResetClaim
		err := tx.QueryRow(
			ctx,
			`SELECT user_id::text, email, COALESCE(username, '')
			   FROM app.claim_password_reset($1)`,
			tokenHash,
		).Scan(&claim.UserID, &claim.Email, &claim.Username)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrInvalidResetToken
			}
			return err
		}

		if err := onClaimed(ctx, claim); err != nil {
			return err
		}

		_, err = tx.Exec(ctx, `SELECT app.complete_password_reset($1::uuid)`, claim.UserID)
		return err
	})
}

// RecordDenial appends an access.denied audit row with the user as actor.
func (r *PGRepository) RecordDenial(ctx context.Context, userID, route, requestID string) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}

	return r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		_, err := tx.Exec(
			ctx,
			`INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
			 VALUES (
			     (SELECT app.current_user_id()),
			     'access.denied',
			     'route',
			     $1,
			     jsonb_build_object('request_id', $2::text)
			 )`,
			route,
			requestID,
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
