package db

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	// DefaultQueryTimeout bounds database transaction execution when the caller
	// context does not already carry a deadline.
	DefaultQueryTimeout = 5 * time.Second

	defaultMaxConns        int32 = 16
	defaultMinConns        int32 = 2
	defaultMaxConnLifetime       = 30 * time.Minute
	defaultMaxConnIdleTime       = 5 * time.Minute
	defaultHealthPeriod          = 30 * time.Second
	defaultConnectTimeout        = 5 * time.Second
)

var (
	// ErrPoolUnavailable indicates the database connection pool has not been initialized.
	ErrPoolUnavailable = errors.New("database pool is unavailable")
	// ErrInvalidContextID indicates a missing or malformed tenant/user UUID.
	ErrInvalidContextID = errors.New("invalid tenant_id or user_id UUID")
)

// TxRunner executes a callback inside a tenant- and user-scoped transaction.
type TxRunner interface {
	WithTenantTx(ctx context.Context, tenantID, userID string, fn func(pgx.Tx) error) error
}

// PreAuthTxRunner executes a callback inside a bounded transaction without
// preset tenant/user GUCs (for pre-authentication login resolution and signup).
type PreAuthTxRunner interface {
	WithTx(ctx context.Context, fn func(pgx.Tx) error) error
}

// PoolRunner binds a *pgxpool.Pool with a query timeout to implement TxRunner.
type PoolRunner struct {
	pool         *pgxpool.Pool
	queryTimeout time.Duration
}

// NewPoolRunner constructs a TxRunner backed by the given pool and query timeout.
func NewPoolRunner(pool *pgxpool.Pool, queryTimeout time.Duration) *PoolRunner {
	if queryTimeout <= 0 {
		queryTimeout = DefaultQueryTimeout
	}
	return &PoolRunner{
		pool:         pool,
		queryTimeout: queryTimeout,
	}
}

// WithTenantTx runs fn inside an RLS-scoped transaction on the underlying pool.
func (r *PoolRunner) WithTenantTx(ctx context.Context, tenantID, userID string, fn func(pgx.Tx) error) error {
	if r == nil || r.pool == nil {
		return ErrPoolUnavailable
	}
	if _, hasDeadline := ctx.Deadline(); !hasDeadline {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, r.queryTimeout)
		defer cancel()
	}
	return WithTenantTx(ctx, r.pool, tenantID, userID, fn)
}

// WithTx runs fn inside a bounded transaction without preset tenant/user GUCs.
func (r *PoolRunner) WithTx(ctx context.Context, fn func(pgx.Tx) error) error {
	if r == nil || r.pool == nil {
		return ErrPoolUnavailable
	}
	if _, hasDeadline := ctx.Deadline(); !hasDeadline {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, r.queryTimeout)
		defer cancel()
	}
	return WithTx(ctx, r.pool, fn)
}

// Ping verifies database connectivity within the caller context.
func (r *PoolRunner) Ping(ctx context.Context) error {
	if r == nil || r.pool == nil {
		return ErrPoolUnavailable
	}
	return r.pool.Ping(ctx)
}

// NewPool initializes a pgxpool.Pool configured for Supavisor transaction-mode
// pooling (simple protocol, zero prepared statements, bounded pool lifetime).
func NewPool(ctx context.Context, databaseURL string) (*pgxpool.Pool, error) {
	if databaseURL == "" {
		return nil, fmt.Errorf("database URL is required")
	}

	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse database URL: %w", err)
	}

	// Supavisor transaction-mode pooler does not support server-side prepared statements.
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	cfg.ConnConfig.ConnectTimeout = defaultConnectTimeout
	cfg.MaxConns = defaultMaxConns
	cfg.MinConns = defaultMinConns
	cfg.MaxConnLifetime = defaultMaxConnLifetime
	cfg.MaxConnIdleTime = defaultMaxConnIdleTime
	cfg.HealthCheckPeriod = defaultHealthPeriod

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("create pgx pool: %w", err)
	}
	return pool, nil
}

