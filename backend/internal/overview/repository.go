package overview

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// Repository loads institutional overview snapshots for a tenant.
type Repository interface {
	GetOverview(ctx context.Context, tenantID, userID string) (Payload, error)
}

// PGRepository reads module1_control_states.state->'overview' inside an ssdf_app RLS transaction.
type PGRepository struct {
	runner db.TxRunner
}

// NewPGRepository constructs a PostgreSQL-backed overview Repository.
func NewPGRepository(runner db.TxRunner) *PGRepository {
	return &PGRepository{runner: runner}
}

// GetOverview fetches the tenant's overview state or returns DefaultOverview() if unseeded.
func (r *PGRepository) GetOverview(ctx context.Context, tenantID, userID string) (Payload, error) {
	if r == nil || r.runner == nil {
		return Payload{}, db.ErrPoolUnavailable
	}

	var rawOverview []byte
	err := r.runner.WithTenantTx(ctx, tenantID, userID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT app.get_overview_json()`).Scan(&rawOverview)
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return DefaultOverview(), nil
		}
		return Payload{}, err
	}

	trimmed := bytes.TrimSpace(rawOverview)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return DefaultOverview(), nil
	}

	var dto GoOverviewResponseDTO
	if err := json.Unmarshal(trimmed, &dto); err != nil {
		return Payload{}, fmt.Errorf("decode stored overview json: %w", err)
	}
	return dto.ToPayload(), nil
}
