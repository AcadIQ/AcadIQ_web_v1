package ownership

import (
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5/pgconn"
)

// API error codes raised by the ownership database functions and this package.
const (
	CodeInvalidDates         = "invalid_dates"
	CodeInactiveUser         = "inactive_user"
	CodeBadRequest           = "bad_request"
	CodeHandoverFailed       = "handover_failed"
	CodeNoValue              = "no_value"
	CodeForbidden            = "forbidden"
	CodeOwnershipExpired     = "ownership_expired"
	CodeNotFound             = "not_found"
	CodeOverlappingOwnership = "overlapping_ownership"
	CodeValueChanged         = "value_changed"
	// Raised by the Module 2 rules on data_items.
	CodeItemInactive        = "item_inactive"
	CodeItemFrozen          = "item_frozen"
	CodeVerifiedValueLocked = "verified_value_locked"
	CodeUnknownItem         = "unknown_item"
	CodeCalculatedValue     = "calculated_value"
	CodeInvalidValue        = "invalid_value"
	CodeEvidenceRequired    = "evidence_required"
)

// Error is an ownership failure whose code and message are safe to show to the client.
type Error struct {
	Status  int
	Code    string
	Message string
}

func (e *Error) Error() string {
	return e.Code + ": " + e.Message
}

// errorDefinition ties an API code to the single SQLSTATE allowed to raise it.
type errorDefinition struct {
	sqlState       string
	status         int
	defaultMessage string
}

var errorDefinitions = map[string]errorDefinition{
	CodeInvalidDates:         {"P0400", http.StatusBadRequest, "The ownership dates are not valid."},
	CodeInactiveUser:         {"P0400", http.StatusBadRequest, "The selected person cannot own items."},
	CodeBadRequest:           {"P0400", http.StatusBadRequest, "The request is not valid."},
	CodeHandoverFailed:       {"P0400", http.StatusBadRequest, "The hand-over could not be completed. Nothing was changed."},
	CodeNoValue:              {"P0400", http.StatusBadRequest, "There is no value to verify."},
	CodeForbidden:            {"P0403", http.StatusForbidden, "You are not allowed to do this."},
	CodeOwnershipExpired:     {"P0403", http.StatusForbidden, "Your ownership of this item has ended."},
	CodeNotFound:             {"P0404", http.StatusNotFound, "The item was not found."},
	CodeOverlappingOwnership: {"P0409", http.StatusConflict, "Owner and deputy must be different people."},
	CodeValueChanged:         {"P0409", http.StatusConflict, "The value changed after you opened it. Check the new value, then verify it."},
	CodeItemInactive:         {"P0409", http.StatusConflict, "This item is deactivated and takes no new values."},
	CodeItemFrozen:           {"P0409", http.StatusConflict, "This old percentage or ratio item takes no new values."},
	CodeVerifiedValueLocked:  {"P0409", http.StatusConflict, "A verified value cannot be reopened. Save a new value instead."},
	CodeUnknownItem:          {"P0404", http.StatusNotFound, "There is no item with this code. Ask an administrator to add it."},
	CodeCalculatedValue:      {"P0409", http.StatusConflict, "This is a calculated value. Enter the values it is calculated from."},
	CodeInvalidValue:         {"P0400", http.StatusBadRequest, "This value does not fit the attribute's type or range."},
	CodeEvidenceRequired:     {"P0400", http.StatusBadRequest, "Add an evidence note for this value."},
}

// newError builds an Error for a known code; an empty message selects the default text.
func newError(code, message string) *Error {
	def := errorDefinitions[code]
	if message == "" {
		message = def.defaultMessage
	}
	return &Error{Status: def.status, Code: code, Message: message}
}

// AsError extracts a client-safe Error from err. PostgreSQL errors qualify only when their DETAIL
// is a known code raised with the SQLSTATE that belongs to it; everything else must stay internal.
func AsError(err error) (*Error, bool) {
	var apiErr *Error
	if errors.As(err, &apiErr) {
		return apiErr, true
	}
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) {
		return nil, false
	}
	def, known := errorDefinitions[pgErr.Detail]
	if !known || def.sqlState != pgErr.Code {
		return nil, false
	}
	return newError(pgErr.Detail, pgErr.Message), true
}
