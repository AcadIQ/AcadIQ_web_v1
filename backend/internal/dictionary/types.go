// Package dictionary is the element registry and data dictionary: common attributes, derived
// values, formats and their framework trees, formulas, units and the college profile.
package dictionary

import "time"

// Time rules.
const (
	TimeRulePreviousYear   = "previous_year"
	TimeRuleCurrent        = "current"
	TimeRuleThreeYearTotal = "3_year_total"
	TimeRuleThreeYearAvg   = "3_year_average"
	TimeRuleLastFiveYears  = "last_5_years"
)

// Attribute sources.
const (
	SourceCollege  = "college"
	SourceExternal = "external"
)

// Attribute value types.
const (
	ValueTypeCount   = "count"
	ValueTypeAmount  = "amount"
	ValueTypeBoolean = "boolean"
	ValueTypeText    = "text"
	ValueTypeDate    = "date"
)

// Framework metric types.
const (
	MetricQuantitative = "quantitative"
	MetricQualitative  = "qualitative"
)

// College categories.
const (
	CategoryUniversity          = "university"
	CategoryAutonomousCollege   = "autonomous_college"
	CategoryAffiliatedCollegeUG = "affiliated_college_ug"
	CategoryAffiliatedCollegePG = "affiliated_college_pg"
	CategoryOther               = "other"
)

// Format version statuses.
const (
	StatusDraft     = "draft"
	StatusPublished = "published"
	StatusRetired   = "retired"
)

// Framework node levels.
const (
	LevelCriterion    = 1
	LevelKeyIndicator = 2
	LevelMetric       = 3
)

// Unit is a unit of measure.
type Unit struct {
	ID          string `json:"id"`
	Code        string `json:"code"`
	DerivedOnly bool   `json:"derived_only"`
	Active      bool   `json:"active"`
}

// Group is an attribute group.
type Group struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	SortOrder int    `json:"sort_order"`
	Active    bool   `json:"active"`
}

// Attribute is a common attribute with its current definition.
type Attribute struct {
	ID        string           `json:"id"`
	Code      string           `json:"code"`
	Active    bool             `json:"active"`
	CreatedAt time.Time        `json:"created_at"`
	UpdatedAt time.Time        `json:"updated_at"`
	Version   AttributeVersion `json:"version"`
	Unit      Unit             `json:"unit"`
	Group     Group            `json:"group"`
}

// AttributeVersion is one immutable definition of an attribute.
type AttributeVersion struct {
	ID                 string    `json:"id"`
	AttributeID        string    `json:"attribute_id"`
	VersionNo          int       `json:"version_no"`
	Name               string    `json:"name"`
	Definition         string    `json:"definition"`
	GroupID            string    `json:"group_id"`
	UnitID             string    `json:"unit_id"`
	UnitCode           string    `json:"unit_code"`
	ValueType          string    `json:"value_type"`
	MinValue           *float64  `json:"min_value"`
	MaxValue           *float64  `json:"max_value"`
	TimeRule           string    `json:"time_rule"`
	Source             string    `json:"source"`
	EvidenceRequired   bool      `json:"evidence_required"`
	NotConfirmedReason *string   `json:"not_confirmed_reason"`
	ChangeNote         string    `json:"change_note"`
	CreatedBy          *string   `json:"created_by"`
	CreatedAt          time.Time `json:"created_at"`
}

// AttributeFilter narrows ListAttributes. Empty fields do not filter.
type AttributeFilter struct {
	Query           string
	GroupID         string
	FormatVersionID string
	OwnerID         string
	Active          *bool
	Cursor          string
	Limit           int
}

// AttributePage is one page of attributes ordered by code.
type AttributePage struct {
	Items      []Attribute `json:"items"`
	Total      int         `json:"total"`
	NextCursor string      `json:"next_cursor,omitempty"`
}

// MappedAttribute is an attribute as one format version names it.
type MappedAttribute struct {
	Attribute Attribute `json:"attribute"`
	Code      string    `json:"code"`
	Node      *Node     `json:"node"`
}

// Format is a reporting format with its versions.
type Format struct {
	ID       string          `json:"id"`
	Code     string          `json:"code"`
	Name     string          `json:"name"`
	Active   bool            `json:"active"`
	Versions []FormatVersion `json:"versions"`
}

