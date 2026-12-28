package auth

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5/middleware"
)

const (
	recordDenialTimeout   = 2 * time.Second
	maxDeniedRouteLen     = 300
	maxDeniedRequestIDLen = 128
)

// DenialRecorder stores an audit entry for a refused request.
type DenialRecorder interface {
	RecordDenial(ctx context.Context, userID, route, requestID string) error
}

// RecordDenials audits every 401 and 403 answered by the handlers and middleware inside it.
//
// Position in the chain: directly after Authenticate and before RequirePasswordChanged:
//
//	Authenticate -> RecordDenials -> RequirePasswordChanged -> RequireRole / RequirePermission -> handler
//
// Authenticate passes the claims inward only, so placed outside it this middleware would
// never see them and would record nothing. Placed after any of the gates it would miss the
// refusals of that gate.
//
// Recording happens before the handler chain returns, on a context detached from the
// request and limited to 2 seconds. A failure is logged and never changes the response.
func RecordDenials(recorder DenialRecorder) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		if recorder == nil {
			return next
		}
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			claims, ok := ClaimsFromContext(r.Context())
			if !ok {
				next.ServeHTTP(w, r)
				return
			}

			// The query string is left out on purpose: it can carry personal data.
			route := auditText(r.Method+" "+r.URL.Path, maxDeniedRouteLen)

			// The chi wrapper keeps Flush, Hijack, ReadFrom and Unwrap of the inner writer.
			ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
			next.ServeHTTP(ww, r)
			if status := ww.Status(); status != http.StatusForbidden && status != http.StatusUnauthorized {
				return
			}

			requestID := w.Header().Get("X-Request-Id")
			if requestID == "" {
				requestID = middleware.GetReqID(r.Context())
			}
			requestID = auditText(requestID, maxDeniedRequestIDLen)

			ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), recordDenialTimeout)
			defer cancel()
			if err := recorder.RecordDenial(ctx, claims.UserID, route, requestID); err != nil {
				slog.Default().Warn("failed to record denied access",
					"user_id", claims.UserID, "request_id", requestID, "reason", safeErrorReason(err))
			}
		})
	}
}

// auditText makes request-controlled text storable: valid UTF-8, no control characters
// (PostgreSQL rejects NUL) and at most limit bytes.
func auditText(s string, limit int) string {
	s = strings.Map(func(c rune) rune {
		if c < 0x20 || c == 0x7f {
			return -1
		}
		return c
	}, strings.ToValidUTF8(s, ""))
	if len(s) > limit {
		s = strings.ToValidUTF8(s[:limit], "")
	}
	return s
}
