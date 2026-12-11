package auth

import (
	"net/http"
	"strings"
)

// SecurityHeaders sets defensive HTTP response headers on all responses and
// disables caching on /api/v1/auth/* endpoints.
func SecurityHeaders() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Referrer-Policy", "no-referrer")
			if strings.HasPrefix(r.URL.Path, "/api/v1/auth/") {
				w.Header().Set("Cache-Control", "no-store")
			}
			next.ServeHTTP(w, r)
		})
	}
}
