package submissions

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// MaxSubmissionBodyBytes caps POST/PATCH /api/v1/submissions payloads at 64 KiB.
const MaxSubmissionBodyBytes int64 = 64 * 1024

const (
	// DefaultListLimit is the default page size for GET /api/v1/submissions.
	DefaultListLimit = 50
	// MaxListLimit is the maximum allowed page size for GET /api/v1/submissions.
	MaxListLimit = 200
)

var (
	elementCodePattern     = regexp.MustCompile(`^[A-Za-z0-9._:/ -]{1,64}$`)
	reportingPeriodPattern = regexp.MustCompile(`^[A-Za-z0-9._/ -]{2,40}$`)
)

// SubmissionRecord represents an institutional submission joined with submitter and verifier profile info.
type SubmissionRecord struct {
	ID                  string     `json:"id"`
	SubmittedBy         string     `json:"submitted_by"`
	SubmittedByName     string     `json:"submitted_by_name"`
	SubmittedByUsername *string    `json:"submitted_by_username,omitempty"`
	VerifiedBy          *string    `json:"verified_by,omitempty"`
	VerifiedByName      *string    `json:"verified_by_name,omitempty"`
	FrameworkCode       string     `json:"framework_code"`
	ElementCode         string     `json:"element_code"`
	MetricLabel         string     `json:"metric_label"`
	MetricValue         string     `json:"metric_value"`
	Unit                string     `json:"unit,omitempty"`
	ReportingPeriod     string     `json:"reporting_period"`
	EvidenceNote        string     `json:"evidence_note,omitempty"`
	ReviewNote          string     `json:"review_note,omitempty"`
	Status              string     `json:"status"`
	VerifiedAt          *time.Time `json:"verified_at,omitempty"`
	CreatedAt           time.Time  `json:"created_at"`
	UpdatedAt           *time.Time `json:"updated_at,omitempty"`
}

// ListFilter defines optional query parameters for GET /api/v1/submissions.
type ListFilter struct {
	Framework string
	Status    string
	Query     string
	Limit     int
	Cursor    string
}

// ListResult holds a page of submissions along with total matching count and optional next cursor.
type ListResult struct {
	Items      []SubmissionRecord
	Total      int
	NextCursor string
}

// ListResponse is the JSON envelope returned by GET /api/v1/submissions.
type ListResponse struct {
	Items      []SubmissionRecord `json:"items"`
	Total      int                `json:"total"`
	NextCursor string             `json:"next_cursor,omitempty"`
}

// FlexibleString accepts either a JSON string or a finite JSON number and stores it as a string.
type FlexibleString string

// UnmarshalJSON decodes a JSON string or finite JSON number while rejecting nulls, booleans, arrays, and objects.
func (f *FlexibleString) UnmarshalJSON(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return errors.New("value must not be null")
	}
	if trimmed[0] == '"' {
		var s string
		if err := json.Unmarshal(trimmed, &s); err != nil {
			return err
		}
		*f = FlexibleString(s)
		return nil
	}
	if (trimmed[0] >= '0' && trimmed[0] <= '9') || trimmed[0] == '-' {
		var num json.Number
		dec := json.NewDecoder(bytes.NewReader(trimmed))
		dec.UseNumber()
		if err := dec.Decode(&num); err != nil {
			return errors.New("invalid numeric metric_value")
		}
		if _, err := num.Float64(); err != nil {
			return errors.New("metric_value number out of range")
		}
		*f = FlexibleString(num.String())
		return nil
	}
	return errors.New("metric_value must be a string or number")
}

// CreateSubmissionRequest is the JSON request body for POST /api/v1/submissions.
type CreateSubmissionRequest struct {
	FrameworkCode   string         `json:"framework_code"`
	Framework       string         `json:"framework,omitempty"`
	ElementCode     string         `json:"element_code"`
	MetricLabel     string         `json:"metric_label"`
	MetricValue     FlexibleString `json:"metric_value"`
	Value           FlexibleString `json:"value,omitempty"`
	Unit            string         `json:"unit,omitempty"`
	ReportingPeriod string         `json:"reporting_period"`
	EvidenceNote    string         `json:"evidence_note,omitempty"`
	Notes           string         `json:"notes,omitempty"`
	Status          string         `json:"status,omitempty"`
}

// ValidatedSubmission holds sanitized, validated fields ready for parameterized SQL insertion.
type ValidatedSubmission struct {
	FrameworkCode   string
	ElementCode     string
	MetricLabel     string
	MetricValue     string
	Unit            string
	ReportingPeriod string
	EvidenceNote    string
	Status          string
}

// UpdateStatusRequest is the JSON request body for PATCH /api/v1/submissions/{id}/status.
type UpdateStatusRequest struct {
	Status     string `json:"status"`
	ReviewNote string `json:"review_note,omitempty"`
	// SeenAt is the updated_at of the entry being judged; required to verify.
	SeenAt *time.Time `json:"seen_at,omitempty"`
}

// UpdateStatusInput holds validated parameters for transitioning a submission's workflow status.
// ActorID and ActorRole come from the token and serve in-memory repositories only.
type UpdateStatusInput struct {
	ID         string
	ActorID    string
	ActorRole  string
	Status     string
	ReviewNote string
	SeenAt     *time.Time
}

// IsValidFrameworkCode checks whether code is a canonical AcadIQ reporting framework.
func IsValidFrameworkCode(code string) bool {
	switch code {
	case "NAAC", "NIRF", "ESG", "AQAR", "IQAC", "GOVERNANCE":
		return true
	default:
		return false
	}
}

// IsValidSubmissionStatus checks whether status is a valid public.submission_status enum value.
func IsValidSubmissionStatus(status string) bool {
	switch status {
	case "draft", "submitted", "verified", "needs_review", "rejected":
		return true
	default:
		return false
	}
}

