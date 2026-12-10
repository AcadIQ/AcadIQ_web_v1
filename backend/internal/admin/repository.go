package admin

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// ErrAccountInactive indicates a missing profile, inactive profile, or non-active tenant.
var ErrAccountInactive = errors.New("account or tenant is not active")

// Repository provides tenant-scoped identity, RBAC profile, and control-state persistence.
type Repository interface {
	GetMe(ctx context.Context, tenantID, userID string) (MeResponse, error)
	GetControlState(ctx context.Context, tenantID, userID string) (AcadIQControlState, error)
	UpsertControlState(ctx context.Context, tenantID, userID string, state AcadIQControlState) (AcadIQControlState, error)
}

// PGRepository implements Repository using ssdf_app RLS transactions.
type PGRepository struct {
	runner db.TxRunner
}

// NewPGRepository creates a PostgreSQL-backed admin Repository.
func NewPGRepository(runner db.TxRunner) *PGRepository {
	return &PGRepository{runner: runner}
}

// GetMe fetches the caller's profile, tenant metadata, and role permissions.
func (r *PGRepository) GetMe(ctx context.Context, tenantID, userID string) (MeResponse, error) {
	if r == nil || r.runner == nil {
		return MeResponse{}, db.ErrPoolUnavailable
	}

	var out MeResponse
	err := r.runner.WithTenantTx(ctx, tenantID, userID, func(tx pgx.Tx) error {
		const profileQuery = `
			SELECT
				p.id::text,
				p.tenant_id::text,
				t.name,
				t.slug,
				t.tier::text,
				t.status::text,
				p.full_name,
				p.username,
				p.email,
				p.role::text,
				p.is_apex_admin,
				p.active
			FROM public.profiles p
			JOIN public.tenants t ON t.id = p.tenant_id
			WHERE p.id = (SELECT app.current_user_id())
			  AND p.tenant_id = (SELECT app.current_tenant_id())
		`
		err := tx.QueryRow(ctx, profileQuery).Scan(
			&out.UserID,
			&out.TenantID,
			&out.TenantName,
			&out.TenantSlug,
			&out.TenantTier,
			&out.TenantStatus,
			&out.FullName,
			&out.Username,
			&out.Email,
			&out.Role,
			&out.IsApexAdmin,
			&out.Active,
		)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrAccountInactive
			}
			return err
		}

		if !out.Active || out.TenantStatus != "active" {
			return ErrAccountInactive
		}

		const permsQuery = `
			SELECT action::text, resource::text
			FROM public.role_permissions
			WHERE role = $1::public.app_role
			ORDER BY resource, action
		`
		rows, err := tx.Query(ctx, permsQuery, out.Role)
		if err != nil {
			return err
		}
		defer rows.Close()

		perms := make([]PermissionDTO, 0, 16)
		for rows.Next() {
			var perm PermissionDTO
			if err := rows.Scan(&perm.Action, &perm.Resource); err != nil {
				return err
			}
			perms = append(perms, perm)
		}
		if err := rows.Err(); err != nil {
			return err
		}

		out.Permissions = perms
		return nil
	})
	if err != nil {
		return MeResponse{}, err
	}
	return out, nil
}

// GetControlState returns the tenant's persisted AcadIQControlState or DefaultControlState().
func (r *PGRepository) GetControlState(ctx context.Context, tenantID, userID string) (AcadIQControlState, error) {
	if r == nil || r.runner == nil {
		return AcadIQControlState{}, db.ErrPoolUnavailable
	}

	var rawState []byte
	err := r.runner.WithTenantTx(ctx, tenantID, userID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT app.get_control_state_json()`).Scan(&rawState)
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return DefaultControlState(), nil
		}
		return AcadIQControlState{}, err
	}

	trimmed := bytes.TrimSpace(rawState)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return DefaultControlState(), nil
	}

	var state AcadIQControlState
	if err := json.Unmarshal(trimmed, &state); err != nil {
		return AcadIQControlState{}, fmt.Errorf("decode stored control state json: %w", err)
	}
	return state, nil
}

// UpsertControlState persists the validated AcadIQControlState under tenant RLS.
func (r *PGRepository) UpsertControlState(ctx context.Context, tenantID, userID string, state AcadIQControlState) (AcadIQControlState, error) {
	if r == nil || r.runner == nil {
		return AcadIQControlState{}, db.ErrPoolUnavailable
	}

	payloadBytes, err := json.Marshal(state)
	if err != nil {
		return AcadIQControlState{}, fmt.Errorf("encode control state json: %w", err)
	}

	var storedBytes []byte
	err = r.runner.WithTenantTx(ctx, tenantID, userID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT app.save_module1_control_state($1::jsonb)`, string(payloadBytes)).Scan(&storedBytes)
	})
	if err != nil {
		return AcadIQControlState{}, err
	}

	var persisted AcadIQControlState
	if err := json.Unmarshal(storedBytes, &persisted); err != nil {
		return AcadIQControlState{}, fmt.Errorf("decode persisted control state json: %w", err)
	}
	return persisted, nil
}
