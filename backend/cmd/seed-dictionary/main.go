// Command seed-dictionary loads the JSON seed files of db/seed into the data dictionary.
//
// It writes through the dictionary package as the administrator given by -admin, so the
// application checks and database rules apply. The whole load is one transaction: it is applied
// completely or not at all, and -dry-run rolls it back after reporting what it would change.
//
// By default it only creates what is missing: a record that already exists is left as it is, even
// when it differs from the files (those are counted), so administrators' edits survive a re-run.
// Only -update overwrites them, or publishes a draft that existed before the run.
//
// Usage, from backend/, with DATABASE_URL set:
//
//	go run ./cmd/seed-dictionary -admin <user id> [-dry-run] [-update] [-dir ../db/seed] [file.json ...]
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/dictionary"
)

const loadTimeout = 5 * time.Minute

var errDryRun = errors.New("dry run")

func main() {
	if err := execute(os.Args[1:], os.Getenv, os.Stdout, os.Stderr); err != nil {
		fmt.Fprintf(os.Stderr, "ERROR: %v\n", err)
		os.Exit(1)
	}
}

func execute(args []string, getenv func(string) string, stdout, stderr io.Writer) error {
	fs := flag.NewFlagSet("seed-dictionary", flag.ContinueOnError)
	fs.SetOutput(stderr)
	admin := fs.String("admin", "", "id of the administrator the changes are made by (required)")
	dir := fs.String("dir", "../db/seed", "folder whose *.json files are loaded when no files are named")
	dryRun := fs.Bool("dry-run", false, "report what would change and change nothing")
	update := fs.Bool("update", false, "overwrite existing records that differ from the files")
	if err := fs.Parse(args); err != nil {
		return err
	}
	userID := strings.ToLower(strings.TrimSpace(*admin))
	if !db.IsValidUUID(userID) {
		return errors.New("-admin must be the user id of an administrator")
	}
	seed, err := readSeed(*dir, fs.Args())
	if err != nil {
		return err
	}
	databaseURL := strings.TrimSpace(getenv("DATABASE_URL"))
	if databaseURL == "" {
		return errors.New("DATABASE_URL is required")
	}

	ctx, cancel := context.WithTimeout(context.Background(), loadTimeout)
	defer cancel()

	// Connection errors can repeat parts of the connection string, so they are not shown.
	pool, err := db.NewPool(ctx, databaseURL)
	if err != nil {
		return errors.New("database pool initialization failed")
	}
	defer pool.Close()
	if err := pool.Ping(ctx); err != nil {
		return errors.New("cannot connect to the database")
	}

	var changes, differs int
	err = db.WithUserTx(ctx, pool, userID, func(tx pgx.Tx) error {
		var isAdmin bool
		if err := tx.QueryRow(ctx, `SELECT app.current_is_admin()`).Scan(&isAdmin); err != nil {
			return err
		}
		if !isAdmin {
			return errors.New("-admin is not an active administrator")
		}
		l := &loader{
			ctx:    ctx,
			repo:   dictionary.NewPGRepository(txRunner{tx}),
			userID: userID,
			out:    stdout,
			dryRun: *dryRun,
			update: *update,
		}
		if err := l.apply(seed); err != nil {
			return err
		}
		changes, differs = l.changes, l.differs
		if *dryRun {
			return errDryRun
		}
		return nil
	})
	if (err == nil || errors.Is(err, errDryRun)) && differs > 0 {
		fmt.Fprintf(stdout, "%d existing record(s) differ from the files and are left as they are; -update overwrites them\n", differs)
	}
	switch {
	case errors.Is(err, errDryRun):
		fmt.Fprintf(stdout, "dry run: %d change(s) would be made; nothing was saved\n", changes)
		return nil
	case err != nil:
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) {
			return fmt.Errorf("%w (SQLSTATE %s, %s)", err, pgErr.Code, pgErr.Detail)
		}
		return err
	}
	fmt.Fprintf(stdout, "done: %d change(s) saved\n", changes)
	return nil
}

// txRunner gives the repository savepoints of one outer transaction, which already carries the
// administrator's user id.
type txRunner struct{ tx pgx.Tx }

func (r txRunner) WithUserTx(ctx context.Context, _ string, fn func(pgx.Tx) error) error {
	savepoint, err := r.tx.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = savepoint.Rollback(ctx) }()
	if err := fn(savepoint); err != nil {
		return err
	}
	return savepoint.Commit(ctx)
}
