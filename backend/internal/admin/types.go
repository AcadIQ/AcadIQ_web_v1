package admin

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/overview"
)

// PermissionDTO mirrors a single (action, resource) entry returned by /api/v1/auth/me.
type PermissionDTO struct {
	Action   string `json:"action"`
	Resource string `json:"resource"`
}

// MeResponse mirrors the GET /api/v1/auth/me response contract in docs/auth-provisioning/CONTRACT.md 3.4.
type MeResponse struct {
	UserID                string          `json:"user_id"`
	InstitutionName       string          `json:"institution_name"`
	FullName              string          `json:"full_name"`
	Username              *string         `json:"username,omitempty"`
	Email                 string          `json:"email"`
	Role                  string          `json:"role"`
	IsAdmin               bool            `json:"is_admin"`
	IsApexAdmin           bool            `json:"is_apex_admin"`
	Active                bool            `json:"active"`
	MustChangePassword    bool            `json:"must_change_password"`
	TempPasswordExpiresAt *time.Time      `json:"temp_password_expires_at,omitempty"`
	Permissions           []PermissionDTO `json:"permissions"`
}

// ModuleControlRecord mirrors ModuleControlRecord in frontend/src/lib/admin/controlStore.ts.
type ModuleControlRecord struct {
	ID     int    `json:"id"`
	Code   string `json:"code"`
	Slug   string `json:"slug"`
	Title  string `json:"title"`
	Href   string `json:"href"`
	Status string `json:"status"`
	Owner  string `json:"owner"`
	Notes  string `json:"notes"`
}

// ValidationGateControl mirrors ValidationGateControl in frontend/src/lib/admin/controlStore.ts.
type ValidationGateControl struct {
	Level       int     `json:"level"`
	Name        string  `json:"name"`
	CostOrder   string  `json:"costOrder"`
	Rule        string  `json:"rule"`
	Example     string  `json:"example"`
	Enabled     bool    `json:"enabled"`
	Mode        string  `json:"mode"`
	PassRatePct float64 `json:"passRatePct"`
}

// DataConnectorControl mirrors DataConnectorControl in frontend/src/lib/admin/controlStore.ts.
type DataConnectorControl struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Channel       string `json:"channel"`
	SourceSystem  string `json:"sourceSystem"`
	Status        string `json:"status"`
	AutoSync      bool   `json:"autoSync"`
	LastSyncedAt  string `json:"lastSyncedAt"`
	RecordsSynced int    `json:"recordsSynced"`
}

// DomainOwnerControl mirrors DomainOwnerControl in frontend/src/lib/admin/controlStore.ts.
type DomainOwnerControl struct {
	ID       string `json:"id"`
	Domain   string `json:"domain"`
	Owner    string `json:"owner"`
	Channel  string `json:"channel"`
	Verified bool   `json:"verified"`
}

// AdminAuditEntry mirrors AdminAuditEntry in frontend/src/lib/admin/controlStore.ts.
type AdminAuditEntry struct {
	ID        string `json:"id"`
	Timestamp string `json:"timestamp"`
	Actor     string `json:"actor"`
	Action    string `json:"action"`
	Target    string `json:"target"`
}

// AcadIQControlState mirrors AcadIQControlState in frontend/src/lib/admin/controlStore.ts.
type AcadIQControlState struct {
	Version         int                     `json:"version"`
	AutoDeriveKpis  bool                    `json:"autoDeriveKpis"`
	Overview        overview.Payload        `json:"overview"`
	Modules         []ModuleControlRecord   `json:"modules"`
	ValidationGates []ValidationGateControl `json:"validationGates"`
	Connectors      []DataConnectorControl  `json:"connectors"`
	DomainOwners    []DomainOwnerControl    `json:"domainOwners"`
	AuditLog        []AdminAuditEntry       `json:"auditLog"`
}

