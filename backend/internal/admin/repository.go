package admin

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/profile"
)

const defaultInstitutionName = "AcadIQ University"

// ErrAccountInactive indicates a missing or inactive user account.
var ErrAccountInactive = errors.New("account is not active")

// Repository provides the caller's profile and permissions.
type Repository interface {
	GetMe(ctx context.Context, userID string) (MeResponse, error)
}

// PGRepository implements Repository using ssdf_app RLS transactions.
type PGRepository struct {
	runner          db.TxRunner
	institutionName string
}

// NewPGRepository creates an admin Repository backed by runner and configured institutionName.
func NewPGRepository(runner db.TxRunner, institutionName string) *PGRepository {
	name := strings.TrimSpace(institutionName)
	if name == "" {
		name = defaultInstitutionName
	}
	return &PGRepository{
		runner:          runner,
		institutionName: name,
	}
}

// GetMe fetches the caller's profile from public.users and canonical role permissions.
func (r *PGRepository) GetMe(ctx context.Context, userID string) (MeResponse, error) {
	if r == nil || r.runner == nil {
		return MeResponse{}, db.ErrPoolUnavailable
	}

	var out MeResponse
	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		const userQuery = `
			SELECT
				id::text,
				full_name,
				username,
				email,
				CASE WHEN is_admin THEN 'admin' ELSE 'owner' END,
				active,
				must_change_password,
				temp_password_expires_at
			FROM public.users
			WHERE id = (SELECT app.current_user_id())
		`
		err := tx.QueryRow(ctx, userQuery).Scan(
			&out.UserID,
			&out.FullName,
			&out.Username,
			&out.Email,
			&out.Role,
			&out.Active,
			&out.MustChangePassword,
			&out.TempPasswordExpiresAt,
		)
		out.IsAdmin = out.Role == "admin"
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrAccountInactive
			}
			return err
		}

		if !out.Active {
			return ErrAccountInactive
		}
		out.InstitutionName, err = profile.CollegeName(ctx, tx, r.institutionName)
		return err
	})
	if err != nil {
		return MeResponse{}, err
	}

	authPerms := auth.PermissionsForRole(out.Role)
	perms := make([]PermissionDTO, len(authPerms))
	for i, p := range authPerms {
		perms[i] = PermissionDTO{Action: p.Action, Resource: p.Resource}
	}
	out.Permissions = perms
	return out, nil
}
