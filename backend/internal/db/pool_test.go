package db

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestMapPGError(t *testing.T) {
	tests := []struct {
		name       string
		err        error
		wantOK     bool
		wantStatus int
		wantCode   string
		wantMsg    string
	}{
		{
			name:       "P0409 with message",
			err:        &pgconn.PgError{Code: "P0409", Message: "Cannot remove, demote, deactivate, or move the last active admin of tenant x"},
			wantOK:     true,
			wantStatus: http.StatusConflict,
			wantCode:   "conflict",
			wantMsg:    "Cannot remove, demote, deactivate, or move the last active admin of tenant x",
		},
		{
			name:       "P0409 without message falls back to default",
			err:        &pgconn.PgError{Code: "P0409"},
			wantOK:     true,
			wantStatus: http.StatusConflict,
			wantCode:   "conflict",
			wantMsg:    "operation conflicts with an active invariant (last active admin or protected state)",
		},
		{
			name:       "42501 RLS or permission denied",
			err:        &pgconn.PgError{Code: "42501"},
			wantOK:     true,
			wantStatus: http.StatusForbidden,
			wantCode:   "forbidden",
		},
		{
			name:       "23505 unique violation",
			err:        &pgconn.PgError{Code: "23505"},
			wantOK:     true,
			wantStatus: http.StatusConflict,
			wantCode:   "conflict",
		},
		{
			name:       "23P01 exclusion violation",
			err:        &pgconn.PgError{Code: "23P01"},
			wantOK:     true,
			wantStatus: http.StatusConflict,
			wantCode:   "conflict",
		},
		{
			name:       "23503 foreign key violation",
			err:        &pgconn.PgError{Code: "23503"},
			wantOK:     true,
			wantStatus: http.StatusBadRequest,
			wantCode:   "bad_request",
		},
		{
			name:       "23514 check violation",
			err:        &pgconn.PgError{Code: "23514"},
			wantOK:     true,
			wantStatus: http.StatusBadRequest,
			wantCode:   "bad_request",
		},
		{
			name:       "22P02 invalid text representation",
			err:        &pgconn.PgError{Code: "22P02"},
			wantOK:     true,
			wantStatus: http.StatusBadRequest,
			wantCode:   "bad_request",
		},
		{
			name:       "40001 serialization failure",
			err:        &pgconn.PgError{Code: "40001"},
			wantOK:     true,
			wantStatus: http.StatusConflict,
			wantCode:   "serialization_conflict",
		},
		{
			name:       "wrapped pgconn.PgError",
			err:        fmt.Errorf("update profile failed: %w", &pgconn.PgError{Code: "P0409", Message: "last admin"}),
			wantOK:     true,
			wantStatus: http.StatusConflict,
			wantCode:   "conflict",
			wantMsg:    "last admin",
		},
		{
			name:   "unmapped pg error code",
			err:    &pgconn.PgError{Code: "42P01"},
			wantOK: false,
		},
		{
			name:   "non-pg error",
			err:    errors.New("connection refused"),
			wantOK: false,
		},
		{
			name:   "nil error",
			err:    nil,
			wantOK: false,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := MapPGError(tc.err)
			if ok != tc.wantOK {
				t.Fatalf("MapPGError() ok = %v, want %v (got=%+v)", ok, tc.wantOK, got)
			}
			if !tc.wantOK {
				return
			}
			if got.Status != tc.wantStatus {
				t.Errorf("Status = %d, want %d", got.Status, tc.wantStatus)
			}
			if got.Code != tc.wantCode {
				t.Errorf("Code = %q, want %q", got.Code, tc.wantCode)
			}
			if tc.wantMsg != "" && got.Message != tc.wantMsg {
				t.Errorf("Message = %q, want %q", got.Message, tc.wantMsg)
			}
			if got.Error() == "" {
				t.Error("expected non-empty Error() string")
			}
		})
	}
}

func TestIsValidUUID(t *testing.T) {
	tests := []struct {
		input string
		want  bool
	}{
		{"11111111-1111-1111-1111-111111111111", true},
		{"550e8400-e29b-41d4-a716-446655440000", true},
		{"550E8400-E29B-41D4-A716-446655440000", true},
		{"aAbBcCdD-0123-4567-89aB-cDeF01234567", true},
		{"", false},
		{"not-a-uuid", false},
		{"550e8400e29b41d4a716446655440000", false},
		{"550e8400-e29b-41d4-a716-44665544000", false},
		{"550e8400-e29b-41d4-a716-4466554400000", false},
		{"550e8400-e29b-41d4-a716_446655440000", false},
		{"550e8400-e29b-41d4-a716-44665544000g", false},
		{"550e8400-e29b-41d4-a716-44665544000 ", false},
	}

	for _, tc := range tests {
		if got := IsValidUUID(tc.input); got != tc.want {
			t.Errorf("IsValidUUID(%q) = %v, want %v", tc.input, got, tc.want)
		}
	}
}