// WithTenantTx opens a transaction, sets transaction-local app.tenant_id and
// app.user_id GUCs in a single round-trip, executes fn, and commits.
func WithTenantTx(ctx context.Context, pool *pgxpool.Pool, tenantID, userID string, fn func(pgx.Tx) error) error {
	if pool == nil {
		return ErrPoolUnavailable
	}
	if !IsValidUUID(tenantID) || !IsValidUUID(userID) {
		return ErrInvalidContextID
	}
	if fn == nil {
		return errors.New("transaction callback must not be nil")
	}

	if _, hasDeadline := ctx.Deadline(); !hasDeadline {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, DefaultQueryTimeout)
		defer cancel()
	}

	tx, err := pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return err
	}
	defer func() {
		_ = tx.Rollback(ctx)
	}()

	if _, err := tx.Exec(
		ctx,
		"SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
		tenantID,
		userID,
	); err != nil {
		return err
	}

	if err := fn(tx); err != nil {
		return err
	}

	return tx.Commit(ctx)
}

// WithTx opens a bounded transaction without preset tenant/user GUCs, executes fn, and commits.
func WithTx(ctx context.Context, pool *pgxpool.Pool, fn func(pgx.Tx) error) error {
	if pool == nil {
		return ErrPoolUnavailable
	}
	if fn == nil {
		return errors.New("transaction callback must not be nil")
	}

	if _, hasDeadline := ctx.Deadline(); !hasDeadline {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, DefaultQueryTimeout)
		defer cancel()
	}

	tx, err := pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return err
	}
	defer func() {
		_ = tx.Rollback(ctx)
	}()

	if err := fn(tx); err != nil {
		return err
	}

	return tx.Commit(ctx)
}

// HTTPError represents a safe HTTP status mapping for a PostgreSQL error.
type HTTPError struct {
	Status  int    `json:"-"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e HTTPError) Error() string {
	return e.Message
}

// MapPGError maps PostgreSQL SQLSTATE codes from *pgconn.PgError to safe HTTP errors.
func MapPGError(err error) (HTTPError, bool) {
	if err == nil {
		return HTTPError{}, false
	}

	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) {
		return HTTPError{}, false
	}

	switch pgErr.Code {
	case "P0409":
		msg := "operation conflicts with an active invariant (last active admin or protected state)"
		if pgErr.Message != "" {
			msg = pgErr.Message
		}
		return HTTPError{
			Status:  http.StatusConflict,
			Code:    "conflict",
			Message: msg,
		}, true
	case "42501":
		return HTTPError{
			Status:  http.StatusForbidden,
			Code:    "forbidden",
			Message: "database access denied by role or row-level security policy",
		}, true
	case "23505":
		return HTTPError{
			Status:  http.StatusConflict,
			Code:    "conflict",
			Message: "record violates uniqueness constraint",
		}, true
	case "23P01":
		return HTTPError{
			Status:  http.StatusConflict,
			Code:    "conflict",
			Message: "record conflicts with an active exclusion constraint",
		}, true
	case "40001":
		return HTTPError{
			Status:  http.StatusConflict,
			Code:    "serialization_conflict",
			Message: "concurrent modification conflict; please retry",
		}, true
	case "23503":
		return HTTPError{
			Status:  http.StatusBadRequest,
			Code:    "bad_request",
			Message: "referenced parent record does not exist",
		}, true
	case "23514":
		return HTTPError{
			Status:  http.StatusBadRequest,
			Code:    "bad_request",
			Message: "payload violates database check constraint",
		}, true
	case "22P02":
		return HTTPError{
			Status:  http.StatusBadRequest,
			Code:    "bad_request",
			Message: "invalid identifier or input syntax",
		}, true
	default:
		return HTTPError{}, false
	}
}

// IsValidUUID checks canonical 36-character UUID formatting without allocation.
func IsValidUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i := 0; i < 36; i++ {
		c := s[i]
		switch i {
		case 8, 13, 18, 23:
			if c != '-' {
				return false
			}
		default:
			if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
				return false
			}
		}
	}
	return true
}
