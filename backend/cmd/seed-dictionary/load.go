package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"reflect"
	"sort"
	"strings"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/dictionary"
)

const defaultChangeNote = "Loaded from the seed file."

// loader applies a seed. It creates what is missing and, only with update, overwrites what
// differs, so a second run changes nothing. Records in the database that the files do not mention
// are left alone.
type loader struct {
	ctx     context.Context
	repo    dictionary.Repository
	userID  string
	out     io.Writer
	dryRun  bool
	update  bool
	changes int
	differs int // existing records that differ and were not overwritten
}

// keep counts a differing record and reports whether it must be left as it is.
func (l *loader) keep(format string, args ...any) bool {
	if l.update {
		return false
	}
	l.differs++
	fmt.Fprintf(l.out, "differs, left alone: "+format+"\n", args...)
	return true
}

func (l *loader) changed(format string, args ...any) {
	l.changes++
	if l.dryRun {
		format = "would " + format
	}
	fmt.Fprintf(l.out, format+"\n", args...)
}

func (l *loader) note(format string, args ...any) {
	fmt.Fprintf(l.out, "note: "+format+"\n", args...)
}

func isNotFound(err error) bool {
	var apiErr *dictionary.Error
	return errors.As(err, &apiErr) && apiErr.Code == dictionary.CodeNotFound
}

// trimmed matches how the dictionary stores optional text: trimmed, and absent when blank.
func trimmed(s *string) *string {
	if s == nil {
		return nil
	}
	v := strings.TrimSpace(*s)
	if v == "" {
		return nil
	}
	return &v
}

func optional(s string) *string { return trimmed(&s) }

func (l *loader) apply(seed seedFile) error {
	units, err := l.units(seed.Units)
	if err != nil {
		return err
	}
	groups, err := l.groups(seed.Groups)
	if err != nil {
		return err
	}
	for _, a := range seed.Attributes {
		if err := l.attribute(a, units, groups); err != nil {
			return fmt.Errorf("attribute %s: %w", a.Code, err)
		}
	}
	if err := l.derivedValues(seed.DerivedValues, units); err != nil {
		return err
	}
	return l.formats(seed.Formats)
}

// units creates the missing units and returns every unit id by code.
func (l *loader) units(wanted []seedUnit) (map[string]string, error) {
	current, err := l.repo.Units(l.ctx, l.userID)
	if err != nil {
		return nil, fmt.Errorf("units: %w", err)
	}
	ids := map[string]string{}
	for _, u := range current {
		ids[u.Code] = u.ID
	}
	for _, u := range wanted {
		code := strings.TrimSpace(u.Code)
		if ids[code] != "" {
			continue
		}
		id, err := l.repo.SaveUnit(l.ctx, l.userID, nil,
			dictionary.UnitInput{Code: code, DerivedOnly: u.DerivedOnly, Active: true})
		if err != nil {
			return nil, fmt.Errorf("unit %s: %w", code, err)
		}
		ids[code] = id
		l.changed("create unit %s", code)
	}
	return ids, nil
}

// groups creates the missing groups and returns every group id by name.
func (l *loader) groups(wanted []seedGroup) (map[string]string, error) {
	current, err := l.repo.Groups(l.ctx, l.userID)
	if err != nil {
		return nil, fmt.Errorf("groups: %w", err)
	}
	ids := map[string]string{}
	for _, g := range current {
		ids[g.Name] = g.ID
	}
	for _, g := range wanted {
		name := strings.TrimSpace(g.Name)
		if ids[name] != "" {
			continue
		}
		id, err := l.repo.SaveGroup(l.ctx, l.userID, nil,
			dictionary.GroupInput{Name: name, SortOrder: g.SortOrder, Active: true})
		if err != nil {
			return nil, fmt.Errorf("group %s: %w", name, err)
		}
		ids[name] = id
		l.changed("create group %s", name)
	}
	return ids, nil
}

func lookup(ids map[string]string, kind, key string) (string, error) {
	if id := ids[strings.TrimSpace(key)]; id != "" {
		return id, nil
	}
	return "", fmt.Errorf("unknown %s %q", kind, key)
}

