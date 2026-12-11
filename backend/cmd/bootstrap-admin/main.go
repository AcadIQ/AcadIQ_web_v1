package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"time"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

const bootstrapTimeout = 10 * time.Second

func main() {
	if err := execute(os.Args[1:], os.Getenv, os.Stdout, os.Stderr); err != nil {
		fmt.Fprintf(os.Stderr, "ERROR: %v\n", err)
		os.Exit(1)
	}
}

func execute(args []string, getenv func(string) string, stdout, stderr io.Writer) error {
	fs := flag.NewFlagSet("bootstrap-admin", flag.ContinueOnError)
	fs.SetOutput(stderr)
	resetPassword := fs.Bool("reset-password", false, "reset password if the auth user already exists")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() > 0 {
		return fmt.Errorf("unexpected positional arguments")
	}

	cfg, err := LoadConfig(getenv, stderr, *resetPassword)
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(context.Background(), bootstrapTimeout)
	defer cancel()

	pool, err := db.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("database pool initialization failed")
	}
	defer pool.Close()

	authClient := NewSupabaseAdminClient(cfg.SupabaseURL, cfg.SupabaseServiceRoleKey, nil)
	store := NewPGBootstrapDB(pool)
	return Run(ctx, cfg, authClient, store, stdout)
}
