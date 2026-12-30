package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// The seed file format. Records refer to each other by code (groups by name), never by id.
// Every file may hold any of the top level lists; files are merged, and versions with the same
// format, edition and category are combined, so mappings can live apart from the tree.
type seedFile struct {
	Units         []seedUnit      `json:"units,omitempty"`
	Groups        []seedGroup     `json:"groups,omitempty"`
	Attributes    []seedAttribute `json:"attributes,omitempty"`
	DerivedValues []seedDerived   `json:"derived_values,omitempty"`
	Formats       []seedFormat    `json:"formats,omitempty"`
}

type seedUnit struct {
	Code        string `json:"code"`
	DerivedOnly bool   `json:"derived_only"`
}

type seedGroup struct {
	Name      string `json:"name"`
	SortOrder int    `json:"sort_order"`
}

type seedAttribute struct {
	Code               string   `json:"code"`
	Name               string   `json:"name"`
	Definition         string   `json:"definition"`
	Group              string   `json:"group"` // group name
	Unit               string   `json:"unit"`  // unit code
	ValueType          string   `json:"value_type"`
	MinValue           *float64 `json:"min_value"`
	MaxValue           *float64 `json:"max_value"`
	TimeRule           string   `json:"time_rule"`
	Source             string   `json:"source"`
	EvidenceRequired   bool     `json:"evidence_required"`
	NotConfirmedReason *string  `json:"not_confirmed_reason"`
	ChangeNote         string   `json:"change_note"`
}

type seedDerived struct {
	Code               string      `json:"code"`
	Name               string      `json:"name"`
	FormulaText        string      `json:"formula_text"`
	Unit               string      `json:"unit"`
	TimeRule           string      `json:"time_rule"`
	NotConfirmedReason *string     `json:"not_confirmed_reason"`
	ChangeNote         string      `json:"change_note"`
	Inputs             []seedInput `json:"inputs"`
}

// seedInput is one symbol of a derived value: exactly one of Attribute and Derived.
type seedInput struct {
	Symbol    string `json:"symbol"`
	Attribute string `json:"attribute,omitempty"`
	Derived   string `json:"derived,omitempty"`
	TimeRule  string `json:"time_rule"`
}

type seedFormat struct {
	Code     string        `json:"code"`
	Name     string        `json:"name"`
	Versions []seedVersion `json:"versions"`
}

// seedVersion is published only when Publish is set, and made current only with Current too.
// Mappings are added to the draft's list; none is ever removed.
type seedVersion struct {
	Edition  string        `json:"edition"`
	Category string        `json:"category"`
	Publish  bool          `json:"publish"`
	Current  bool          `json:"current"`
	Nodes    []seedNode    `json:"nodes,omitempty"`
	Mappings []seedMapping `json:"mappings,omitempty"`
	Formulas []seedFormula `json:"formulas,omitempty"`
}

// seedNode takes its level from its depth and its order from its position.
type seedNode struct {
	Code               string     `json:"code"`
	Title              string     `json:"title"`
	Marks              *float64   `json:"marks,omitempty"`
	Weight             *float64   `json:"weight,omitempty"`
	MetricType         *string    `json:"metric_type,omitempty"`
	NotConfirmedReason *string    `json:"not_confirmed_reason,omitempty"`
	Children           []seedNode `json:"children,omitempty"`
}

// seedMapping names exactly one of Attribute and Derived; Node is a node code of the version.
type seedMapping struct {
	Code      string `json:"code"`
	Attribute string `json:"attribute,omitempty"`
	Derived   string `json:"derived,omitempty"`
	Node      string `json:"node,omitempty"`
	Note      string `json:"note,omitempty"`
}

type seedFormula struct {
	Code               string          `json:"code"`
	Node               string          `json:"node,omitempty"`
	Name               string          `json:"name"`
	ResultLabel        string          `json:"result_label"`
	Description        string          `json:"description"`
	FormulaText        string          `json:"formula_text"`
	NotConfirmedReason *string         `json:"not_confirmed_reason"`
	ChangeNote         string          `json:"change_note"`
	Parameters         []seedParameter `json:"parameters"`
}

