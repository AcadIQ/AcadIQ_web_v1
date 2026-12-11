package admin

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

const defaultInstitutionName = "AcadIQ University"

// ErrAccountInactive indicates a missing or inactive user account.
var ErrAccountInactive = errors.New("account is not active")

// Repository provides identity/RBAC profile and baseline control-state persistence.
type Repository interface {
	GetMe(ctx context.Context, userID string) (MeResponse, error)
	GetControlState(ctx context.Context, userID string) (AcadIQControlState, error)
	UpsertControlState(ctx context.Context, userID string, state AcadIQControlState) (AcadIQControlState, error)
}

// PGRepository implements Repository using ssdf_app RLS transactions for public.users
// and thread-safe in-memory state for Module 1 control-state while domain tables are omitted.
type PGRepository struct {
	runner          db.TxRunner
	institutionName string
	mu              sync.RWMutex
	controlState    *AcadIQControlState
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
				role::text,
				is_admin,
				is_apex_admin,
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
			&out.IsAdmin,
			&out.IsApexAdmin,
			&out.Active,
			&out.MustChangePassword,
			&out.TempPasswordExpiresAt,
		)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrAccountInactive
			}
			return err
		}

		if !out.Active {
			return ErrAccountInactive
		}
		return nil
	})
	if err != nil {
		return MeResponse{}, err
	}

	out.InstitutionName = r.institutionName
	authPerms := auth.PermissionsForRole(out.Role)
	perms := make([]PermissionDTO, len(authPerms))
	for i, p := range authPerms {
		perms[i] = PermissionDTO{Action: p.Action, Resource: p.Resource}
	}
	out.Permissions = perms
	return out, nil
}

// GetControlState returns the in-memory AcadIQControlState or DefaultControlState().
func (r *PGRepository) GetControlState(_ context.Context, _ string) (AcadIQControlState, error) {
	if r == nil {
		return DefaultControlState(), nil
	}

	r.mu.RLock()
	defer r.mu.RUnlock()

	if r.controlState == nil {
		st := DefaultControlState()
		if r.institutionName != "" {
			st.Overview.InstitutionName = r.institutionName
		}
		return st, nil
	}
	return cloneControlState(*r.controlState), nil
}

// UpsertControlState persists the validated AcadIQControlState in memory.
func (r *PGRepository) UpsertControlState(_ context.Context, _ string, state AcadIQControlState) (AcadIQControlState, error) {
	if r == nil {
		return AcadIQControlState{}, db.ErrPoolUnavailable
	}

	stored := cloneControlState(state)
	r.mu.Lock()
	r.controlState = &stored
	r.mu.Unlock()

	return cloneControlState(stored), nil
}

func cloneControlState(s AcadIQControlState) AcadIQControlState {
	raw, err := json.Marshal(s)
	if err != nil {
		return s
	}
	var out AcadIQControlState
	if err := json.Unmarshal(raw, &out); err != nil {
		return s
	}
	return out
}