// DecodeAndValidateControlState parses raw JSON bytes into AcadIQControlState and
// enforces all structural, enum, and numeric bounds required by db/CONTRACT.md 9.2.
func DecodeAndValidateControlState(raw []byte) (AcadIQControlState, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return AcadIQControlState{}, errors.New("request body must be a JSON object")
	}

	var topLevel map[string]json.RawMessage
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	if err := dec.Decode(&topLevel); err != nil {
		return AcadIQControlState{}, fmt.Errorf("invalid JSON object: %w", err)
	}
	if dec.More() {
		return AcadIQControlState{}, errors.New("unexpected trailing JSON data")
	}
	var trailing any
	if err := dec.Decode(&trailing); err == nil {
		return AcadIQControlState{}, errors.New("unexpected trailing JSON token")
	}

	requiredKeys := []string{
		"version",
		"overview",
		"modules",
		"validationGates",
		"connectors",
		"domainOwners",
		"auditLog",
	}
	for _, key := range requiredKeys {
		val, ok := topLevel[key]
		if !ok || len(bytes.TrimSpace(val)) == 0 || bytes.Equal(bytes.TrimSpace(val), []byte("null")) {
			return AcadIQControlState{}, fmt.Errorf("missing required field %q", key)
		}
	}

	var state AcadIQControlState
	if err := json.Unmarshal(trimmed, &state); err != nil {
		return AcadIQControlState{}, fmt.Errorf("invalid control state payload: %w", err)
	}

	if err := state.Validate(); err != nil {
		return AcadIQControlState{}, err
	}
	return state, nil
}

// Validate checks version, required sections, enums, and numeric ranges.
func (s *AcadIQControlState) Validate() error {
	if s.Version != 1 {
		return fmt.Errorf("unsupported version %d: expected 1", s.Version)
	}
	if err := validateOverview(s.Overview); err != nil {
		return err
	}
	if s.Modules == nil {
		return errors.New("modules must be a JSON array")
	}
	for i, m := range s.Modules {
		if m.ID < 1 {
			return fmt.Errorf("modules[%d].id must be >= 1", i)
		}
		if strings.TrimSpace(m.Code) == "" || strings.TrimSpace(m.Slug) == "" || strings.TrimSpace(m.Title) == "" || strings.TrimSpace(m.Href) == "" {
			return fmt.Errorf("modules[%d] requires non-empty code, slug, title, and href", i)
		}
		switch m.Status {
		case "live", "queued", "maintenance":
		default:
			return fmt.Errorf("modules[%d].status %q is invalid", i, m.Status)
		}
	}

	if s.ValidationGates == nil {
		return errors.New("validationGates must be a JSON array")
	}
	for i, g := range s.ValidationGates {
		if g.Level < 1 {
			return fmt.Errorf("validationGates[%d].level must be >= 1", i)
		}
		if strings.TrimSpace(g.Name) == "" {
			return fmt.Errorf("validationGates[%d].name is required", i)
		}
		switch g.Mode {
		case "blocking", "advisory":
		default:
			return fmt.Errorf("validationGates[%d].mode %q is invalid", i, g.Mode)
		}
		if math.IsNaN(g.PassRatePct) || math.IsInf(g.PassRatePct, 0) || g.PassRatePct < 0 || g.PassRatePct > 100 {
			return fmt.Errorf("validationGates[%d].passRatePct must be between 0 and 100", i)
		}
	}

	if s.Connectors == nil {
		return errors.New("connectors must be a JSON array")
	}
	for i, c := range s.Connectors {
		if strings.TrimSpace(c.ID) == "" || strings.TrimSpace(c.Name) == "" {
			return fmt.Errorf("connectors[%d] requires non-empty id and name", i)
		}
		switch c.Status {
		case "connected", "syncing", "attention":
		default:
			return fmt.Errorf("connectors[%d].status %q is invalid", i, c.Status)
		}
		if c.RecordsSynced < 0 {
			return fmt.Errorf("connectors[%d].recordsSynced must be >= 0", i)
		}
	}

	if s.DomainOwners == nil {
		return errors.New("domainOwners must be a JSON array")
	}
	for i, o := range s.DomainOwners {
		if strings.TrimSpace(o.ID) == "" || strings.TrimSpace(o.Domain) == "" || strings.TrimSpace(o.Owner) == "" {
			return fmt.Errorf("domainOwners[%d] requires non-empty id, domain, and owner", i)
		}
	}

	if s.AuditLog == nil {
		return errors.New("auditLog must be a JSON array")
	}
	for i, entry := range s.AuditLog {
		if strings.TrimSpace(entry.ID) == "" || strings.TrimSpace(entry.Timestamp) == "" ||
			strings.TrimSpace(entry.Actor) == "" || strings.TrimSpace(entry.Action) == "" ||
			strings.TrimSpace(entry.Target) == "" {
			return fmt.Errorf("auditLog[%d] requires non-empty id, timestamp, actor, action, and target", i)
		}
	}

	return nil
}