func (l *loader) attribute(a seedAttribute, units, groups map[string]string) error {
	unitID, err := lookup(units, "unit", a.Unit)
	if err != nil {
		return err
	}
	groupID, err := lookup(groups, "group", a.Group)
	if err != nil {
		return err
	}
	want := dictionary.AttributeDefinition{
		Name: strings.TrimSpace(a.Name), Definition: strings.TrimSpace(a.Definition),
		GroupID: groupID, UnitID: unitID, ValueType: a.ValueType,
		MinValue: a.MinValue, MaxValue: a.MaxValue, TimeRule: a.TimeRule, Source: a.Source,
		EvidenceRequired: a.EvidenceRequired, NotConfirmedReason: trimmed(a.NotConfirmedReason),
	}
	note := a.ChangeNote
	if note == "" {
		note = defaultChangeNote
	}

	current, err := l.repo.AttributeByCode(l.ctx, l.userID, a.Code)
	if isNotFound(err) {
		want.ChangeNote = note
		if _, err := l.repo.CreateAttribute(l.ctx, l.userID, a.Code, want); err != nil {
			return err
		}
		l.changed("create attribute %s", a.Code)
		return nil
	}
	if err != nil {
		return err
	}
	v := current.Version
	have := dictionary.AttributeDefinition{
		Name: v.Name, Definition: v.Definition, GroupID: v.GroupID, UnitID: v.UnitID,
		ValueType: v.ValueType, MinValue: v.MinValue, MaxValue: v.MaxValue, TimeRule: v.TimeRule,
		Source: v.Source, EvidenceRequired: v.EvidenceRequired, NotConfirmedReason: v.NotConfirmedReason,
	}
	if reflect.DeepEqual(have, want) || l.keep("attribute %s", a.Code) {
		return nil
	}
	want.ChangeNote = note
	if _, err := l.repo.AddAttributeVersion(l.ctx, l.userID, current.ID, v.VersionNo, want); err != nil {
		return err
	}
	l.changed("add version %d of attribute %s", v.VersionNo+1, a.Code)
	return nil
}

func (l *loader) attributeID(code string) (string, error) {
	a, err := l.repo.AttributeByCode(l.ctx, l.userID, code)
	if err != nil {
		return "", fmt.Errorf("attribute %q: %w", code, err)
	}
	return a.ID, nil
}

func (l *loader) derivedID(code string) (string, error) {
	d, err := l.repo.DerivedByCode(l.ctx, l.userID, code)
	if err != nil {
		return "", fmt.Errorf("calculated value %q: %w", code, err)
	}
	return d.ID, nil
}

// target resolves the attribute or calculated value a record names; blank codes give nil.
func (l *loader) target(attribute, derived string) (attributeID, derivedID *string, err error) {
	if attribute != "" {
		id, err := l.attributeID(attribute)
		if err != nil {
			return nil, nil, err
		}
		attributeID = &id
	}
	if derived != "" {
		id, err := l.derivedID(derived)
		if err != nil {
			return nil, nil, err
		}
		derivedID = &id
	}
	return attributeID, derivedID, nil
}

// derivedValues saves each value after the values of the files that it is calculated from.
func (l *loader) derivedValues(wanted []seedDerived, units map[string]string) error {
	byCode := map[string]seedDerived{}
	for _, d := range wanted {
		byCode[d.Code] = d
	}
	state := map[string]int{} // 1 being saved, 2 saved
	var save func(seedDerived) error
	save = func(d seedDerived) error {
		switch state[d.Code] {
		case 1:
			return fmt.Errorf("calculated value %s depends on itself", d.Code)
		case 2:
			return nil
		}
		state[d.Code] = 1
		for _, in := range d.Inputs {
			if other, ok := byCode[in.Derived]; ok {
				if err := save(other); err != nil {
					return err
				}
			}
		}
		if err := l.derived(d, units); err != nil {
			return fmt.Errorf("calculated value %s: %w", d.Code, err)
		}
		state[d.Code] = 2
		return nil
	}
	for _, d := range wanted {
		if err := save(d); err != nil {
			return err
		}
	}
	return nil
}

