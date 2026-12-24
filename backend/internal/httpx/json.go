package httpx

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// ErrorBody is the canonical JSON error envelope returned by the AcadIQ API.
type ErrorBody struct {
	Error   string `json:"error"`
	Message string `json:"message"`
}

// WriteJSON serializes payload with the given HTTP status code.
func WriteJSON(w http.ResponseWriter, status int, payload any) {
	data, err := json.Marshal(payload)
	if err != nil {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"error":"internal_error","message":"failed to encode response"}`))
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(data)
}

// WriteError writes a structured JSON error response.
func WriteError(w http.ResponseWriter, status int, code, message string) {
	WriteJSON(w, status, ErrorBody{
		Error:   code,
		Message: message,
	})
}

// WriteRepoError maps PostgreSQL and pool availability errors to safe HTTP responses.
func WriteRepoError(w http.ResponseWriter, err error) {
	if errors.Is(err, db.ErrPoolUnavailable) {
		WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "database connection pool is unavailable")
		return
	}
	if errors.Is(err, db.ErrInvalidContextID) {
		WriteError(w, http.StatusUnauthorized, "unauthorized", "invalid user context")
		return
	}
	if pgHTTP, ok := db.MapPGError(err); ok {
		WriteError(w, pgHTTP.Status, pgHTTP.Code, pgHTTP.Message)
		return
	}
	// The error text can quote stored data, so only its type and SQLSTATE are logged.
	var state interface{ SQLState() string }
	code := ""
	if errors.As(err, &state) {
		code = state.SQLState()
	}
	slog.Error("unexpected repository error",
		"request_id", w.Header().Get("X-Request-Id"), "type", fmt.Sprintf("%T", err), "sqlstate", code)
	WriteError(w, http.StatusInternalServerError, "internal_error", "an unexpected internal error occurred")
}