func validateOverview(o overview.Payload) error {
	if strings.TrimSpace(o.InstitutionName) == "" ||
		strings.TrimSpace(o.BriefLabel) == "" ||
		strings.TrimSpace(o.DataLayerStatus) == "" ||
		strings.TrimSpace(o.ReportingCycle) == "" ||
		strings.TrimSpace(o.LastUpdated) == "" {
		return errors.New("overview metadata fields (institutionName, briefLabel, dataLayerStatus, reportingCycle, lastUpdated) must be non-empty")
	}
	if o.KPIs == nil || o.FrameworkReadiness == nil || o.KeyObservations == nil || o.DataConfidenceMix == nil {
		return errors.New("overview arrays (kpis, frameworkReadiness, keyObservations, dataConfidenceMix) must be present")
	}

	for i, k := range o.KPIs {
		if strings.TrimSpace(k.ID) == "" || strings.TrimSpace(k.Label) == "" {
			return fmt.Errorf("overview.kpis[%d] requires non-empty id and label", i)
		}
		switch v := k.Value.(type) {
		case string:
		case float64:
			if math.IsNaN(v) || math.IsInf(v, 0) {
				return fmt.Errorf("overview.kpis[%d].value must be finite", i)
			}
		case int:
		default:
			return fmt.Errorf("overview.kpis[%d].value must be a string or number", i)
		}
		switch k.Accent {
		case "primary", "blue", "gold":
		default:
			return fmt.Errorf("overview.kpis[%d].accent %q is invalid", i, k.Accent)
		}
		switch k.DeltaTone {
		case "", "positive", "negative", "neutral":
		default:
			return fmt.Errorf("overview.kpis[%d].deltaTone %q is invalid", i, k.DeltaTone)
		}
	}

	for i, f := range o.FrameworkReadiness {
		if strings.TrimSpace(f.ID) == "" || strings.TrimSpace(f.Name) == "" || strings.TrimSpace(f.ShortCode) == "" || strings.TrimSpace(f.OwningUnit) == "" || strings.TrimSpace(f.LastSyncedAt) == "" {
			return fmt.Errorf("overview.frameworkReadiness[%d] requires non-empty id, name, shortCode, owningUnit, and lastSyncedAt", i)
		}
		if math.IsNaN(f.ScorePct) || math.IsInf(f.ScorePct, 0) || f.ScorePct < 0 || f.ScorePct > 100 {
			return fmt.Errorf("overview.frameworkReadiness[%d].scorePct must be between 0 and 100", i)
		}
		if f.SharedElementsCount < 0 || f.OpenGapsCount < 0 {
			return fmt.Errorf("overview.frameworkReadiness[%d] counts must be >= 0", i)
		}
		switch f.Status {
		case "", "on_track", "watch", "at_risk":
		default:
			return fmt.Errorf("overview.frameworkReadiness[%d].status %q is invalid", i, f.Status)
		}
	}

	for i, obs := range o.KeyObservations {
		if strings.TrimSpace(obs.ID) == "" || strings.TrimSpace(obs.Title) == "" || strings.TrimSpace(obs.Description) == "" {
			return fmt.Errorf("overview.keyObservations[%d] requires non-empty id, title, and description", i)
		}
		switch obs.Severity {
		case "positive", "warning", "critical":
		default:
			return fmt.Errorf("overview.keyObservations[%d].severity %q is invalid", i, obs.Severity)
		}
	}

	for i, seg := range o.DataConfidenceMix {
		switch seg.ID {
		case "verified", "needs_review", "unverified":
		default:
			return fmt.Errorf("overview.dataConfidenceMix[%d].id %q is invalid", i, seg.ID)
		}
		if strings.TrimSpace(seg.Label) == "" || strings.TrimSpace(seg.Color) == "" {
			return fmt.Errorf("overview.dataConfidenceMix[%d] requires non-empty label and color", i)
		}
		if math.IsNaN(seg.Percentage) || math.IsInf(seg.Percentage, 0) || seg.Percentage < 0 || seg.Percentage > 100 {
			return fmt.Errorf("overview.dataConfidenceMix[%d].percentage must be between 0 and 100", i)
		}
		if seg.ElementCount != nil && *seg.ElementCount < 0 {
			return fmt.Errorf("overview.dataConfidenceMix[%d].elementCount must be >= 0", i)
		}
	}

	return nil
}