func (l *loader) derived(d seedDerived, units map[string]string) error {
	unitID, err := lookup(units, "unit", d.Unit)
	if err != nil {
		return err
	}
	want := dictionary.DerivedDefinition{
		Name: strings.TrimSpace(d.Name), FormulaText: strings.TrimSpace(d.FormulaText),
		UnitID: unitID, TimeRule: d.TimeRule, NotConfirmedReason: trimmed(d.NotConfirmedReason),
	}
	inputs := []dictionary.DerivedInputSpec{}
	for _, in := range d.Inputs {
		attributeID, derivedID, err := l.target(in.Attribute, in.Derived)
		if err != nil {
			return err
		}
		inputs = append(inputs, dictionary.DerivedInputSpec{
			Symbol: strings.TrimSpace(in.Symbol), AttributeID: attributeID, InputDerivedID: derivedID,
			TimeRule: in.TimeRule,
		})
	}
	note := d.ChangeNote
	if note == "" {
		note = defaultChangeNote
	}

	current, err := l.repo.DerivedByCode(l.ctx, l.userID, d.Code)
	if isNotFound(err) {
		want.ChangeNote = note
		if _, err := l.repo.SaveDerived(l.ctx, l.userID, nil, d.Code, 0, want, inputs); err != nil {
			return err
		}
		l.changed("create calculated value %s", d.Code)
		return nil
	}
	if err != nil {
		return err
	}
	v := current.Version
	have := dictionary.DerivedDefinition{
		Name: v.Name, FormulaText: v.FormulaText, UnitID: v.UnitID, TimeRule: v.TimeRule,
		NotConfirmedReason: v.NotConfirmedReason,
	}
	haveInputs := []dictionary.DerivedInputSpec{}
	for _, in := range v.Inputs {
		haveInputs = append(haveInputs, dictionary.DerivedInputSpec{
			Symbol: in.Symbol, AttributeID: in.AttributeID, InputDerivedID: in.InputDerivedID, TimeRule: in.TimeRule,
		})
	}
	if reflect.DeepEqual(have, want) && reflect.DeepEqual(haveInputs, inputs) || l.keep("calculated value %s", d.Code) {
		return nil
	}
	want.ChangeNote = note
	if _, err := l.repo.SaveDerived(l.ctx, l.userID, &current.ID, "", v.VersionNo, want, inputs); err != nil {
		return err
	}
	l.changed("add version %d of calculated value %s", v.VersionNo+1, d.Code)
	return nil
}

func (l *loader) formats(wanted []seedFormat) error {
	for _, f := range wanted {
		current, err := l.repo.Formats(l.ctx, l.userID)
		if err != nil {
			return fmt.Errorf("formats: %w", err)
		}
		var format dictionary.Format
		for _, c := range current {
			if c.Code == strings.TrimSpace(f.Code) {
				format = c
			}
		}
		if format.ID == "" {
			format.ID, err = l.repo.SaveFormat(l.ctx, l.userID, nil,
				dictionary.FormatInput{Code: f.Code, Name: f.Name, Active: true})
			if err != nil {
				return fmt.Errorf("format %s: %w", f.Code, err)
			}
			l.changed("create format %s", f.Code)
		}
		for _, v := range f.Versions {
			label := fmt.Sprintf("%s %s (%s)", f.Code, v.Edition, v.Category)
			if err := l.version(format, v, label); err != nil {
				return fmt.Errorf("%s: %w", label, err)
			}
		}
	}
	return nil
}

// version fills the newest draft of an edition and category, creating one if there is none. An
// edition that was ever published or retired is left alone.
func (l *loader) version(format dictionary.Format, v seedVersion, label string) error {
	var draft dictionary.FormatVersion
	for _, c := range format.Versions {
		if c.Edition != v.Edition || c.CollegeCategory != v.Category {
			continue
		}
		if c.Status != dictionary.StatusDraft {
			l.note("%s already has a %s version; left alone", label, c.Status)
			return nil
		}
		if c.Revision > draft.Revision {
			draft = c
		}
	}
	id := draft.ID
	created := id == ""
	if created {
		var err error
		id, err = l.repo.CreateFormatVersion(l.ctx, l.userID, format.ID, v.Edition, v.Category, nil)
		if err != nil {
			return err
		}
		l.changed("create draft %s", label)
	}
	nodes, err := l.nodes(id, v.Nodes, label)
	if err != nil {
		return err
	}
	if len(v.Mappings) > 0 {
		if err := l.mappings(id, v.Mappings, nodes, label); err != nil {
			return err
		}
	}
	if err := l.formulas(id, v.Formulas, nodes, label); err != nil {
		return err
	}
	// Publishing freezes a draft, so one that was already there counts as an overwrite.
	if v.Publish && (created || !l.keep("%s is a draft and the files publish it", label)) {
		if err := l.repo.PublishFormatVersion(l.ctx, l.userID, id, v.Current); err != nil {
			return fmt.Errorf("publish: %w", err)
		}
		l.changed("publish %s (current: %t)", label, v.Current)
	}
	return nil
}

