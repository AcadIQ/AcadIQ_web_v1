package ownership

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/users"
)

const (
	// MaxBodyBytes caps ownership and workspace request bodies at 64 KiB.
	MaxBodyBytes int64 = 64 * 1024

	maxAssignItems       = 200
	maxValueLength       = 500
	maxEvidenceLength    = 2000
	recentSignInsLimit   = 10
	dateLayout           = "2006-01-02"
	earliestAllowedYear  = 1900
	malformedBodyMessage = "request body must be a single valid JSON object with only the documented fields"
)

// Item mirrors one row of public.v_ownership_items. Dates are YYYY-MM-DD.
type Item struct {
	ID           string     `json:"id"`
	Code         string     `json:"code"`
	Title        string     `json:"title"`
	Framework    string     `json:"framework"`
	Unit         string     `json:"unit"`
	OwnerID      *string    `json:"owner_id"`
	OwnerName    *string    `json:"owner_name"`
	DeputyID     *string    `json:"deputy_id"`
	DeputyName   *string    `json:"deputy_name"`
	StartDate    *string    `json:"start_date"`
	EndDate      *string    `json:"end_date"`
	OpenTasks    int        `json:"open_tasks"`
	ValueText    string     `json:"value_text"`
	EvidenceNote string     `json:"evidence_note"`
	Status       string     `json:"status"`
	Verified     bool       `json:"verified"`
	LastEditedBy *string    `json:"last_edited_by"`
	LastEditedAt *time.Time `json:"last_edited_at"`
}

// Person is a selectable or currently assigned account on the ownership screen.
type Person struct {
	ID       string `json:"id"`
	FullName string `json:"full_name"`
	Email    string `json:"email"`
	Role     string `json:"role"`
	Active   bool   `json:"active"`
}

// OwnershipList is the response of GET /api/v1/admin/ownership.
type OwnershipList struct {
	Items  []Item   `json:"items"`
	People []Person `json:"people"`
}

// AssignInput holds a validated assignment. A nil person ends that kind of ownership now.
type AssignInput struct {
	ItemIDs   []string
	OwnerID   *string
	DeputyID  *string
	StartDate *string
	EndDate   *string
}

// AssignResponse is the response of POST /api/v1/admin/ownership/assign.
type AssignResponse struct {
	UpdatedCount int `json:"updated_count"`
}

// HandoverPreview is the response of POST /api/v1/admin/handover/preview.
type HandoverPreview struct {
	LeavingUserID     string `json:"leaving_user_id"`
	LeavingUserName   string `json:"leaving_user_name"`
	SuccessorUserID   string `json:"successor_user_id"`
	SuccessorUserName string `json:"successor_user_name"`
	Items             []Item `json:"items"`
	TotalItems        int    `json:"total_items"`
	TotalOpenTasks    int    `json:"total_open_tasks"`
}

// HandoverResponse is the response of POST /api/v1/admin/handover/execute.
type HandoverResponse struct {
	MovedItems int `json:"moved_items"`
}

// ItemResponse wraps a single item.
type ItemResponse struct {
	Item Item `json:"item"`
}

// ItemsResponse is the response of GET /api/v1/workspace/items.
type ItemsResponse struct {
	Items []Item `json:"items"`
}

// UserDetailResponse is returned by GET /api/v1/admin/users/{id} and GET /api/v1/profile/me.
type UserDetailResponse struct {
	User          users.UserRecord    `json:"user"`
	OwnedItems    []Item              `json:"owned_items"`
	RecentSignIns []users.SignInEvent `json:"recent_sign_ins"`
}

// nullableString tells an explicit JSON null apart from a missing key, because null ends ownership.
type nullableString struct {
	present bool
	value   *string
}

func (n *nullableString) UnmarshalJSON(data []byte) error {
	n.present = true
	n.value = nil
	return json.Unmarshal(data, &n.value)
}

