package admin

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
	"unicode/utf8"
)

// MaxObservationBodyBytes caps POST/PATCH /api/v1/admin/observations payloads at 64 KiB.
const MaxObservationBodyBytes int64 = 64 * 1024

const (
	minObservationTitleRunes = 2
	maxObservationTitleRunes = 160
	maxObservationDescRunes  = 2000
	maxObservationOwningUnit = 160
	maxObservationTagsCount  = 20
	maxObservationTagRunes   = 40
)

// ObservationRecord represents a row in public.executive_observations.
type ObservationRecord struct {
	ID            string     `json:"id"`
	Severity      string     `json:"severity"`
	Title         string     `json:"title"`
	Description   string     `json:"description"`
	FrameworkTags []string   `json:"framework_tags"`
	OwningUnit    string     `json:"owning_unit"`
	Status        string     `json:"status"`
	CreatedBy     *string    `json:"created_by,omitempty"`
	ResolvedBy    *string    `json:"resolved_by,omitempty"`
	ResolvedAt    *time.Time `json:"resolved_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
}

// CreateObservationRequest mirrors the JSON body of POST /api/v1/admin/observations.
type CreateObservationRequest struct {
	Severity      string   `json:"severity"`
	Title         string   `json:"title"`
	Description   string   `json:"description"`
	FrameworkTags []string `json:"framework_tags"`
	OwningUnit    string   `json:"owning_unit"`
	Status        string   `json:"status,omitempty"`
}

// CreateObservationInput holds normalized, validated fields for executive observation creation.
type CreateObservationInput struct {
	Severity      string
	Title         string
	Description   string
	FrameworkTags []string
	OwningUnit    string
	Status        string
}

// UpdateObservationRequest mirrors the JSON body of PATCH /api/v1/admin/observations/{id}.
type UpdateObservationRequest struct {
	Severity      *string   `json:"severity,omitempty"`
	Title         *string   `json:"title,omitempty"`
	Description   *string   `json:"description,omitempty"`
	FrameworkTags *[]string `json:"framework_tags,omitempty"`
	OwningUnit    *string   `json:"owning_unit,omitempty"`
	Status        *string   `json:"status,omitempty"`
}

// UpdateObservationPatch holds validated partial updates for public.executive_observations.
type UpdateObservationPatch struct {
	Severity      *string
	Title         *string
	Description   *string
	FrameworkTags *[]string
	OwningUnit    *string
	Status        *string
}

// IsValidObservationSeverity checks whether severity matches public.observation_severity.
func IsValidObservationSeverity(severity string) bool {
	switch severity {
	case "critical", "warning", "info":
		return true
	default:
		return false
	}
}

// IsValidObservationStatus checks whether status matches public.observation_status.
func IsValidObservationStatus(status string) bool {
	switch status {
	case "open", "acknowledged", "resolved":
		return true
	default:
		return false
	}
}

// DecodeAndValidateCreateObservationRequest strictly decodes and validates POST /api/v1/admin/observations JSON.
func DecodeAndValidateCreateObservationRequest(raw []byte) (CreateObservationInput, error) {
	var req CreateObservationRequest
	if err := decodeStrictJSONObject(raw, &req); err != nil {
		return CreateObservationInput{}, err
	}

	severity := strings.ToLower(strings.TrimSpace(req.Severity))
	if !IsValidObservationSeverity(severity) {
		return CreateObservationInput{}, errors.New("severity must be one of critical, warning, info")
	}

	title, err := validateObservationTitle(req.Title)
	if err != nil {
		return CreateObservationInput{}, err
	}

	description, err := validateObservationDescription(req.Description)
	if err != nil {
		return CreateObservationInput{}, err
	}

	tags, err := validateFrameworkTags(req.FrameworkTags)
	if err != nil {
		return CreateObservationInput{}, err
	}

	owningUnit, err := validateOwningUnit(req.OwningUnit)
	if err != nil {
		return CreateObservationInput{}, err
	}

	status := strings.ToLower(strings.TrimSpace(req.Status))
	if status == "" {
		status = "open"
	} else if !IsValidObservationStatus(status) {
		return CreateObservationInput{}, errors.New("status must be one of open, acknowledged, resolved")
	}

	return CreateObservationInput{
		Severity:      severity,
		Title:         title,
		Description:   description,
		FrameworkTags: tags,
		OwningUnit:    owningUnit,
		Status:        status,
	}, nil
}

// DecodeAndValidateUpdateObservationRequest strictly decodes and validates PATCH /api/v1/admin/observations/{id} JSON.
func DecodeAndValidateUpdateObservationRequest(raw []byte) (UpdateObservationPatch, error) {
	var req UpdateObservationRequest
	if err := decodeStrictJSONObject(raw, &req); err != nil {
		return UpdateObservationPatch{}, err
	}

	var rawFields map[string]json.RawMessage
	if err := json.Unmarshal(bytes.TrimSpace(raw), &rawFields); err != nil {
		return UpdateObservationPatch{}, fmt.Errorf("invalid JSON payload: %w", err)
	}
	for k, v := range rawFields {
		if bytes.Equal(bytes.TrimSpace(v), []byte("null")) {
			return UpdateObservationPatch{}, fmt.Errorf("field %q must not be null", k)
		}
	}

	if req.Severity == nil &&
		req.Title == nil &&
		req.Description == nil &&
		req.FrameworkTags == nil &&
		req.OwningUnit == nil &&
		req.Status == nil {
		return UpdateObservationPatch{}, errors.New("at least one of severity, title, description, framework_tags, owning_unit, or status must be provided")
	}

	var patch UpdateObservationPatch
	if req.Severity != nil {
		sev := strings.ToLower(strings.TrimSpace(*req.Severity))
		if !IsValidObservationSeverity(sev) {
			return UpdateObservationPatch{}, errors.New("severity must be one of critical, warning, info")
		}
		patch.Severity = &sev
	}
	if req.Title != nil {
		title, err := validateObservationTitle(*req.Title)
		if err != nil {
			return UpdateObservationPatch{}, err
		}
		patch.Title = &title
	}
	if req.Description != nil {
		desc, err := validateObservationDescription(*req.Description)
		if err != nil {
			return UpdateObservationPatch{}, err
		}
		patch.Description = &desc
	}
	if req.FrameworkTags != nil {
		tags, err := validateFrameworkTags(*req.FrameworkTags)
		if err != nil {
			return UpdateObservationPatch{}, err
		}
		patch.FrameworkTags = &tags
	}
	if req.OwningUnit != nil {
		unit, err := validateOwningUnit(*req.OwningUnit)
		if err != nil {
			return UpdateObservationPatch{}, err
		}
		patch.OwningUnit = &unit
	}
	if req.Status != nil {
		status := strings.ToLower(strings.TrimSpace(*req.Status))
		if !IsValidObservationStatus(status) {
			return UpdateObservationPatch{}, errors.New("status must be one of open, acknowledged, resolved")
		}
		patch.Status = &status
	}

	return patch, nil
}

func decodeStrictJSONObject(raw []byte, dst any) error {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return errors.New("request body must be a JSON object")
	}

	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return fmt.Errorf("invalid JSON payload: %w", err)
	}

	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return errors.New("unexpected trailing JSON data")
	}
	return nil
}

func validateObservationTitle(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	n := utf8.RuneCountInString(trimmed)
	if n < minObservationTitleRunes || n > maxObservationTitleRunes {
		return "", errors.New("title must be between 2 and 160 characters")
	}
	if hasControlChars(trimmed, false) {
		return "", errors.New("title must not contain control characters")
	}
	return trimmed, nil
}

func validateObservationDescription(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if utf8.RuneCountInString(trimmed) > maxObservationDescRunes {
		return "", errors.New("description must be <= 2000 characters")
	}
	if hasControlChars(trimmed, true) {
		return "", errors.New("description contains invalid control characters")
	}
	return trimmed, nil
}

func validateFrameworkTags(raw []string) ([]string, error) {
	if len(raw) > maxObservationTagsCount {
		return nil, fmt.Errorf("framework_tags must contain at most %d entries", maxObservationTagsCount)
	}
	out := make([]string, 0, len(raw))
	seen := make(map[string]struct{}, len(raw))
	for _, t := range raw {
		trimmed := strings.TrimSpace(t)
		if trimmed == "" {
			continue
		}
		if utf8.RuneCountInString(trimmed) > maxObservationTagRunes || hasControlChars(trimmed, false) {
			return nil, fmt.Errorf("each framework_tag must be <= %d printable characters", maxObservationTagRunes)
		}
		if _, dup := seen[trimmed]; !dup {
			seen[trimmed] = struct{}{}
			out = append(out, trimmed)
		}
	}
	return out, nil
}

func validateOwningUnit(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if utf8.RuneCountInString(trimmed) > maxObservationOwningUnit || hasControlChars(trimmed, false) {
		return "", fmt.Errorf("owning_unit must be <= %d printable characters", maxObservationOwningUnit)
	}
	return trimmed, nil
}

func hasControlChars(s string, allowWhitespaceControls bool) bool {
	for _, r := range s {
		if r == 0x7f || r < 0x20 {
			if allowWhitespaceControls && (r == '\n' || r == '\r' || r == '\t') {
				continue
			}
			return true
		}
	}
	return false
}
