package dictionary

import (
	"math"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

var (
	codePattern   = regexp.MustCompile(`^[A-Z0-9_]{3,32}$`)
	symbolPattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,31}$`)

	timeRules   = set(TimeRulePreviousYear, TimeRuleCurrent, TimeRuleThreeYearTotal, TimeRuleThreeYearAvg, TimeRuleLastFiveYears)
	sources     = set(SourceCollege, SourceExternal)
	valueTypes  = set(ValueTypeCount, ValueTypeAmount, ValueTypeBoolean, ValueTypeText, ValueTypeDate)
	metricTypes = set(MetricQuantitative, MetricQualitative)
	categories  = set(CategoryUniversity, CategoryAutonomousCollege, CategoryAffiliatedCollegeUG,
		CategoryAffiliatedCollegePG, CategoryOther)
)

func set(values ...string) map[string]bool {
	m := make(map[string]bool, len(values))
	for _, v := range values {
		m[v] = true
	}
	return m
}

// reservedUnits name calculated values, so they can only be derived-only units.
var reservedUnits = set("%", "percent", "percentage", "ratio", "rupees per student")

// ValidCode reports whether code fits attributes, derived values and formulas.
func ValidCode(code string) bool { return codePattern.MatchString(code) }

// ValidSymbol reports whether s can name a formula input.
func ValidSymbol(s string) bool { return symbolPattern.MatchString(s) }

// ValidTimeRule reports whether v is a time rule.
func ValidTimeRule(v string) bool { return timeRules[v] }

// ValidCategory reports whether v is a college category.
func ValidCategory(v string) bool { return categories[v] }

func badRequest(message string) error { return newError(CodeBadRequest, message) }

// text trims *value and requires min to max printable characters; max 0 means no upper bound.
func text(field string, value *string, min, max int) error {
	*value = strings.TrimSpace(*value)
	n := utf8.RuneCountInString(*value)
	if !utf8.ValidString(*value) || n < min || (max > 0 && n > max) {
		return badRequest(field + " is missing or has the wrong length")
	}
	for _, r := range *value {
		if r != '\n' && r != '\r' && r != '\t' && unicode.IsControl(r) {
			return badRequest(field + " contains control characters")
		}
	}
	return nil
}

// optionalText turns a blank value into nil and checks the length of anything else.
func optionalText(field string, value **string, max int) error {
	if *value == nil {
		return nil
	}
	s := **value
	if err := text(field, &s, 0, max); err != nil {
		return err
	}
	if s == "" {
		*value = nil
		return nil
	}
	*value = &s
	return nil
}

func uuidValue(field string, value *string) error {
	*value = strings.ToLower(strings.TrimSpace(*value))
	if !db.IsValidUUID(*value) {
		return badRequest(field + " must be a valid id")
	}
	return nil
}

func optionalUUID(field string, value **string) error {
	if err := optionalText(field, value, 0); err != nil || *value == nil {
		return err
	}
	return uuidValue(field, *value)
}

// int32Value requires a value the integer columns can hold.
func int32Value(field string, value int) error {
	if value < math.MinInt32 || value > math.MaxInt32 {
		return badRequest(field + " is out of range")
	}
	return nil
}

// number requires a finite value in [min, below).
func number(field string, value *float64, min, below float64) error {
	if value != nil && (math.IsNaN(*value) || math.IsInf(*value, 0) || *value < min || *value >= below) {
		return badRequest(field + " is out of range")
	}
	return nil
}

func (in *CollegeProfileInput) validate() error {
	for _, err := range []error{
		text("name", &in.Name, 2, 200),
		optionalText("aishe_code", &in.AisheCode, 20),
		optionalText("address", &in.Address, 500),
		optionalText("category", &in.Category, 0),
	} {
		if err != nil {
			return err
		}
	}
	if in.Category != nil && !categories[*in.Category] {
		return badRequest("category is not a college category")
	}
	return nil
}

func (in *AttributeDefinition) validate() error {
	for _, err := range []error{
		text("name", &in.Name, 2, 200),
		text("definition", &in.Definition, 1, 2000),
		uuidValue("group_id", &in.GroupID),
		uuidValue("unit_id", &in.UnitID),
		optionalText("not_confirmed_reason", &in.NotConfirmedReason, 0),
		text("change_note", &in.ChangeNote, 0, 500),
		number("min_value", in.MinValue, -math.MaxFloat64, math.MaxFloat64),
		number("max_value", in.MaxValue, -math.MaxFloat64, math.MaxFloat64),
	} {
		if err != nil {
			return err
		}
	}
	switch {
	case !valueTypes[in.ValueType]:
		return badRequest("value_type is not valid")
	case !timeRules[in.TimeRule]:
		return badRequest("time_rule is not valid")
	case !sources[in.Source]:
		return badRequest("source is not valid")
	case (in.MinValue != nil || in.MaxValue != nil) && in.ValueType != ValueTypeCount && in.ValueType != ValueTypeAmount:
		return badRequest("min_value and max_value apply to numbers only")
	case in.MinValue != nil && in.MaxValue != nil && *in.MaxValue < *in.MinValue:
		return badRequest("max_value cannot be less than min_value")
	}
	return nil
}

func (in *DerivedDefinition) validate() error {
	for _, err := range []error{
		text("name", &in.Name, 2, 200),
		text("formula_text", &in.FormulaText, 1, 2000),
		uuidValue("unit_id", &in.UnitID),
		optionalText("not_confirmed_reason", &in.NotConfirmedReason, 0),
		text("change_note", &in.ChangeNote, 0, 500),
	} {
		if err != nil {
			return err
		}
	}
	if !timeRules[in.TimeRule] {
		return badRequest("time_rule is not valid")
	}
	return nil
}

// checkSymbol validates the symbol and time rule of one parameter and records the symbol.
func checkSymbol(seen map[string]bool, symbol *string, timeRule string) error {
	*symbol = strings.TrimSpace(*symbol)
	if !symbolPattern.MatchString(*symbol) {
		return badRequest("a symbol must start with a letter and use letters, digits or underscores (at most 32)")
	}
	if seen[*symbol] {
		return newError(CodeDuplicateSymbol, "")
	}
	seen[*symbol] = true
	if !timeRules[timeRule] {
		return badRequest("time_rule is not valid")
	}
	return nil
}

func targets(ids ...*string) int {
	n := 0
	for _, id := range ids {
		if id != nil {
			n++
		}
	}
	return n
}

// validateInputs returns a normalized copy that is never nil.
func validateInputs(inputs []DerivedInputSpec) ([]DerivedInputSpec, error) {
	out := append([]DerivedInputSpec{}, inputs...)
	seen := map[string]bool{}
	for i := range out {
		in := &out[i]
		if err := checkSymbol(seen, &in.Symbol, in.TimeRule); err != nil {
			return nil, err
		}
		if err := optionalUUID("attribute_id", &in.AttributeID); err != nil {
			return nil, err
		}
		if err := optionalUUID("input_derived_id", &in.InputDerivedID); err != nil {
			return nil, err
		}
		if targets(in.AttributeID, in.InputDerivedID) != 1 {
			return nil, badRequest("each input needs exactly one attribute or calculated value")
		}
	}
	return out, nil
}

// validateParameters returns a normalized copy that is never nil.
func validateParameters(parameters []ParameterSpec) ([]ParameterSpec, error) {
	out := append([]ParameterSpec{}, parameters...)
	seen := map[string]bool{}
	for i := range out {
		p := &out[i]
		if err := checkSymbol(seen, &p.Symbol, p.TimeRule); err != nil {
			return nil, err
		}
		for _, err := range []error{
			optionalUUID("attribute_id", &p.AttributeID),
			optionalUUID("derived_value_id", &p.DerivedValueID),
			optionalUUID("score_node_id", &p.ScoreNodeID),
		} {
			if err != nil {
				return nil, err
			}
		}
		if targets(p.AttributeID, p.DerivedValueID, p.ScoreNodeID) != 1 {
			return nil, badRequest("each parameter needs exactly one target")
		}
	}
	return out, nil
}

// validate checks a node on its own; the parent's level is checked against the database.
func (in *NodeInput) validate() error {
	for _, err := range []error{
		optionalUUID("parent_id", &in.ParentID),
		text("code", &in.Code, 1, 32),
		text("title", &in.Title, 1, 0),
		optionalText("metric_type", &in.MetricType, 0),
		optionalText("not_confirmed_reason", &in.NotConfirmedReason, 0),
		number("marks", in.Marks, 0, 999999.995),
		number("weight", in.Weight, 0, 9.99995),
		int32Value("sort_order", in.SortOrder),
	} {
		if err != nil {
			return err
		}
	}
	if in.MetricType != nil && !metricTypes[*in.MetricType] {
		return badRequest("metric_type is not valid")
	}
	switch {
	case in.Level < LevelCriterion || in.Level > LevelMetric,
		(in.Level == LevelCriterion) != (in.ParentID == nil),
		in.Level < LevelMetric && in.Marks == nil,
		in.Level != LevelCriterion && in.Weight != nil,
		in.Level == LevelMetric && in.MetricType == nil:
		return newError(CodeInvalidTree, "")
	}
	return nil
}

// validateMappings returns a normalized copy that is never nil.
func validateMappings(mappings []MappingSpec) ([]MappingSpec, error) {
	out := append([]MappingSpec{}, mappings...)
	seen := map[string]bool{}
	for i := range out {
		m := &out[i]
		for _, err := range []error{
			optionalUUID("attribute_id", &m.AttributeID),
			optionalUUID("derived_value_id", &m.DerivedValueID),
			optionalUUID("node_id", &m.NodeID),
			text("code", &m.Code, 1, 32),
			text("note", &m.Note, 0, 0),
		} {
			if err != nil {
				return nil, err
			}
		}
		if targets(m.AttributeID, m.DerivedValueID) != 1 {
			return nil, badRequest("each mapping needs exactly one attribute or calculated value")
		}
		key := m.Code + "\x00"
		if m.AttributeID != nil {
			key += "a" + *m.AttributeID
		} else {
			key += "d" + *m.DerivedValueID
		}
		if seen[key] {
			return nil, newError(CodeDuplicateMapping, "")
		}
		seen[key] = true
	}
	return out, nil
}

func (in *FormulaDefinition) validate() error {
	for _, err := range []error{
		optionalUUID("node_id", &in.NodeID),
		text("name", &in.Name, 1, 0),
		text("result_label", &in.ResultLabel, 1, 0),
		text("description", &in.Description, 0, 0),
		text("formula_text", &in.FormulaText, 1, 2000),
		optionalText("not_confirmed_reason", &in.NotConfirmedReason, 0),
		text("change_note", &in.ChangeNote, 0, 500),
	} {
		if err != nil {
			return err
		}
	}
	return nil
}
