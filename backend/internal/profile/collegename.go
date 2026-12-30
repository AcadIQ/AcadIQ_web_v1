// Package profile looks up the college name shown in the header, the overview and emails.
package profile

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// CollegeName returns the saved college name, or fallback when none has been saved, Module 2 is
// not installed, or the user of tx may not read the profile (disabled or temporary password).
func CollegeName(ctx context.Context, tx pgx.Tx, fallback string) (string, error) {
	var installed bool
	err := tx.QueryRow(ctx, `SELECT to_regclass('public.college_profile') IS NOT NULL`).Scan(&installed)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !installed) {
		return fallback, nil
	}
	if err != nil {
		return "", err
	}
	var name string
	err = tx.QueryRow(ctx, `SELECT name FROM public.college_profile`).Scan(&name)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && strings.TrimSpace(name) == "") {
		return fallback, nil
	}
	if err != nil {
		return "", err
	}
	return name, nil
}

type runner interface {
	db.TxRunner
	db.PreAuthTxRunner
}

// Names resolves the college name for emails. A failed lookup gives the fallback, so that it
// never stops an email.
type Names struct {
	runner   runner
	fallback string
}

// NewNames creates a Names that falls back to the configured institution name.
func NewNames(r *db.PoolRunner, fallback string) Names {
	return Names{runner: r, fallback: fallback}
}

// ForUser reads the name under userID's row-level security.
func (n Names) ForUser(ctx context.Context, userID string) string {
	name := n.fallback
	err := n.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) (err error) {
		name, err = CollegeName(ctx, tx, n.fallback)
		return err
	})
	if err != nil {
		return n.fallback
	}
	return name
}

// ForEmail is ForUser for a request with no signed-in user, such as a password reset.
func (n Names) ForEmail(ctx context.Context, email string) string {
	var userID string
	err := n.runner.WithTx(ctx, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT id::text FROM public.users WHERE lower(email) = lower($1)`, email).Scan(&userID)
	})
	if err != nil {
		return n.fallback
	}
	return n.ForUser(ctx, userID)
}