// IsValidCreateStatus checks whether status is permitted when creating a submission.
func IsValidCreateStatus(status string) bool {
	return status == "draft" || status == "submitted"
}

// IsValidTargetStatus checks whether status is a valid target for PATCH /api/v1/submissions/{id}/status.
func IsValidTargetStatus(status string) bool {
	switch status {
	case "verified", "needs_review", "rejected", "submitted":
		return true
	default:
		return false
	}
}

// DecodeAndValidateCreateRequest strictly decodes and validates a POST /api/v1/submissions payload.
func DecodeAndValidateCreateRequest(raw []byte) (ValidatedSubmission, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return ValidatedSubmission{}, errors.New("request body must be a JSON object")
	}

	var req CreateSubmissionRequest
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	if err := dec.Decode(&req); err != nil {
		return ValidatedSubmission{}, fmt.Errorf("invalid submission payload: %w", err)
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return ValidatedSubmission{}, errors.New("unexpected trailing JSON data")
	}

	rawFramework := req.FrameworkCode
	if strings.TrimSpace(rawFramework) == "" {
		rawFramework = req.Framework
	}
	framework := strings.ToUpper(strings.TrimSpace(rawFramework))
	if !IsValidFrameworkCode(framework) {
		return ValidatedSubmission{}, errors.New("framework_code must be one of NAAC, NIRF, ESG, AQAR, IQAC, GOVERNANCE")
	}

	elementCode := strings.TrimSpace(req.ElementCode)
	if !elementCodePattern.MatchString(elementCode) {
		return ValidatedSubmission{}, errors.New("element_code must be 1-64 safe alphanumeric/delimiter characters")
	}

	metricLabel := strings.TrimSpace(req.MetricLabel)
	if len(metricLabel) == 0 || utf8.RuneCountInString(metricLabel) > 200 || hasControlChars(metricLabel) {
		return ValidatedSubmission{}, errors.New("metric_label must be 1-200 printable characters")
	}

	rawMetricValue := string(req.MetricValue)
	if strings.TrimSpace(rawMetricValue) == "" {
		rawMetricValue = string(req.Value)
	}
	metricValue := strings.TrimSpace(rawMetricValue)
	if len(metricValue) == 0 || utf8.RuneCountInString(metricValue) > 120 || hasControlChars(metricValue) {
		return ValidatedSubmission{}, errors.New("metric_value must be 1-120 printable characters")
	}

	reportingPeriod := strings.TrimSpace(req.ReportingPeriod)
	if !reportingPeriodPattern.MatchString(reportingPeriod) {
		return ValidatedSubmission{}, errors.New("reporting_period must be 2-40 safe characters (e.g. 2025-26)")
	}

	unit := strings.TrimSpace(req.Unit)
	if utf8.RuneCountInString(unit) > 40 || hasControlChars(unit) {
		return ValidatedSubmission{}, errors.New("unit must be <= 40 printable characters")
	}

	rawNote := req.EvidenceNote
	if strings.TrimSpace(rawNote) == "" {
		rawNote = req.Notes
	}
	evidenceNote := strings.TrimSpace(rawNote)
	if utf8.RuneCountInString(evidenceNote) > 2000 || strings.ContainsRune(evidenceNote, '\x00') {
		return ValidatedSubmission{}, errors.New("evidence_note must be <= 2000 valid characters")
	}

	status := strings.ToLower(strings.TrimSpace(req.Status))
	if status == "" {
		status = "submitted"
	}
	if !IsValidCreateStatus(status) {
		return ValidatedSubmission{}, errors.New("status must be draft or submitted")
	}

	return ValidatedSubmission{
		FrameworkCode:   framework,
		ElementCode:     elementCode,
		MetricLabel:     metricLabel,
		MetricValue:     metricValue,
		Unit:            unit,
		ReportingPeriod: reportingPeriod,
		EvidenceNote:    evidenceNote,
		Status:          status,
	}, nil
}

// DecodeAndValidateStatusUpdateRequest strictly decodes and validates a PATCH /api/v1/submissions/{id}/status payload.
func DecodeAndValidateStatusUpdateRequest(raw []byte) (UpdateStatusInput, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return UpdateStatusInput{}, errors.New("request body must be a JSON object")
	}

	var req UpdateStatusRequest
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		return UpdateStatusInput{}, fmt.Errorf("invalid status update payload: %w", err)
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return UpdateStatusInput{}, errors.New("unexpected trailing JSON data")
	}

	status := strings.ToLower(strings.TrimSpace(req.Status))
	if !IsValidTargetStatus(status) {
		return UpdateStatusInput{}, errors.New("status must be one of verified, needs_review, rejected, submitted")
	}

	reviewNote := strings.TrimSpace(req.ReviewNote)
	if utf8.RuneCountInString(reviewNote) > 1000 || hasControlChars(reviewNote) {
		return UpdateStatusInput{}, errors.New("review_note must be <= 1000 printable characters")
	}
	if (status == "needs_review" || status == "rejected") && reviewNote == "" {
		return UpdateStatusInput{}, errors.New("review_note is required when status is needs_review or rejected")
	}

	if status == "verified" && req.SeenAt == nil {
		return UpdateStatusInput{}, errors.New("seen_at is required when status is verified: send the updated_at of the entry")
	}

	return UpdateStatusInput{
		Status:     status,
		ReviewNote: reviewNote,
		SeenAt:     req.SeenAt,
	}, nil
}

func hasControlChars(s string) bool {
	for _, r := range s {
		if r < 0x20 || r == 0x7f || unicode.IsControl(r) {
			return true
		}
	}
	return false
}