// FormatVersion is one edition, category and revision of a format.
type FormatVersion struct {
	ID              string     `json:"id"`
	FormatID        string     `json:"format_id"`
	FormatCode      string     `json:"format_code"`
	FormatName      string     `json:"format_name"`
	Edition         string     `json:"edition"`
	CollegeCategory string     `json:"college_category"`
	Revision        int        `json:"revision"`
	Status          string     `json:"status"`
	IsCurrent       bool       `json:"is_current"`
	CopiedFrom      *string    `json:"copied_from"`
	PublishedAt     *time.Time `json:"published_at"`
	CreatedAt       time.Time  `json:"created_at"`
}

// Node is one entry of a framework tree.
type Node struct {
	ID                 string   `json:"id"`
	FormatVersionID    string   `json:"format_version_id"`
	ParentID           *string  `json:"parent_id"`
	Level              int      `json:"level"`
	Code               string   `json:"code"`
	Title              string   `json:"title"`
	Marks              *float64 `json:"marks"`
	Weight             *float64 `json:"weight"`
	MetricType         *string  `json:"metric_type"`
	SortOrder          int      `json:"sort_order"`
	NotConfirmedReason *string  `json:"not_confirmed_reason"`
	Children           []Node   `json:"children,omitempty"`
}

// Mapping ties an attribute or derived value to a code of a format version.
type Mapping struct {
	ID              string  `json:"id"`
	FormatVersionID string  `json:"format_version_id"`
	AttributeID     *string `json:"attribute_id"`
	DerivedValueID  *string `json:"derived_value_id"`
	NodeID          *string `json:"node_id"`
	Code            string  `json:"code"`
	Note            string  `json:"note"`
}

// DerivedValue is a calculated value with its current definition.
type DerivedValue struct {
	ID        string         `json:"id"`
	Code      string         `json:"code"`
	Active    bool           `json:"active"`
	CreatedAt time.Time      `json:"created_at"`
	UpdatedAt time.Time      `json:"updated_at"`
	Version   DerivedVersion `json:"version"`
}

// DerivedVersion is one immutable definition of a derived value.
type DerivedVersion struct {
	ID                 string         `json:"id"`
	VersionNo          int            `json:"version_no"`
	Name               string         `json:"name"`
	FormulaText        string         `json:"formula_text"`
	UnitID             string         `json:"unit_id"`
	UnitCode           string         `json:"unit_code"`
	TimeRule           string         `json:"time_rule"`
	NotConfirmedReason *string        `json:"not_confirmed_reason"`
	ChangeNote         string         `json:"change_note"`
	CreatedAt          time.Time      `json:"created_at"`
	Inputs             []DerivedInput `json:"inputs"`
}

// DerivedInput is one symbol of a derived value. Code is the code of its target.
type DerivedInput struct {
	Symbol         string  `json:"symbol"`
	AttributeID    *string `json:"attribute_id"`
	InputDerivedID *string `json:"input_derived_id"`
	Code           string  `json:"code"`
	TimeRule       string  `json:"time_rule"`
}

// Formula is a scoring formula of a format version with its current definition.
type Formula struct {
	ID              string         `json:"id"`
	FormatVersionID string         `json:"format_version_id"`
	Code            string         `json:"code"`
	NodeID          *string        `json:"node_id"`
	Active          bool           `json:"active"`
	CreatedAt       time.Time      `json:"created_at"`
	UpdatedAt       time.Time      `json:"updated_at"`
	Version         FormulaVersion `json:"version"`
}

// FormulaVersion is one immutable definition of a formula.
type FormulaVersion struct {
	ID                 string             `json:"id"`
	VersionNo          int                `json:"version_no"`
	Name               string             `json:"name"`
	ResultLabel        string             `json:"result_label"`
	Description        string             `json:"description"`
	FormulaText        string             `json:"formula_text"`
	NotConfirmedReason *string            `json:"not_confirmed_reason"`
	ChangeNote         string             `json:"change_note"`
	CreatedAt          time.Time          `json:"created_at"`
	Parameters         []FormulaParameter `json:"parameters"`
}

// FormulaParameter is one symbol of a formula. Code is the code of its target.
type FormulaParameter struct {
	Symbol         string  `json:"symbol"`
	AttributeID    *string `json:"attribute_id"`
	DerivedValueID *string `json:"derived_value_id"`
	ScoreNodeID    *string `json:"score_node_id"`
	Code           string  `json:"code"`
	TimeRule       string  `json:"time_rule"`
}

