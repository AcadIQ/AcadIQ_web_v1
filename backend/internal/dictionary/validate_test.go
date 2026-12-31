package dictionary

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

const uid = "0f0f0f0f-0000-4000-8000-000000000001"

func str(s string) *string   { return &s }
func num(f float64) *float64 { return &f }

func codeOf(err error) string {
	if err == nil {
		return ""
	}
	if e, ok := AsError(err); ok {
		return e.Code
	}
	return "internal: " + err.Error()
}

func TestValidCodeAndSymbol(t *testing.T) {
	for code, want := range map[string]bool{
		"ABC": true, "FAC_PHD_2": true, strings.Repeat("A", 32): true,
		"AB": false, strings.Repeat("A", 33): false, "abc": false, "A B C": false, "AB-C": false, "": false,
		"ABC\n": false,
	} {
		if ValidCode(code) != want {
			t.Errorf("ValidCode(%q) = %v", code, !want)
		}
	}
	for s, want := range map[string]bool{"a": true, "A_1": true, "1a": false, "_a": false, "": false, strings.Repeat("a", 33): false} {
		if ValidSymbol(s) != want {
			t.Errorf("ValidSymbol(%q) = %v", s, !want)
		}
	}
}

func definition() AttributeDefinition {
	return AttributeDefinition{Name: "Students", Definition: "Number of students.", GroupID: uid, UnitID: uid,
		ValueType: ValueTypeCount, TimeRule: TimeRuleCurrent, Source: SourceCollege}
}

func TestAttributeDefinitionValidate(t *testing.T) {
	cases := map[string]func(*AttributeDefinition){
		"short name":    func(d *AttributeDefinition) { d.Name = " a " },
		"long name":     func(d *AttributeDefinition) { d.Name = strings.Repeat("a", 201) },
		"no definition": func(d *AttributeDefinition) { d.Definition = "  " },
		"long note":     func(d *AttributeDefinition) { d.ChangeNote = strings.Repeat("a", 501) },
		"NUL":           func(d *AttributeDefinition) { d.Name = "ab\x00c" },
		"no group":      func(d *AttributeDefinition) { d.GroupID = "" },
		"bad unit":      func(d *AttributeDefinition) { d.UnitID = "count" },
		"value type":    func(d *AttributeDefinition) { d.ValueType = "percent" },
		"time rule":     func(d *AttributeDefinition) { d.TimeRule = "yearly" },
		"source":        func(d *AttributeDefinition) { d.Source = "" },
		"max below min": func(d *AttributeDefinition) { d.MinValue, d.MaxValue = num(2), num(1) },
		"range on text": func(d *AttributeDefinition) { d.ValueType, d.MinValue = ValueTypeText, num(1) },
	}
	for name, change := range cases {
		d := definition()
		change(&d)
		if got := codeOf(d.validate()); got != CodeBadRequest {
			t.Errorf("%s: %q, want bad_request", name, got)
		}
	}
	d := definition()
	d.Name, d.NotConfirmedReason = "  Students  ", str("   ")
	d.MinValue, d.MaxValue = num(0), num(0)
	if err := d.validate(); err != nil || d.Name != "Students" || d.NotConfirmedReason != nil {
		t.Errorf("%v %+v", err, d)
	}
}

func TestNodeValidate(t *testing.T) {
	ok := NodeInput{Level: 1, Code: "TLR", Title: "Teaching", Marks: num(100), Weight: num(0.3)}
	if err := ok.validate(); err != nil {
		t.Fatal(err)
	}
	metric := NodeInput{ParentID: str(uid), Level: 3, Code: "1.1.1", Title: "x", MetricType: str(MetricQualitative)}
	if err := metric.validate(); err != nil {
		t.Fatalf("a metric needs no marks: %v", err)
	}
	for name, in := range map[string]NodeInput{
		"level 0":             {Level: 0, Code: "a", Title: "t", Marks: num(1)},
		"level 4":             {ParentID: str(uid), Level: 4, Code: "a", Title: "t"},
		"root with parent":    {ParentID: str(uid), Level: 1, Code: "a", Title: "t", Marks: num(1)},
		"child without":       {Level: 2, Code: "a", Title: "t", Marks: num(1)},
		"level 1 no marks":    {Level: 1, Code: "a", Title: "t"},
		"level 2 no marks":    {ParentID: str(uid), Level: 2, Code: "a", Title: "t"},
		"weight below level1": {ParentID: str(uid), Level: 2, Code: "a", Title: "t", Marks: num(1), Weight: num(1)},
		"metric no type":      {ParentID: str(uid), Level: 3, Code: "a", Title: "t"},
	} {
		if got := codeOf(in.validate()); got != CodeInvalidTree {
			t.Errorf("%s: %q, want invalid_tree", name, got)
		}
	}
	for name, in := range map[string]NodeInput{
		"negative marks": {Level: 1, Code: "a", Title: "t", Marks: num(-1)},
		"no title":       {Level: 1, Code: "a", Marks: num(1)},
		"long code":      {Level: 1, Code: strings.Repeat("a", 33), Title: "t", Marks: num(1)},
	} {
		if got := codeOf(in.validate()); got != CodeBadRequest {
			t.Errorf("%s: %q, want bad_request", name, got)
		}
	}
}