// nodes saves the tree of a draft, parents first, and returns every node id of it by code.
func (l *loader) nodes(versionID string, wanted []seedNode, label string) (map[string]string, error) {
	tree, err := l.repo.FrameworkTree(l.ctx, l.userID, versionID)
	if err != nil {
		return nil, err
	}
	current := map[string]dictionary.Node{}
	ids := map[string]string{}
	var index func([]dictionary.Node)
	index = func(nodes []dictionary.Node) {
		for _, n := range nodes {
			current[n.Code], ids[n.Code] = n, n.ID
			index(n.Children)
		}
	}
	index(tree)

	listed := map[string]bool{}
	created, updated := 0, 0
	var save func(nodes []seedNode, parentID *string, level int) error
	save = func(nodes []seedNode, parentID *string, level int) error {
		for i, n := range nodes {
			want := dictionary.NodeInput{
				ParentID: parentID, Level: level, Code: strings.TrimSpace(n.Code), Title: strings.TrimSpace(n.Title),
				Marks: n.Marks, Weight: n.Weight, MetricType: trimmed(n.MetricType), SortOrder: i + 1,
				NotConfirmedReason: trimmed(n.NotConfirmedReason),
			}
			listed[want.Code] = true
			old, found := current[want.Code]
			id := old.ID
			same := found && reflect.DeepEqual(want, dictionary.NodeInput{
				ParentID: old.ParentID, Level: old.Level, Code: old.Code, Title: old.Title, Marks: old.Marks,
				Weight: old.Weight, MetricType: old.MetricType, SortOrder: old.SortOrder,
				NotConfirmedReason: old.NotConfirmedReason,
			})
			if !same && !(found && l.keep("node %s of %s", want.Code, label)) {
				var existing *string
				if found {
					existing = &old.ID
				}
				var err error
				if id, err = l.repo.SaveNode(l.ctx, l.userID, versionID, existing, want); err != nil {
					return fmt.Errorf("node %s: %w", want.Code, err)
				}
				l.changes++
				if found {
					updated++
				} else {
					created++
				}
				ids[want.Code] = id
			}
			if err := save(n.Children, &id, level+1); err != nil {
				return err
			}
		}
		return nil
	}
	if err := save(wanted, nil, dictionary.LevelCriterion); err != nil {
		return nil, err
	}
	if created+updated > 0 {
		verb := ""
		if l.dryRun {
			verb = "would be "
		}
		fmt.Fprintf(l.out, "%s: %d node(s) %screated, %d %supdated\n", label, created, verb, updated, verb)
	}
	var extra []string
	for code := range current {
		if len(wanted) > 0 && !listed[code] {
			extra = append(extra, code)
		}
	}
	if len(extra) > 0 {
		sort.Strings(extra)
		l.note("%s: nodes not in the seed files are left alone: %s", label, strings.Join(extra, ", "))
	}
	return ids, nil
}

// optionalNode resolves a node code of the version; a blank code gives nil.
func optionalNode(nodes map[string]string, code string) (*string, error) {
	if code == "" {
		return nil, nil
	}
	id, err := lookup(nodes, "node", code)
	if err != nil {
		return nil, err
	}
	return &id, nil
}

// mappingKey identifies a mapping the way the database does: its code and target.
func mappingKey(m dictionary.MappingSpec) string {
	deref := func(s *string) string {
		if s == nil {
			return ""
		}
		return *s
	}
	return strings.Join([]string{m.Code, deref(m.AttributeID), deref(m.DerivedValueID)}, "\x00")
}

