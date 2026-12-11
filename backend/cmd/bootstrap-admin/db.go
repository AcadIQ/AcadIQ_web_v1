package main

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// BootstrapDB abstracts PostgreSQL persistence for bootstrapping the first active admin.
type BootstrapDB interface {
	BootstrapFirstAdmin(ctx context.Context, userID, fullName, email, username string) error
}

// PGBootstrapDB implements BootstrapDB using db.WithTx and app.bootstrap_first_admin.
type PGBootstrapDB struct {
	pool *pgxpool.Pool
}

// NewPGBootstrapDB constructs a PGBootstrapDB backed by a pgxpool.Pool.
func NewPGBootstrapDB(pool *pgxpool.Pool) *PGBootstrapDB {
	return &PGBootstrapDB{pool: pool}
}

// BootstrapFirstAdmin invokes app.bootstrap_first_admin($1::uuid, $2, $3, $4) inside a transaction.
func (p *PGBootstrapDB) BootstrapFirstAdmin(ctx context.Context, userID, fullName, email, username string) error {
	if p == nil || p.pool == nil {
		return db.ErrPoolUnavailable
	}

	var usernameArg *string
	if username != "" {
		u := username
		usernameArg = &u
	}

	return db.WithTx(ctx, p.pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(
			ctx,
			"SELECT app.bootstrap_first_admin($1::uuid, $2, $3, $4)",
			userID,
			fullName,
			email,
			usernameArg,
		)
		return err
	})
}
