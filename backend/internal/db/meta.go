package db

import (
	"context"

	"github.com/jackc/pgx/v5"
)

type requestMetaKey struct{}

type requestMeta struct{ clientIP, requestID string }

// WithRequestMeta carries the client IP and request reference into every transaction run
// with ctx, where the database adds them to the activity log entries it writes.
func WithRequestMeta(ctx context.Context, clientIP, requestID string) context.Context {
	return context.WithValue(ctx, requestMetaKey{}, requestMeta{clientIP, requestID})
}

func setRequestMeta(ctx context.Context, tx pgx.Tx) error {
	meta, ok := ctx.Value(requestMetaKey{}).(requestMeta)
	if !ok {
		return nil
	}
	_, err := tx.Exec(ctx,
		"SELECT set_config('app.client_ip', $1, true), set_config('app.request_id', $2, true)",
		meta.clientIP, meta.requestID)
	return err
}