// mappings adds the missing mappings to a draft. The repository saves whole lists, so the list
// sent always holds every mapping the draft already has.
func (l *loader) mappings(versionID string, wanted []seedMapping, nodes map[string]string, label string) error {
	want := []dictionary.MappingSpec{}
	for _, m := range wanted {
		attributeID, derivedID, err := l.target(m.Attribute, m.Derived)
		if err != nil {
			return fmt.Errorf("mapping %s: %w", m.Code, err)
		}
		nodeID, err := optionalNode(nodes, m.Node)
		if err != nil {
			return fmt.Errorf("mapping %s: %w", m.Code, err)
		}
		want = append(want, dictionary.MappingSpec{
			AttributeID: attributeID, DerivedValueID: derivedID, NodeID: nodeID,
			Code: strings.TrimSpace(m.Code), Note: strings.TrimSpace(m.Note),
		})
	}
	current, err := l.repo.Mappings(l.ctx, l.userID, versionID)
	if err != nil {
		return err
	}
	list := []dictionary.MappingSpec{}
	index := map[string]int{}
	for _, m := range current {
		spec := dictionary.MappingSpec{
			AttributeID: m.AttributeID, DerivedValueID: m.DerivedValueID, NodeID: m.NodeID, Code: m.Code, Note: m.Note,
		}
		index[mappingKey(spec)] = len(list)
		list = append(list, spec)
	}
	added, updated := 0, 0
	for _, w := range want {
		i, found := index[mappingKey(w)]
		switch {
		case !found:
			list = append(list, w)
			added++
		case !reflect.DeepEqual(list[i], w) && !l.keep("mapping %s of %s", w.Code, label):
			list[i] = w
			updated++
		}
	}
	if added+updated == 0 {
		return nil
	}
	if _, err := l.repo.SaveMappings(l.ctx, l.userID, versionID, list); err != nil {
		return fmt.Errorf("mappings: %w", err)
	}
	l.changed("add %d and update %d mapping(s) of %s", added, updated, label)
	return nil
}

func (l *loader) formulas(versionID string, wanted []seedFormula, nodes map[string]string, label string) error {
	if len(wanted) == 0 {
		return nil
	}
	list, err := l.repo.FormulasByFormat(l.ctx, l.userID, versionID)
	if err != nil {
		return err
	}
	current := map[string]dictionary.Formula{}
	for _, f := range list {
		current[f.Code] = f
	}
	for _, f := range wanted {
		if err := l.formula(versionID, f, current, nodes, label); err != nil {
			return fmt.Errorf("formula %s: %w", f.Code, err)
		}
	}
	return nil
}

func (l *loader) formula(versionID string, f seedFormula, current map[string]dictionary.Formula,
	nodes map[string]string, label string) error {
	nodeID, err := optionalNode(nodes, f.Node)
	if err != nil {
		return err
	}
	want := dictionary.FormulaDefinition{
		NodeID: nodeID, Name: strings.TrimSpace(f.Name), ResultLabel: strings.TrimSpace(f.ResultLabel),
		Description: strings.TrimSpace(f.Description), FormulaText: strings.TrimSpace(f.FormulaText),
		NotConfirmedReason: trimmed(f.NotConfirmedReason),
	}
	parameters := []dictionary.ParameterSpec{}
	for _, p := range f.Parameters {
		attributeID, derivedID, err := l.target(p.Attribute, p.Derived)
		if err != nil {
			return err
		}
		scoreID, err := optionalNode(nodes, p.ScoreNode)
		if err != nil {
			return err
		}
		parameters = append(parameters, dictionary.ParameterSpec{
			Symbol: strings.TrimSpace(p.Symbol), AttributeID: attributeID, DerivedValueID: derivedID,
			ScoreNodeID: scoreID, TimeRule: p.TimeRule,
		})
	}
	note := optional(f.ChangeNote)
	if note == nil {
		note = optional(defaultChangeNote)
	}

	old, found := current[f.Code]
	if !found {
		want.ChangeNote = *note
		if _, err := l.repo.SaveFormula(l.ctx, l.userID, versionID, nil, f.Code, 0, want, parameters); err != nil {
			return err
		}
		l.changed("create formula %s in %s", f.Code, label)
		return nil
	}
	v := old.Version
	have := dictionary.FormulaDefinition{
		NodeID: old.NodeID, Name: v.Name, ResultLabel: v.ResultLabel, Description: v.Description,
		FormulaText: v.FormulaText, NotConfirmedReason: v.NotConfirmedReason,
	}
	haveParameters := []dictionary.ParameterSpec{}
	for _, p := range v.Parameters {
		haveParameters = append(haveParameters, dictionary.ParameterSpec{
			Symbol: p.Symbol, AttributeID: p.AttributeID, DerivedValueID: p.DerivedValueID,
			ScoreNodeID: p.ScoreNodeID, TimeRule: p.TimeRule,
		})
	}
	if reflect.DeepEqual(have, want) && reflect.DeepEqual(haveParameters, parameters) ||
		l.keep("formula %s in %s", f.Code, label) {
		return nil
	}
	want.ChangeNote = *note
	if _, err := l.repo.SaveFormula(l.ctx, l.userID, versionID, &old.ID, "", v.VersionNo, want, parameters); err != nil {
		return err
	}
	l.changed("add version %d of formula %s in %s", v.VersionNo+1, f.Code, label)
	return nil
}