func TestParameterLists(t *testing.T) {
	a := func(symbol string) DerivedInputSpec {
		return DerivedInputSpec{Symbol: symbol, AttributeID: str(uid), TimeRule: TimeRuleCurrent}
	}
	if out, err := validateInputs(nil); err != nil || out == nil {
		t.Errorf("nil inputs must become an empty list: %v %v", out, err)
	}
	if _, err := validateInputs([]DerivedInputSpec{a("x"), a(" x ")}); codeOf(err) != CodeDuplicateSymbol {
		t.Errorf("duplicate symbol: %v", err)
	}
	both := a("x")
	both.InputDerivedID = str(uid)
	none := a("x")
	none.AttributeID = str("")
	for _, in := range []DerivedInputSpec{both, none, a("1x"), {Symbol: "x", AttributeID: str(uid)}} {
		if _, err := validateInputs([]DerivedInputSpec{in}); codeOf(err) != CodeBadRequest {
			t.Errorf("%+v: %v", in, err)
		}
	}
	p := ParameterSpec{Symbol: "x", ScoreNodeID: str(uid), TimeRule: TimeRuleCurrent}
	if _, err := validateParameters([]ParameterSpec{p}); err != nil {
		t.Error(err)
	}
	if _, err := validateParameters([]ParameterSpec{p, p}); codeOf(err) != CodeDuplicateSymbol {
		t.Errorf("duplicate symbol: %v", err)
	}
	p.DerivedValueID = str(uid)
	if _, err := validateParameters([]ParameterSpec{p}); codeOf(err) != CodeBadRequest {
		t.Errorf("two targets: %v", err)
	}
}

func TestMappingList(t *testing.T) {
	m := MappingSpec{AttributeID: str(uid), Code: "1.1"}
	other := MappingSpec{DerivedValueID: str(uid), Code: "1.1"}
	if _, err := validateMappings([]MappingSpec{m, other}); err != nil {
		t.Error(err)
	}
	if _, err := validateMappings([]MappingSpec{m, m}); codeOf(err) != CodeDuplicateMapping {
		t.Errorf("duplicate: %v", err)
	}
	for _, bad := range []MappingSpec{{Code: "a"}, {AttributeID: str(uid), DerivedValueID: str(uid), Code: "a"}, {AttributeID: str(uid)}} {
		if _, err := validateMappings([]MappingSpec{bad}); codeOf(err) != CodeBadRequest {
			t.Errorf("%+v: %v", bad, err)
		}
	}
}

func TestHasCycle(t *testing.T) {
	for _, c := range []struct {
		graph map[string][]string
		want  bool
	}{
		{nil, false},
		{map[string][]string{"a": {"b", "c"}, "b": {"d"}, "c": {"d"}}, false},
		{map[string][]string{"a": {"a"}}, true},
		{map[string][]string{"a": {"b"}, "b": {"c"}, "c": {"a"}}, true},
		{map[string][]string{"x": {"a"}, "a": {"b"}, "b": {"a"}}, true},
	} {
		if got := hasCycle(c.graph); got != c.want {
			t.Errorf("%v = %v", c.graph, got)
		}
	}
}