// DefaultControlState returns a fresh default AcadIQControlState matching
// createDefaultControlState() in frontend/src/lib/admin/controlStore.ts.
func DefaultControlState() AcadIQControlState {
	baseOverview := overview.DefaultOverview()
	return AcadIQControlState{
		Version:        1,
		AutoDeriveKpis: true,
		Overview:       baseOverview,
		Modules: []ModuleControlRecord{
			{
				ID:     1,
				Code:   "01",
				Slug:   "institutional-overview",
				Title:  "Institutional Overview",
				Href:   "/dashboard",
				Status: "live",
				Owner:  "IQAC Executive Cell",
				Notes:  "Executive single-pane readiness status across NAAC accreditation, NIRF ranking, AQAR cycles, and ESG sustainability telemetry.",
			},
			{
				ID:     2,
				Code:   "02",
				Slug:   "accreditation-quality",
				Title:  "Accreditation & Quality",
				Href:   "/dashboard/accreditation-quality",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Tracks all 52 NAAC DVV quantitative metrics, 5 extended-profile indicators, and annual AQAR preparation workflows.",
			},
			{
				ID:     3,
				Code:   "03",
				Slug:   "ranking-intelligence",
				Title:  "Ranking Intelligence",
				Href:   "/dashboard/ranking-intelligence",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Monitors NIRF weighted parameter groups (TLR 0.30, RP 0.30, GO 0.20, OI 0.10, PR 0.10) and score sensitivity levers.",
			},
			{
				ID:     4,
				Code:   "04",
				Slug:   "esg-sustainability",
				Title:  "ESG & Sustainability",
				Href:   "/dashboard/esg-sustainability",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Unifies UN SDG 17 alignment, QS Sustainability environmental, social, and governance metrics, THE Impact, and UI GreenMetric.",
			},
			{
				ID:     5,
				Code:   "05",
				Slug:   "research-innovation",
				Title:  "Research & Innovation",
				Href:   "/dashboard/research-innovation",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Reconciles UGC CARE, Scopus, and Web of Science publications, granted patents, sponsored research funding, and PhD completions.",
			},
			{
				ID:     6,
				Code:   "06",
				Slug:   "student-intelligence",
				Title:  "Student Intelligence",
				Href:   "/dashboard/student-intelligence",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Manages sanctioned intake, actual enrolment ratios, regional and gender diversity aggregates, and scholarship beneficiary cohorts.",
			},
			{
				ID:     7,
				Code:   "07",
				Slug:   "faculty-intelligence",
				Title:  "Faculty Intelligence",
				Href:   "/dashboard/faculty-intelligence",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Tracks regular faculty employment, workload share, doctoral qualifications, retention stability, and academic leadership ratios.",
			},
			{
				ID:     8,
				Code:   "08",
				Slug:   "curriculum-intelligence",
				Title:  "Curriculum Intelligence",
				Href:   "/dashboard/curriculum-intelligence",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Maps programme syllabus revisions, CBCS and NEP academic flexibility, value-added courses, and outcome-based education alignment.",
			},
			{
				ID:     9,
				Code:   "09",
				Slug:   "examination-quality",
				Title:  "Examination & Quality",
				Href:   "/dashboard/examination-quality",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Computes pass percentages and minimum-time graduation outcomes using framework-specific denominators across cohorts.",
			},
			{
				ID:     10,
				Code:   "10",
				Slug:   "placement-employability",
				Title:  "Placement & Employability",
				Href:   "/dashboard/placement-employability",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Verifies campus placement offers, higher-studies progression records, and audited median salary trajectories.",
			},
			{
				ID:     11,
				Code:   "11",
				Slug:   "outreach-impact",
				Title:  "Outreach & Impact",
				Href:   "/dashboard/outreach-impact",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Catalogues extension activities, NSS and community initiatives, institutional MoUs, and regional inclusivity benchmarks.",
			},
			{
				ID:     12,
				Code:   "12",
				Slug:   "governance-compliance",
				Title:  "Governance & Compliance",
				Href:   "/dashboard/governance-compliance",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Enforces DPDP Act 2023 data minimisation, role-based access controls, academic ethics logs, and statutory compliance audits.",
			},
			{
				ID:     13,
				Code:   "13",
				Slug:   "evidence-repository",
				Title:  "Evidence Repository",
				Href:   "/dashboard/evidence-repository",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Centralized immutable vault linking every institutional fact to geo-tagged photographs, signed PDFs, and audited ledgers.",
			},
			{
				ID:     14,
				Code:   "14",
				Slug:   "ai-intelligence-layer",
				Title:  "AI Intelligence Layer",
				Href:   "/dashboard/ai-intelligence-layer",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "LayoutLM document extraction, Level 1–5 anomaly detection, cross-framework rule validation, and gap diagnostics.",
			},
			{
				ID:     15,
				Code:   "15",
				Slug:   "report-factory",
				Title:  "Report Factory",
				Href:   "/dashboard/report-factory",
				Status: "queued",
				Owner:  "Platform Rollout Lead",
				Notes:  "Generates citation-backed SSR, AQAR, NIRF, and ESG narrative drafts gated by mandatory human verification and sign-off.",
			},
		},
		ValidationGates: []ValidationGateControl{
			{
				Level:       1,
				Name:        "Format",
				CostOrder:   "Instant schema gate",
				Rule:        "Enforces data types, units, date windows, and required metadata before ingestion.",
				Example:     "A non-numeric value entered in a student count field",
				Enabled:     true,
				Mode:        "blocking",
				PassRatePct: 99,
			},
			{
				Level:       2,
				Name:        "Plausibility",
				CostOrder:   "Domain bounds check",
				Rule:        "Flags impossible ranges, negative expenditures, or ratio anomalies.",
				Example:     "Faculty profile lists teaching experience of 120 years",
				Enabled:     true,
				Mode:        "blocking",
				PassRatePct: 96,
			},
			{
				Level:       3,
				Name:        "Cross-System Agreement",
				CostOrder:   "Multi-source reconciliation",
				Rule:        "Reconciles HRMS, SIS/ERP, finance, and departmental spreadsheets.",
				Example:     "ERP shows 4,820 students while a department file shows 4,930",
				Enabled:     true,
				Mode:        "blocking",
				PassRatePct: 91,
			},
			{
				Level:       4,
				Name:        "Historical Consistency",
				CostOrder:   "Year-over-year delta",
				Rule:        "Compares current elements against prior reporting cycles to catch drift.",
				Example:     "Enrolment jumps from 4,650 to 7,900 in a single academic year",
				Enabled:     true,
				Mode:        "advisory",
				PassRatePct: 94,
			},
			{
				Level:       5,
				Name:        "Evidence Sufficiency",
				CostOrder:   "Document verification",
				Rule:        "Verifies that supporting appointment letters, ledgers, or PDFs substantiate the element.",
				Example:     "Reported placement rate does not match attached placement records",
				Enabled:     true,
				Mode:        "advisory",
				PassRatePct: 87,
			},
		},
		Connectors: []DataConnectorControl{
			{
				ID:            "conn-sis-erp",
				Name:          "Student Information System",
				Channel:       "Channel 1 · Direct DB",
				SourceSystem:  "SIS / ERP",
				Status:        "connected",
				AutoSync:      true,
				LastSyncedAt:  "2026-04-08T09:10:00Z",
				RecordsSynced: 14820,
			},
			{
				ID:            "conn-hrms",
				Name:          "Human Resources & Cadre",
				Channel:       "Channel 2 · REST API",
				SourceSystem:  "HRMS + Appointment PDFs",
				Status:        "connected",
				AutoSync:      true,
				LastSyncedAt:  "2026-04-08T09:05:00Z",
				RecordsSynced: 1284,
			},
			{
				ID:            "conn-lms",
				Name:          "Learning & Examination",
				Channel:       "Channel 2 · REST API",
				SourceSystem:  "LMS & Exam Controller",
				Status:        "connected",
				AutoSync:      true,
				LastSyncedAt:  "2026-04-08T08:50:00Z",
				RecordsSynced: 38410,
			},
			{
				ID:            "conn-finance",
				Name:          "Audited Finance Ledgers",
				Channel:       "Channel 3 · Structured CSV",
				SourceSystem:  "Finance ERP",
				Status:        "connected",
				AutoSync:      false,
				LastSyncedAt:  "2026-04-07T17:30:00Z",
				RecordsSynced: 960,
			},
			{
				ID:            "conn-research",
				Name:          "Bibliographic & Grants",
				Channel:       "Channel 7 · External Feed",
				SourceSystem:  "Scopus / WoS / Grants",
				Status:        "connected",
				AutoSync:      true,
				LastSyncedAt:  "2026-04-08T08:45:00Z",
				RecordsSynced: 3420,
			},
			{
				ID:            "conn-sensors",
				Name:          "Campus Energy & Water",
				Channel:       "Channel 6 · IoT Telemetry",
				SourceSystem:  "Smart Meters & BMS",
				Status:        "attention",
				AutoSync:      false,
				LastSyncedAt:  "2026-04-06T14:20:00Z",
				RecordsSynced: 612,
			},
			{
				ID:            "conn-ocr-vault",
				Name:          "Evidence Document Vault",
				Channel:       "Channel 4 · LayoutLM OCR",
				SourceSystem:  "Signed PDFs & MoUs",
				Status:        "connected",
				AutoSync:      true,
				LastSyncedAt:  "2026-04-08T09:15:00Z",
				RecordsSynced: 203,
			},
		},
		DomainOwners: []DomainOwnerControl{
			{ID: "owner-1", Domain: "Student Records", Owner: "Registrar Office", Channel: "SIS / ERP", Verified: true},
			{ID: "owner-2", Domain: "Faculty Records", Owner: "Human Resources", Channel: "HRMS + Appointment PDFs", Verified: true},
			{ID: "owner-3", Domain: "Research & Patents", Owner: "Research Cell", Channel: "Bibliographic APIs + Grants", Verified: true},
			{ID: "owner-4", Domain: "Institutional Finance", Owner: "Finance Office", Channel: "Audited Ledgers", Verified: true},
			{ID: "owner-5", Domain: "Sustainability & Energy", Owner: "Sustainability Cell", Channel: "Campus Sensors + Utility Bills", Verified: false},
			{ID: "owner-6", Domain: "Placements & Progression", Owner: "Placement Cell", Channel: "Placement Portal + Offer Letters", Verified: true},
			{ID: "owner-7", Domain: "NAAC / AQAR Submissions", Owner: "IQAC Coordinator", Channel: "Approval & Lineage Gate", Verified: true},
			{ID: "owner-8", Domain: "NIRF Submissions", Owner: "Ranking Cell", Channel: "Rule Engine & Aggregates", Verified: true},
		},
		AuditLog: []AdminAuditEntry{
			{
				ID:        "audit-baseline",
				Timestamp: baseOverview.LastUpdated,
				Actor:     "System Baseline",
				Action:    "Loaded verified institutional snapshot",
				Target:    "Module 01 · Overview",
			},
		},
	}
}