// seedParameter names exactly one of Attribute, Derived and ScoreNode.
type seedParameter struct {
	Symbol    string `json:"symbol"`
	Attribute string `json:"attribute,omitempty"`
	Derived   string `json:"derived,omitempty"`
	ScoreNode string `json:"score_node,omitempty"`
	TimeRule  string `json:"time_rule"`
}

// readSeed reads the named files, or every *.json file of dir, and merges them.
func readSeed(dir string, files []string) (seedFile, error) {
	if len(files) == 0 {
		found, err := filepath.Glob(filepath.Join(dir, "*.json"))
		if err != nil || len(found) == 0 {
			return seedFile{}, fmt.Errorf("no seed files in %s", dir)
		}
		sort.Strings(found)
		files = found
	}
	var all seedFile
	for _, name := range files {
		raw, err := os.ReadFile(name)
		if err != nil {
			return seedFile{}, err
		}
		var one seedFile
		decoder := json.NewDecoder(bytes.NewReader(bytes.TrimPrefix(raw, []byte("\xef\xbb\xbf"))))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&one); err != nil {
			return seedFile{}, fmt.Errorf("%s: %w", name, err)
		}
		if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
			return seedFile{}, fmt.Errorf("%s: text after the JSON object", name)
		}
		all.merge(one)
	}
	return all, all.checkDuplicates()
}

func (s *seedFile) merge(o seedFile) {
	s.Units = append(s.Units, o.Units...)
	s.Groups = append(s.Groups, o.Groups...)
	s.Attributes = append(s.Attributes, o.Attributes...)
	s.DerivedValues = append(s.DerivedValues, o.DerivedValues...)
	for _, f := range o.Formats {
		i := 0
		for i < len(s.Formats) && s.Formats[i].Code != f.Code {
			i++
		}
		if i == len(s.Formats) {
			s.Formats = append(s.Formats, seedFormat{Code: f.Code})
		}
		target := &s.Formats[i]
		if target.Name == "" {
			target.Name = f.Name
		}
		for _, v := range f.Versions {
			target.mergeVersion(v)
		}
	}
}

func (f *seedFormat) mergeVersion(v seedVersion) {
	v.Edition = strings.TrimSpace(v.Edition)
	for i := range f.Versions {
		t := &f.Versions[i]
		if t.Edition != v.Edition || t.Category != v.Category {
			continue
		}
		t.Publish = t.Publish || v.Publish
		t.Current = t.Current || v.Current
		t.Nodes = append(t.Nodes, v.Nodes...)
		t.Mappings = append(t.Mappings, v.Mappings...)
		t.Formulas = append(t.Formulas, v.Formulas...)
		return
	}
	f.Versions = append(f.Versions, v)
}

// checkDuplicates refuses a record that appears twice, which would otherwise be written twice.
func (s *seedFile) checkDuplicates() error {
	seen := map[string]bool{}
	var err error
	add := func(parts ...string) {
		key := strings.Join(parts, " ")
		if seen[key] && err == nil {
			err = fmt.Errorf("the seed files define %s twice", key)
		}
		seen[key] = true
	}
	for _, u := range s.Units {
		add("unit", u.Code)
	}
	for _, g := range s.Groups {
		add("group", g.Name)
	}
	for _, a := range s.Attributes {
		add("attribute", a.Code)
	}
	for _, d := range s.DerivedValues {
		add("derived value", d.Code)
	}
	for _, f := range s.Formats {
		for _, v := range f.Versions {
			version := f.Code + " " + v.Edition + " " + v.Category
			var walk func([]seedNode)
			walk = func(nodes []seedNode) {
				for _, n := range nodes {
					add(version, "node", n.Code)
					walk(n.Children)
				}
			}
			walk(v.Nodes)
			for _, formula := range v.Formulas {
				add(version, "formula", formula.Code)
			}
		}
	}
	return err
}