func TestWithTenantTxValidation(t *testing.T) {
	ctx := context.Background()
	validTenant := "11111111-1111-1111-1111-111111111111"
	validUser := "22222222-2222-2222-2222-222222222222"
	noop := func(pgx.Tx) error { return nil }

	t.Run("nil pool returns ErrPoolUnavailable", func(t *testing.T) {
		err := WithTenantTx(ctx, nil, validTenant, validUser, noop)
		if !errors.Is(err, ErrPoolUnavailable) {
			t.Fatalf("err = %v, want ErrPoolUnavailable", err)
		}
	})

	t.Run("nil PoolRunner returns ErrPoolUnavailable", func(t *testing.T) {
		var runner *PoolRunner
		if err := runner.WithTenantTx(ctx, validTenant, validUser, noop); !errors.Is(err, ErrPoolUnavailable) {
			t.Fatalf("err = %v, want ErrPoolUnavailable", err)
		}
		if err := runner.Ping(ctx); !errors.Is(err, ErrPoolUnavailable) {
			t.Fatalf("Ping err = %v, want ErrPoolUnavailable", err)
		}
	})

	t.Run("PoolRunner with nil pool returns ErrPoolUnavailable", func(t *testing.T) {
		runner := NewPoolRunner(nil, 0)
		if err := runner.WithTenantTx(ctx, validTenant, validUser, noop); !errors.Is(err, ErrPoolUnavailable) {
			t.Fatalf("err = %v, want ErrPoolUnavailable", err)
		}
		if err := runner.Ping(ctx); !errors.Is(err, ErrPoolUnavailable) {
			t.Fatalf("Ping err = %v, want ErrPoolUnavailable", err)
		}
	})

	t.Run("invalid tenantID returns ErrInvalidContextID", func(t *testing.T) {
		dummyPool := new(pgxpool.Pool)
		err := WithTenantTx(ctx, dummyPool, "not-a-uuid", validUser, noop)
		if !errors.Is(err, ErrInvalidContextID) {
			t.Fatalf("err = %v, want ErrInvalidContextID", err)
		}
	})

	t.Run("invalid userID returns ErrInvalidContextID", func(t *testing.T) {
		dummyPool := new(pgxpool.Pool)
		err := WithTenantTx(ctx, dummyPool, validTenant, "", noop)
		if !errors.Is(err, ErrInvalidContextID) {
			t.Fatalf("err = %v, want ErrInvalidContextID", err)
		}
	})

	t.Run("PoolRunner rejects invalid UUID with ErrInvalidContextID", func(t *testing.T) {
		runner := NewPoolRunner(new(pgxpool.Pool), 0)
		err := runner.WithTenantTx(ctx, "bad-tenant", validUser, noop)
		if !errors.Is(err, ErrInvalidContextID) {
			t.Fatalf("err = %v, want ErrInvalidContextID", err)
		}
	})

	t.Run("nil callback rejected", func(t *testing.T) {
		dummyPool := new(pgxpool.Pool)
		err := WithTenantTx(ctx, dummyPool, validTenant, validUser, nil)
		if err == nil {
			t.Fatal("expected error for nil callback, got nil")
		}
	})

	t.Run("WithTx validates nil pool and nil callback", func(t *testing.T) {
		if err := WithTx(ctx, nil, noop); !errors.Is(err, ErrPoolUnavailable) {
			t.Fatalf("WithTx(nil pool) err = %v, want ErrPoolUnavailable", err)
		}
		var runner *PoolRunner
		if err := runner.WithTx(ctx, noop); !errors.Is(err, ErrPoolUnavailable) {
			t.Fatalf("nil PoolRunner.WithTx err = %v, want ErrPoolUnavailable", err)
		}
		if err := NewPoolRunner(nil, 0).WithTx(ctx, noop); !errors.Is(err, ErrPoolUnavailable) {
			t.Fatalf("PoolRunner(nil).WithTx err = %v, want ErrPoolUnavailable", err)
		}
		if err := WithTx(ctx, new(pgxpool.Pool), nil); err == nil {
			t.Fatal("expected error for nil WithTx callback, got nil")
		}
	})
}