func decodeAssignRequest(raw []byte) (AssignInput, error) {
	var req struct {
		ItemIDs   []string       `json:"item_ids"`
		OwnerID   nullableString `json:"owner_id"`
		DeputyID  nullableString `json:"deputy_id"`
		StartDate *string        `json:"start_date"`
		EndDate   *string        `json:"end_date"`
	}
	if err := decodeStrictObject(raw, &req); err != nil {
		return AssignInput{}, err
	}

	itemIDs := make([]string, 0, len(req.ItemIDs))
	seen := make(map[string]struct{}, len(req.ItemIDs))
	for _, rawID := range req.ItemIDs {
		id, ok := normalizeUUID(rawID)
		if !ok {
			return AssignInput{}, newError(CodeBadRequest, "item_ids must contain valid item ids")
		}
		if _, duplicate := seen[id]; duplicate {
			continue
		}
		seen[id] = struct{}{}
		itemIDs = append(itemIDs, id)
	}
	if len(itemIDs) == 0 || len(itemIDs) > maxAssignItems {
		return AssignInput{}, newError(CodeBadRequest, "item_ids must contain between 1 and 200 items")
	}

	ownerID, err := personID("owner_id", req.OwnerID)
	if err != nil {
		return AssignInput{}, err
	}
	deputyID, err := personID("deputy_id", req.DeputyID)
	if err != nil {
		return AssignInput{}, err
	}
	if ownerID != nil && deputyID != nil && *ownerID == *deputyID {
		return AssignInput{}, newError(CodeOverlappingOwnership, "")
	}

	startDate, err := optionalDate("start_date", req.StartDate)
	if err != nil {
		return AssignInput{}, err
	}
	endDate, err := optionalDate("end_date", req.EndDate)
	if err != nil {
		return AssignInput{}, err
	}
	if startDate == nil && (ownerID != nil || deputyID != nil) {
		return AssignInput{}, newError(CodeInvalidDates, "start_date is required when a person is assigned")
	}
	// Both dates are zero-padded YYYY-MM-DD, so string order is date order.
	if startDate != nil && endDate != nil && *endDate < *startDate {
		return AssignInput{}, newError(CodeInvalidDates, "end_date cannot be before start_date")
	}

	return AssignInput{
		ItemIDs:   itemIDs,
		OwnerID:   ownerID,
		DeputyID:  deputyID,
		StartDate: startDate,
		EndDate:   endDate,
	}, nil
}

func decodeHandoverRequest(raw []byte) (fromID, toID string, err error) {
	var req struct {
		FromUserID string `json:"from_user_id"`
		ToUserID   string `json:"to_user_id"`
	}
	if err := decodeStrictObject(raw, &req); err != nil {
		return "", "", err
	}
	fromID, ok := normalizeUUID(req.FromUserID)
	if !ok {
		return "", "", newError(CodeBadRequest, "from_user_id must be a valid user id")
	}
	toID, ok = normalizeUUID(req.ToUserID)
	if !ok {
		return "", "", newError(CodeBadRequest, "to_user_id must be a valid user id")
	}
	if fromID == toID {
		return "", "", newError(CodeHandoverFailed, "The successor must be a different person.")
	}
	return fromID, toID, nil
}

func decodeSaveValueRequest(raw []byte) (value, evidence string, err error) {
	var req struct {
		ValueText    string `json:"value_text"`
		EvidenceNote string `json:"evidence_note"`
	}
	if err := decodeStrictObject(raw, &req); err != nil {
		return "", "", err
	}
	value = strings.TrimSpace(req.ValueText)
	if n := utf8.RuneCountInString(value); n < 1 || n > maxValueLength || hasControlChars(value, false) {
		return "", "", newError(CodeBadRequest, "value_text must be 1-500 printable characters")
	}
	evidence = strings.TrimSpace(req.EvidenceNote)
	if utf8.RuneCountInString(evidence) > maxEvidenceLength || hasControlChars(evidence, true) {
		return "", "", newError(CodeBadRequest, "evidence_note must be at most 2000 valid characters")
	}
	return value, evidence, nil
}

// decodeVerifyRequest reads the last_edited_at of the value the verifier was looking at.
func decodeVerifyRequest(raw []byte) (time.Time, error) {
	var req struct {
		SeenAt *time.Time `json:"seen_at"`
	}
	if err := decodeStrictObject(raw, &req); err != nil {
		return time.Time{}, err
	}
	if req.SeenAt == nil {
		return time.Time{}, newError(CodeBadRequest, "seen_at must be the last_edited_at of the value being verified")
	}
	return *req.SeenAt, nil
}

func decodeStrictObject(raw []byte, dst any) error {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return newError(CodeBadRequest, malformedBodyMessage)
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return newError(CodeBadRequest, malformedBodyMessage)
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return newError(CodeBadRequest, malformedBodyMessage)
	}
	return nil
}

func normalizeUUID(raw string) (string, bool) {
	id := strings.ToLower(strings.TrimSpace(raw))
	return id, db.IsValidUUID(id)
}

func personID(field string, raw nullableString) (*string, error) {
	if !raw.present {
		return nil, newError(CodeBadRequest, field+" is required; send null for nobody")
	}
	if raw.value == nil {
		return nil, nil
	}
	id, ok := normalizeUUID(*raw.value)
	if !ok {
		return nil, newError(CodeBadRequest, field+" must be a valid user id or null")
	}
	return &id, nil
}

// optionalDate validates a YYYY-MM-DD date; missing, null and empty all mean "no date".
func optionalDate(field string, raw *string) (*string, error) {
	if raw == nil {
		return nil, nil
	}
	trimmed := strings.TrimSpace(*raw)
	if trimmed == "" {
		return nil, nil
	}
	parsed, err := time.Parse(dateLayout, trimmed)
	if err != nil || parsed.Year() < earliestAllowedYear {
		return nil, newError(CodeInvalidDates, field+" must be a valid date in the form YYYY-MM-DD")
	}
	return &trimmed, nil
}

func hasControlChars(s string, allowLineBreaks bool) bool {
	for _, r := range s {
		if allowLineBreaks && (r == '\n' || r == '\r' || r == '\t') {
			continue
		}
		if unicode.IsControl(r) {
			return true
		}
	}
	return false
}