// Usage is one place an attribute is used.
type Usage struct {
	Kind        string `json:"kind"`
	ID          string `json:"id"`
	Name        string `json:"name"`
	FormatLabel string `json:"format_label"`
}

// CollegeProfile is the single college record. It is zero until it has been saved once.
type CollegeProfile struct {
	Name      string     `json:"name"`
	AisheCode *string    `json:"aishe_code"`
	Address   *string    `json:"address"`
	Category  *string    `json:"category"`
	UpdatedAt *time.Time `json:"updated_at"`
	UpdatedBy *string    `json:"updated_by"`
}

// CollegeProfileInput is the editable part of the college profile.
type CollegeProfileInput struct {
	Name      string  `json:"name"`
	AisheCode *string `json:"aishe_code"`
	Address   *string `json:"address"`
	Category  *string `json:"category"`
}

// UnitInput is the editable part of a unit.
type UnitInput struct {
	Code        string `json:"code"`
	DerivedOnly bool   `json:"derived_only"`
	Active      bool   `json:"active"`
}

// GroupInput is the editable part of an attribute group.
type GroupInput struct {
	Name      string `json:"name"`
	SortOrder int    `json:"sort_order"`
	Active    bool   `json:"active"`
}

// AttributeDefinition is the "definition" argument of the attribute functions.
type AttributeDefinition struct {
	Name               string   `json:"name"`
	Definition         string   `json:"definition"`
	GroupID            string   `json:"group_id"`
	UnitID             string   `json:"unit_id"`
	ValueType          string   `json:"value_type"`
	MinValue           *float64 `json:"min_value"`
	MaxValue           *float64 `json:"max_value"`
	TimeRule           string   `json:"time_rule"`
	Source             string   `json:"source"`
	EvidenceRequired   bool     `json:"evidence_required"`
	NotConfirmedReason *string  `json:"not_confirmed_reason"`
	ChangeNote         string   `json:"change_note"`
}

// DerivedDefinition is the "definition" argument of dict_save_derived.
type DerivedDefinition struct {
	Name               string  `json:"name"`
	FormulaText        string  `json:"formula_text"`
	UnitID             string  `json:"unit_id"`
	TimeRule           string  `json:"time_rule"`
	NotConfirmedReason *string `json:"not_confirmed_reason"`
	ChangeNote         string  `json:"change_note"`
}

// DerivedInputSpec is one element of the "inputs" argument of dict_save_derived.
type DerivedInputSpec struct {
	Symbol         string  `json:"symbol"`
	AttributeID    *string `json:"attribute_id"`
	InputDerivedID *string `json:"input_derived_id"`
	TimeRule       string  `json:"time_rule"`
}

// FormatInput is the editable part of a format.
type FormatInput struct {
	Code   string `json:"code"`
	Name   string `json:"name"`
	Active bool   `json:"active"`
}

// NodeInput is the "node" argument of dict_save_node.
type NodeInput struct {
	ParentID           *string  `json:"parent_id"`
	Level              int      `json:"level"`
	Code               string   `json:"code"`
	Title              string   `json:"title"`
	Marks              *float64 `json:"marks"`
	Weight             *float64 `json:"weight"`
	MetricType         *string  `json:"metric_type"`
	SortOrder          int      `json:"sort_order"`
	NotConfirmedReason *string  `json:"not_confirmed_reason"`
}

// MappingSpec is one element of the "mappings" argument of dict_save_mappings.
type MappingSpec struct {
	AttributeID    *string `json:"attribute_id"`
	DerivedValueID *string `json:"derived_value_id"`
	NodeID         *string `json:"node_id"`
	Code           string  `json:"code"`
	Note           string  `json:"note"`
}

// FormulaDefinition is the "definition" argument of dict_save_formula.
type FormulaDefinition struct {
	NodeID             *string `json:"node_id"`
	Name               string  `json:"name"`
	ResultLabel        string  `json:"result_label"`
	Description        string  `json:"description"`
	FormulaText        string  `json:"formula_text"`
	NotConfirmedReason *string `json:"not_confirmed_reason"`
	ChangeNote         string  `json:"change_note"`
}

// ParameterSpec is one element of the "parameters" argument of dict_save_formula.
type ParameterSpec struct {
	Symbol         string  `json:"symbol"`
	AttributeID    *string `json:"attribute_id"`
	DerivedValueID *string `json:"derived_value_id"`
	ScoreNodeID    *string `json:"score_node_id"`
	TimeRule       string  `json:"time_rule"`
}
