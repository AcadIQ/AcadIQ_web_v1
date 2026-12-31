package dictionary

import (
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5/pgconn"
)

// API error codes of the dictionary and its database functions.
const (
	CodeBadRequest          = "bad_request"
	CodeInvalidCode         = "invalid_code"
	CodeUnitNotAllowed      = "unit_not_allowed"
	CodeUnknownParameter    = "unknown_parameter"
	CodeInactiveParameter   = "inactive_parameter"
	CodeDuplicateSymbol     = "duplicate_symbol"
	CodeCircularDependency  = "circular_dependency"
	CodeInvalidTree         = "invalid_tree"
	CodeForbidden           = "forbidden"
	CodeNotFound            = "not_found"
	CodeDuplicateCode       = "duplicate_code"
	CodeCodeLocked          = "code_locked"
	CodeVersionConflict     = "version_conflict"
	CodeFormatVersionLocked = "format_version_locked"
	CodeDeleteNotAllowed    = "delete_not_allowed"
	CodeDuplicateMapping    = "duplicate_mapping"
	CodeItemAlreadyLinked   = "item_already_linked"
	CodeItemInactive        = "item_inactive"
	CodeItemFrozen          = "item_frozen"
	CodeVerifiedValueLocked = "verified_value_locked"
	CodeUnknownItem         = "unknown_item"
	CodeUnitLocked          = "unit_locked"
	CodeUnitMismatch        = "unit_mismatch"
	CodeInvalidValue        = "invalid_value"
	CodeEvidenceRequired    = "evidence_required"
	CodeCalculatedValue     = "calculated_value"
	CodeValuesDoNotFit      = "values_do_not_fit"
)

// Error is a dictionary failure whose code and message are safe to show to the client.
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
	CodeBadRequest:          {"P0400", http.StatusBadRequest, "The request is not valid."},
	CodeInvalidCode:         {"P0400", http.StatusBadRequest, "Use 3 to 32 capital letters, digits or underscores."},
	CodeUnitNotAllowed:      {"P0400", http.StatusBadRequest, "This unit is only for calculated values, or is switched off."},
	CodeUnknownParameter:    {"P0400", http.StatusBadRequest, "A parameter does not match any attribute or calculated value."},
	CodeInactiveParameter:   {"P0400", http.StatusBadRequest, "A parameter uses something that is deactivated."},
	CodeDuplicateSymbol:     {"P0400", http.StatusBadRequest, "Each symbol can be used only once."},
	CodeCircularDependency:  {"P0400", http.StatusBadRequest, "These calculated values depend on each other."},
	CodeInvalidTree:         {"P0400", http.StatusBadRequest, "This entry does not fit at this level of the framework."},
	CodeForbidden:           {"P0403", http.StatusForbidden, "Only an administrator can do this."},
	CodeNotFound:            {"P0404", http.StatusNotFound, "That record was not found."},
	CodeDuplicateCode:       {"P0409", http.StatusConflict, "This code is already used."},
	CodeCodeLocked:          {"P0409", http.StatusConflict, "Values exist for this code, so it cannot change."},
	CodeVersionConflict:     {"P0409", http.StatusConflict, "Someone else changed this. Reload and try again."},
	CodeFormatVersionLocked: {"P0409", http.StatusConflict, "This version is published. Copy it to make changes."},
	CodeDeleteNotAllowed:    {"P0409", http.StatusConflict, "This cannot be deleted. Deactivate it instead."},
	CodeDuplicateMapping:    {"P0409", http.StatusConflict, "This code is already mapped to that attribute."},
	CodeItemAlreadyLinked:   {"P0409", http.StatusConflict, "That attribute already has an item with owners or values."},
	CodeItemInactive:        {"P0409", http.StatusConflict, "This item is deactivated and takes no new values."},
	CodeItemFrozen:          {"P0409", http.StatusConflict, "This old percentage or ratio item takes no new values."},
	CodeVerifiedValueLocked: {"P0409", http.StatusConflict, "A verified value cannot be reopened. Save a new value instead."},
	CodeUnitLocked:          {"P0409", http.StatusConflict, "Values exist, so the unit and type cannot change."},
	CodeUnitMismatch:        {"P0409", http.StatusConflict, "This item's values use a different unit from the attribute."},
	CodeInvalidValue:        {"P0400", http.StatusBadRequest, "This value does not fit the attribute's type or range."},
	CodeEvidenceRequired:    {"P0400", http.StatusBadRequest, "Add an evidence note for this value."},
	CodeCalculatedValue:     {"P0409", http.StatusConflict, "This is a calculated value. Enter the values it is calculated from."},
	CodeValuesDoNotFit:      {"P0409", http.StatusConflict, "Some values on this item do not fit the attribute. Correct or reject them first."},
	CodeUnknownItem:         {"P0404", http.StatusNotFound, "There is no item with this code. Ask an administrator to add it."},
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
