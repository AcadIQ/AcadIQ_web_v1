package main

import (
	"context"
	"errors"
	"fmt"
	"io"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// Run executes the end-to-end admin bootstrap flow using the provided AuthAdminClient and BootstrapDB.
func Run(ctx context.Context, cfg BootstrapConfig, authClient AuthAdminClient, store BootstrapDB, stdout io.Writer) error {
	if authClient == nil {
		return errors.New("auth admin client is required")
	}
	if store == nil {
		return errors.New("bootstrap database store is required")
	}

	userID, err := authClient.CreateUser(ctx, cfg.AdminEmail, cfg.AdminPassword, cfg.AdminFullName, cfg.AdminUsername)
	if err != nil {
		if !errors.Is(err, ErrUserAlreadyExists) {
			return fmt.Errorf("create auth user: %w", err)
		}

		userID, err = authClient.FindUserByEmail(ctx, cfg.AdminEmail)
		if err != nil {
			return fmt.Errorf("lookup existing auth user: %w", err)
		}

		if cfg.ResetPassword {
			if err := authClient.UpdateUserPassword(ctx, userID, cfg.AdminPassword); err != nil {
				return fmt.Errorf("reset existing auth user password: %w", err)
			}
		}
	}

	if err := store.BootstrapFirstAdmin(
		ctx,
		userID,
		cfg.AdminFullName,
		cfg.AdminEmail,
		cfg.AdminUsername,
	); err != nil {
		if pgErr, ok := db.MapPGError(err); ok {
			return fmt.Errorf("bootstrap first admin failed (%s): %s: %w", pgErr.Code, pgErr.Message, err)
		}
		return fmt.Errorf("bootstrap first admin: %w", err)
	}

	if stdout != nil {
		fmt.Fprintf(stdout, "Bootstrapped admin user_id=%s email=%s\n", userID, cfg.AdminEmail)
	}
	return nil
}
