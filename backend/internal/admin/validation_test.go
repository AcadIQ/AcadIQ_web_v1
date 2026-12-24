package admin

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestDefaultControlStateUsesDefaultInstitutionName(t *testing.T) {
	state := DefaultControlState()
	if state.Overview.InstitutionName != defaultInstitutionName {
		t.Fatalf("InstitutionName = %q, want %q", state.Overview.InstitutionName, defaultInstitutionName)
	}
	if strings.Contains(strings.ToLower(state.Overview.InstitutionName), "christ") {
		t.Fatalf("unexpected legacy college name in DefaultControlState: %q", state.Overview.InstitutionName)
	}
}

func TestDecodeAndValidateControlStateAcceptsEmpiricalSegmentsAndEmptyObsDesc(t *testing.T) {
	state := DefaultControlState()
	state.Overview.KeyObservations[0].Description = ""
	cnt := 4
	state.Overview.DataConfidenceMix[0].ID = "verified"
	state.Overview.DataConfidenceMix[1].ID = "submitted"
	state.Overview.DataConfidenceMix[2].ID = "draft"
	state.Overview.DataConfidenceMix[2].ElementCount = &cnt

	raw, err := json.Marshal(state)
	if err != nil {
		t.Fatalf("marshal state: %v", err)
	}
	if _, err := DecodeAndValidateControlState(raw); err != nil {
		t.Fatalf("DecodeAndValidateControlState failed on empirical segments: %v", err)
	}
}

func TestDecodeAndValidateCreateObservationRequest(t *testing.T) {
	t.Run("valid payload normalizes and defaults status to open", func(t *testing.T) {
		raw := []byte(`{
			"severity": " WARNING ",
			"title": "  Faculty ratio drift  ",
			"description": "  Needs verification against HRMS.\nLine 2  ",
			"framework_tags": [" NAAC ", "NIRF", "NAAC", ""],
			"owning_unit": "  IQAC  "
		}`)
		got, err := DecodeAndValidateCreateObservationRequest(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got.Severity != "warning" || got.Status != "open" || got.Title != "Faculty ratio drift" {
			t.Fatalf("unexpected normalized observation: %+v", got)
		}
		if len(got.FrameworkTags) != 2 || got.FrameworkTags[0] != "NAAC" || got.FrameworkTags[1] != "NIRF" {
			t.Fatalf("unexpected tags: %v", got.FrameworkTags)
		}
		if got.OwningUnit != "IQAC" {
			t.Fatalf("OwningUnit = %q, want IQAC", got.OwningUnit)
		}
	})

	t.Run("rejects invalid inputs", func(t *testing.T) {
		cases := []struct {
			name string
			body string
		}{
			{"empty", ``},
			{"array", `[]`},
			{"unknown field", `{"severity":"info","title":"Valid title","extra":1}`},
			{"trailing json", `{"severity":"info","title":"Valid title"}{}`},
			{"invalid severity positive", `{"severity":"positive","title":"Valid title"}`},
			{"invalid severity empty", `{"severity":"","title":"Valid title"}`},
			{"invalid status", `{"severity":"info","title":"Valid title","status":"closed"}`},
			{"title too short", `{"severity":"info","title":"A"}`},
			{"title too long", `{"severity":"info","title":"` + strings.Repeat("x", 161) + `"}`},
			{"description too long", `{"severity":"info","title":"Valid title","description":"` + strings.Repeat("y", 2001) + `"}`},
			{"title control char", `{"severity":"info","title":"Bad\u0007Title"}`},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				if _, err := DecodeAndValidateCreateObservationRequest([]byte(tc.body)); err == nil {
					t.Errorf("expected validation error for %s", tc.name)
				}
			})
		}
	})
}

func TestDecodeAndValidateUpdateObservationRequest(t *testing.T) {
	t.Run("valid partial patch", func(t *testing.T) {
		raw := []byte(`{"status":"RESOLVED","severity":"CRITICAL","framework_tags":["ESG","ESG"]}`)
		patch, err := DecodeAndValidateUpdateObservationRequest(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if patch.Status == nil || *patch.Status != "resolved" {
			t.Fatalf("Status = %v, want resolved", patch.Status)
		}
		if patch.Severity == nil || *patch.Severity != "critical" {
			t.Fatalf("Severity = %v, want critical", patch.Severity)
		}
		if patch.FrameworkTags == nil || len(*patch.FrameworkTags) != 1 || (*patch.FrameworkTags)[0] != "ESG" {
			t.Fatalf("FrameworkTags = %v, want [ESG]", patch.FrameworkTags)
		}
	})

	t.Run("rejects invalid patches", func(t *testing.T) {
		cases := []struct {
			name string
			body string
		}{
			{"empty object", `{}`},
			{"null title", `{"title":null}`},
			{"null status", `{"status":null}`},
			{"unknown field", `{"status":"open","foo":"bar"}`},
			{"invalid status", `{"status":"pending"}`},
			{"invalid severity", `{"severity":"positive"}`},
			{"short title", `{"title":"x"}`},
			{"long description", `{"description":"` + strings.Repeat("a", 2001) + `"}`},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				if _, err := DecodeAndValidateUpdateObservationRequest([]byte(tc.body)); err == nil {
					t.Errorf("expected error for %s", tc.name)
				}
			})
		}
	})
}