// The table of contract section 7, written out by hand.
func TestAsErrorMatchesContract(t *testing.T) {
	want := map[string]struct {
		state  string
		status int
		msg    string
	}{
		"bad_request":           {"P0400", 400, "The request is not valid."},
		"invalid_code":          {"P0400", 400, "Use 3 to 32 capital letters, digits or underscores."},
		"unit_not_allowed":      {"P0400", 400, "This unit is only for calculated values, or is switched off."},
		"unknown_parameter":     {"P0400", 400, "A parameter does not match any attribute or calculated value."},
		"inactive_parameter":    {"P0400", 400, "A parameter uses something that is deactivated."},
		"duplicate_symbol":      {"P0400", 400, "Each symbol can be used only once."},
		"circular_dependency":   {"P0400", 400, "These calculated values depend on each other."},
		"invalid_tree":          {"P0400", 400, "This entry does not fit at this level of the framework."},
		"forbidden":             {"P0403", 403, "Only an administrator can do this."},
		"not_found":             {"P0404", 404, "That record was not found."},
		"duplicate_code":        {"P0409", 409, "This code is already used."},
		"code_locked":           {"P0409", 409, "Values exist for this code, so it cannot change."},
		"version_conflict":      {"P0409", 409, "Someone else changed this. Reload and try again."},
		"format_version_locked": {"P0409", 409, "This version is published. Copy it to make changes."},
		"delete_not_allowed":    {"P0409", 409, "This cannot be deleted. Deactivate it instead."},
		"duplicate_mapping":     {"P0409", 409, "This code is already mapped to that attribute."},
		"item_already_linked":   {"P0409", 409, "That attribute already has an item with owners or values."},
		"item_inactive":         {"P0409", 409, "This item is deactivated and takes no new values."},
		"item_frozen":           {"P0409", 409, "This old percentage or ratio item takes no new values."},
		"verified_value_locked": {"P0409", 409, "A verified value cannot be reopened. Save a new value instead."},
		"unit_locked":           {"P0409", 409, "Values exist, so the unit and type cannot change."},
		"unit_mismatch":         {"P0409", 409, "This item's values use a different unit from the attribute."},
		"invalid_value":         {"P0400", 400, "This value does not fit the attribute's type or range."},
		"evidence_required":     {"P0400", 400, "Add an evidence note for this value."},
		"calculated_value":      {"P0409", 409, "This is a calculated value. Enter the values it is calculated from."},
		"values_do_not_fit":     {"P0409", 409, "Some values on this item do not fit the attribute. Correct or reject them first."},
		"unknown_item":          {"P0404", 404, "There is no item with this code. Ask an administrator to add it."},
	}
	if len(want) != len(errorDefinitions) {
		t.Errorf("%d codes, contract has %d", len(errorDefinitions), len(want))
	}
	for code, w := range want {
		got, ok := AsError(fmt.Errorf("wrapped: %w", &pgconn.PgError{Code: w.state, Detail: code}))
		if !ok || got.Status != w.status || got.Code != code || got.Message != w.msg {
			t.Errorf("%s: %+v ok=%v", code, got, ok)
		}
		if _, ok := AsError(&pgconn.PgError{Code: "23505", Detail: code, Message: "secret"}); ok {
			t.Errorf("%s: accepted with a foreign SQLSTATE", code)
		}
	}
	for _, err := range []error{nil, errors.New("boom"), &pgconn.PgError{Code: "P0400", Detail: "Key (code)=(X) exists"}} {
		if _, ok := AsError(err); ok {
			t.Errorf("%v must stay internal", err)
		}
	}
}

// valueCases is the table of contract section 8b. The repository test runs it against the
// database too, so the two checks cannot drift apart.
var valueCases = []struct {
	kind     string
	min, max *float64
	accept   []string
	refuse   []string
}{
	{ValueTypeCount, nil, nil,
		[]string{"0", "7", "007", "123456789012345678901234567890"},
		[]string{"", " ", "-1", "+1", "1.0", "1.5", "1,000", "1e3", " 1", "1 ", "1\n", "abc", "0x10", "\u0661"}},
	{ValueTypeCount, num(1), num(10),
		[]string{"1", "5", "10"},
		[]string{"0", "11", "100000000000000000000"}},
	{ValueTypeAmount, nil, nil,
		[]string{"0", "-1", "1.5", "-0.25", "1000000000000.000001"},
		[]string{"", "1,000", "1 000", "1e3", "+1", ".5", "5.", "--1", "NaN", "Infinity", "1/2", "Rs 5"}},
	{ValueTypeAmount, num(-1.5), num(2.5),
		[]string{"-1.5", "0", "2.5", "2.50"},
		[]string{"-1.51", "2.5000000000000000001", "3"}},
	{ValueTypeBoolean, nil, nil,
		[]string{"yes", "no", "YES", "No"},
		[]string{"", "true", "1", "y", "yes ", "maybe"}},
	{ValueTypeText, nil, nil,
		[]string{"a", "  a  ", "0"},
		[]string{"", " ", "   "}},
	{ValueTypeDate, nil, nil,
		[]string{"2024-02-29", "1999-12-31"},
		[]string{"", "2023-02-29", "2024-13-01", "2024-04-31", "2024-2-1", "01-02-2024", "2024/02/01", "2024-02-01T00:00:00Z", "0000-01-01", "today"}},
}

func TestCheckValue(t *testing.T) {
	for _, c := range valueCases {
		v := AttributeVersion{ValueType: c.kind, MinValue: c.min, MaxValue: c.max}
		for _, value := range c.accept {
			if got := codeOf(CheckValue(v, value)); got != "" {
				t.Errorf("%s %q refused: %s", c.kind, value, got)
			}
		}
		for _, value := range c.refuse {
			if got := codeOf(CheckValue(v, value)); got != CodeInvalidValue {
				t.Errorf("%s %q: %q, want invalid_value", c.kind, value, got)
			}
		}
	}
}

func TestCheckEvidence(t *testing.T) {
	cases := []struct {
		required         bool
		evidence, status string
		want             string
	}{
		{true, "", "submitted", CodeEvidenceRequired},
		{true, " \t\n ", "submitted", CodeEvidenceRequired},
		{true, "HR register", "submitted", ""},
		{true, "", "draft", ""},
		{true, "", "verified", ""},
		{true, "", "rejected", ""},
		{true, "", "needs_review", ""},
		{false, "", "submitted", ""},
	}
	for _, c := range cases {
		err := CheckEvidence(AttributeVersion{EvidenceRequired: c.required}, c.evidence, c.status)
		if got := codeOf(err); got != c.want {
			t.Errorf("required=%v %q %s: %q, want %q", c.required, c.evidence, c.status, got, c.want)
		}
	}
}
