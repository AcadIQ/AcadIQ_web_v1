package overview

// DefaultInstitutionName is the fallback institution name when no custom name is configured.
const DefaultInstitutionName = "AcadIQ University"

// Payload mirrors frontend InstitutionalOverviewPayload (camelCase, stored in
// public.module1_control_states.state -> 'overview').
type Payload struct {
	InstitutionName    string                   `json:"institutionName"`
	BriefLabel         string                   `json:"briefLabel"`
	DataLayerStatus    string                   `json:"dataLayerStatus"`
	ReportingCycle     string                   `json:"reportingCycle"`
	LastUpdated        string                   `json:"lastUpdated"`
	KPIs               []KpiMetric              `json:"kpis"`
	FrameworkReadiness []FrameworkReadinessItem `json:"frameworkReadiness"`
	KeyObservations    []KeyObservationItem     `json:"keyObservations"`
	DataConfidenceMix  []DataConfidenceSegment  `json:"dataConfidenceMix"`
}

// KpiMetric mirrors frontend KpiMetric.
type KpiMetric struct {
	ID        string `json:"id"`
	Label     string `json:"label"`
	Value     any    `json:"value"`
	Unit      string `json:"unit,omitempty"`
	Subtext   string `json:"subtext,omitempty"`
	Trend     string `json:"trend,omitempty"`
	Delta     string `json:"delta,omitempty"`
	DeltaTone string `json:"deltaTone,omitempty"`
	Accent    string `json:"accent"`
}

// FrameworkReadinessItem mirrors frontend FrameworkReadinessItem.
type FrameworkReadinessItem struct {
	ID                  string  `json:"id"`
	Name                string  `json:"name"`
	ShortCode           string  `json:"shortCode"`
	ScorePct            float64 `json:"scorePct"`
	Status              string  `json:"status"`
	SharedElementsCount int     `json:"sharedElementsCount"`
	OpenGapsCount       int     `json:"openGapsCount"`
	OwningUnit          string  `json:"owningUnit"`
	LastSyncedAt        string  `json:"lastSyncedAt"`
	TargetElements      *int    `json:"targetElements,omitempty"`
	VerifiedCount       *int    `json:"verifiedCount,omitempty"`
	PendingCount        *int    `json:"pendingCount,omitempty"`
}

// KeyObservationItem mirrors frontend KeyObservationItem.
type KeyObservationItem struct {
	ID            string   `json:"id"`
	Severity      string   `json:"severity"`
	Title         string   `json:"title"`
	Description   string   `json:"description"`
	FrameworkTags []string `json:"frameworkTags,omitempty"`
	OwningUnit    string   `json:"owningUnit,omitempty"`
	Status        string   `json:"status,omitempty"`
	CreatedAt     string   `json:"createdAt,omitempty"`
}

// DataConfidenceSegment mirrors frontend DataConfidenceSegment.
type DataConfidenceSegment struct {
	ID           string  `json:"id"`
	Label        string  `json:"label"`
	Percentage   float64 `json:"percentage"`
	Color        string  `json:"color"`
	ElementCount *int    `json:"elementCount,omitempty"`
}

// GoOverviewResponseDTO mirrors frontend GoOverviewResponseDTO (snake_case).
type GoOverviewResponseDTO struct {
	InstitutionName    string                       `json:"institution_name"`
	BriefLabel         string                       `json:"brief_label"`
	DataLayerStatus    string                       `json:"data_layer_status"`
	ReportingCycle     string                       `json:"reporting_cycle"`
	LastUpdated        string                       `json:"last_updated"`
	KPIs               []GoKpiMetricDTO             `json:"kpis"`
	FrameworkReadiness []GoFrameworkReadinessDTO    `json:"framework_readiness"`
	KeyObservations    []GoKeyObservationDTO        `json:"key_observations"`
	DataConfidenceMix  []GoDataConfidenceSegmentDTO `json:"data_confidence_mix"`
}

// GoKpiMetricDTO mirrors frontend GoKpiMetricDTO.
type GoKpiMetricDTO struct {
	ID        string `json:"id"`
	Label     string `json:"label"`
	Value     any    `json:"value"`
	Unit      string `json:"unit,omitempty"`
	Subtext   string `json:"subtext,omitempty"`
	Trend     string `json:"trend,omitempty"`
	Delta     string `json:"delta,omitempty"`
	DeltaTone string `json:"delta_tone,omitempty"`
	Accent    string `json:"accent"`
}

// GoFrameworkReadinessDTO mirrors frontend GoFrameworkReadinessDTO.
type GoFrameworkReadinessDTO struct {
	ID                  string  `json:"id"`
	Name                string  `json:"name"`
	ShortCode           string  `json:"short_code"`
	ScorePct            float64 `json:"score_pct"`
	Status              string  `json:"status,omitempty"`
	SharedElementsCount int     `json:"shared_elements_count"`
	OpenGapsCount       int     `json:"open_gaps_count"`
	OwningUnit          string  `json:"owning_unit"`
	LastSyncedAt        string  `json:"last_synced_at"`
	TargetElements      *int    `json:"target_elements,omitempty"`
	VerifiedCount       *int    `json:"verified_count,omitempty"`
	PendingCount        *int    `json:"pending_count,omitempty"`
}

// GoKeyObservationDTO mirrors frontend GoKeyObservationDTO.
type GoKeyObservationDTO struct {
	ID            string   `json:"id"`
	Severity      string   `json:"severity"`
	Title         string   `json:"title"`
	Description   string   `json:"description"`
	FrameworkTags []string `json:"framework_tags,omitempty"`
	OwningUnit    string   `json:"owning_unit,omitempty"`
	Status        string   `json:"status,omitempty"`
	CreatedAt     string   `json:"created_at,omitempty"`
}

// GoDataConfidenceSegmentDTO mirrors frontend GoDataConfidenceSegmentDTO.
type GoDataConfidenceSegmentDTO struct {
	ID           string  `json:"id"`
	Label        string  `json:"label"`
	Percentage   float64 `json:"percentage"`
	Color        string  `json:"color"`
	ElementCount *int    `json:"element_count,omitempty"`
}

// DeriveReadinessStatus matches frontend deriveReadinessStatus(scorePct).
func DeriveReadinessStatus(scorePct float64) string {
	if scorePct >= 80 {
		return "on_track"
	}
	if scorePct >= 60 {
		return "watch"
	}
	return "at_risk"
}

// ToDTO converts camelCase stored overview state into the snake_case GoOverviewResponseDTO.
func (p Payload) ToDTO() GoOverviewResponseDTO {
	kpis := make([]GoKpiMetricDTO, len(p.KPIs))
	for i, k := range p.KPIs {
		kpis[i] = GoKpiMetricDTO{
			ID:        k.ID,
			Label:     k.Label,
			Value:     k.Value,
			Unit:      k.Unit,
			Subtext:   k.Subtext,
			Trend:     k.Trend,
			Delta:     k.Delta,
			DeltaTone: k.DeltaTone,
			Accent:    k.Accent,
		}
	}

	frameworks := make([]GoFrameworkReadinessDTO, len(p.FrameworkReadiness))
	for i, f := range p.FrameworkReadiness {
		status := f.Status
		if status == "" {
			status = DeriveReadinessStatus(f.ScorePct)
		}
		frameworks[i] = GoFrameworkReadinessDTO{
			ID:                  f.ID,
			Name:                f.Name,
			ShortCode:           f.ShortCode,
			ScorePct:            f.ScorePct,
			Status:              status,
			SharedElementsCount: f.SharedElementsCount,
			OpenGapsCount:       f.OpenGapsCount,
			OwningUnit:          f.OwningUnit,
			LastSyncedAt:        f.LastSyncedAt,
			TargetElements:      cloneIntPtr(f.TargetElements),
			VerifiedCount:       cloneIntPtr(f.VerifiedCount),
			PendingCount:        cloneIntPtr(f.PendingCount),
		}
	}

	observations := make([]GoKeyObservationDTO, len(p.KeyObservations))
	for i, o := range p.KeyObservations {
		var tags []string
		if len(o.FrameworkTags) > 0 {
			tags = make([]string, len(o.FrameworkTags))
			copy(tags, o.FrameworkTags)
		}
		observations[i] = GoKeyObservationDTO{
			ID:            o.ID,
			Severity:      o.Severity,
			Title:         o.Title,
			Description:   o.Description,
			FrameworkTags: tags,
			OwningUnit:    o.OwningUnit,
			Status:        o.Status,
			CreatedAt:     o.CreatedAt,
		}
	}

	segments := make([]GoDataConfidenceSegmentDTO, len(p.DataConfidenceMix))
	for i, s := range p.DataConfidenceMix {
		var elemCount *int
		if s.ElementCount != nil {
			v := *s.ElementCount
			elemCount = &v
		}
		segments[i] = GoDataConfidenceSegmentDTO{
			ID:           s.ID,
			Label:        s.Label,
			Percentage:   s.Percentage,
			Color:        s.Color,
			ElementCount: elemCount,
		}
	}

	return GoOverviewResponseDTO{
		InstitutionName:    p.InstitutionName,
		BriefLabel:         p.BriefLabel,
		DataLayerStatus:    p.DataLayerStatus,
		ReportingCycle:     p.ReportingCycle,
		LastUpdated:        p.LastUpdated,
		KPIs:               kpis,
		FrameworkReadiness: frameworks,
		KeyObservations:    observations,
		DataConfidenceMix:  segments,
	}
}

// ToPayload converts a snake_case GoOverviewResponseDTO (from app.get_overview_json) into camelCase Payload.
func (d GoOverviewResponseDTO) ToPayload() Payload {
	kpis := make([]KpiMetric, len(d.KPIs))
	for i, k := range d.KPIs {
		kpis[i] = KpiMetric{
			ID:        k.ID,
			Label:     k.Label,
			Value:     k.Value,
			Unit:      k.Unit,
			Subtext:   k.Subtext,
			Trend:     k.Trend,
			Delta:     k.Delta,
			DeltaTone: k.DeltaTone,
			Accent:    k.Accent,
		}
	}

	frameworks := make([]FrameworkReadinessItem, len(d.FrameworkReadiness))
	for i, f := range d.FrameworkReadiness {
		status := f.Status
		if status == "" {
			status = DeriveReadinessStatus(f.ScorePct)
		}
		frameworks[i] = FrameworkReadinessItem{
			ID:                  f.ID,
			Name:                f.Name,
			ShortCode:           f.ShortCode,
			ScorePct:            f.ScorePct,
			Status:              status,
			SharedElementsCount: f.SharedElementsCount,
			OpenGapsCount:       f.OpenGapsCount,
			OwningUnit:          f.OwningUnit,
			LastSyncedAt:        f.LastSyncedAt,
			TargetElements:      cloneIntPtr(f.TargetElements),
			VerifiedCount:       cloneIntPtr(f.VerifiedCount),
			PendingCount:        cloneIntPtr(f.PendingCount),
		}
	}

	observations := make([]KeyObservationItem, len(d.KeyObservations))
	for i, o := range d.KeyObservations {
		var tags []string
		if len(o.FrameworkTags) > 0 {
			tags = make([]string, len(o.FrameworkTags))
			copy(tags, o.FrameworkTags)
		}
		observations[i] = KeyObservationItem{
			ID:            o.ID,
			Severity:      o.Severity,
			Title:         o.Title,
			Description:   o.Description,
			FrameworkTags: tags,
			OwningUnit:    o.OwningUnit,
			Status:        o.Status,
			CreatedAt:     o.CreatedAt,
		}
	}

	segments := make([]DataConfidenceSegment, len(d.DataConfidenceMix))
	for i, s := range d.DataConfidenceMix {
		var elemCount *int
		if s.ElementCount != nil {
			v := *s.ElementCount
			elemCount = &v
		}
		segments[i] = DataConfidenceSegment{
			ID:           s.ID,
			Label:        s.Label,
			Percentage:   s.Percentage,
			Color:        s.Color,
			ElementCount: elemCount,
		}
	}

	return Payload{
		InstitutionName:    d.InstitutionName,
		BriefLabel:         d.BriefLabel,
		DataLayerStatus:    d.DataLayerStatus,
		ReportingCycle:     d.ReportingCycle,
		LastUpdated:        d.LastUpdated,
		KPIs:               kpis,
		FrameworkReadiness: frameworks,
		KeyObservations:    observations,
		DataConfidenceMix:  segments,
	}
}

func intPtr(v int) *int {
	return &v
}

func cloneIntPtr(src *int) *int {
	if src == nil {
		return nil
	}
	v := *src
	return &v
}

// DefaultOverview returns a baseline institutional overview payload.
func DefaultOverview() Payload {
	return Payload{
		InstitutionName: DefaultInstitutionName,
		BriefLabel:      "Institutional Intelligence Platform — Confidential working brief",
		DataLayerStatus: "Live Data Layer",
		ReportingCycle:  "AY 2025–26 · Q3",
		LastUpdated:     "2026-04-08T09:15:00Z",
		KPIs: []KpiMetric{
			{
				ID:        "overall-readiness",
				Label:     "Overall Readiness",
				Value:     82,
				Unit:      "/ 100",
				Trend:     "▲ 4 pts vs last quarter",
				Delta:     "▲ 4 pts vs last quarter",
				DeltaTone: "positive",
				Subtext:   "▲ 4 pts vs last quarter",
				Accent:    "primary",
			},
			{
				ID:      "frameworks-tracked",
				Label:   "Frameworks Tracked",
				Value:   5,
				Subtext: "NAAC · NIRF · ESG · AQAR · IQAC",
				Accent:  "blue",
			},
			{
				ID:        "open-gaps",
				Label:     "Open Gaps",
				Value:     17,
				Subtext:   "6 high priority",
				Delta:     "6 high priority",
				DeltaTone: "negative",
				Accent:    "gold",
			},
			{
				ID:      "data-confidence",
				Label:   "Data Confidence",
				Value:   "71%",
				Subtext: "verified from source systems",
				Accent:  "blue",
			},
			{
				ID:      "modules-live",
				Label:   "Modules Live",
				Value:   "15 / 15",
				Subtext: "shared master data platform",
				Accent:  "blue",
			},
		},
		FrameworkReadiness: []FrameworkReadinessItem{
			{
				ID:                  "naac",
				Name:                "NAAC Accreditation",
				ShortCode:           "NAAC",
				ScorePct:            85,
				Status:              "on_track",
				SharedElementsCount: 57,
				OpenGapsCount:       4,
				OwningUnit:          "IQAC & Academic Affairs",
				LastSyncedAt:        "2026-04-08T08:45:00Z",
			},
			{
				ID:                  "nirf",
				Name:                "NIRF Rankings",
				ShortCode:           "NIRF",
				ScorePct:            82,
				Status:              "on_track",
				SharedElementsCount: 42,
				OpenGapsCount:       3,
				OwningUnit:          "Institutional Ranking Cell",
				LastSyncedAt:        "2026-04-08T08:50:00Z",
			},
			{
				ID:                  "esg-sdg",
				Name:                "ESG & SDG Disclosures",
				ShortCode:           "ESG / SDG",
				ScorePct:            68,
				Status:              "watch",
				SharedElementsCount: 29,
				OpenGapsCount:       5,
				OwningUnit:          "Centre for Sustainability & Operations",
				LastSyncedAt:        "2026-04-07T16:30:00Z",
			},
			{
				ID:                  "aqar-iqac",
				Name:                "AQAR & IQAC Reporting",
				ShortCode:           "AQAR / IQAC",
				ScorePct:            88,
				Status:              "on_track",
				SharedElementsCount: 51,
				OpenGapsCount:       2,
				OwningUnit:          "IQAC Quality Secretariat",
				LastSyncedAt:        "2026-04-08T09:05:00Z",
			},
			{
				ID:                  "governance",
				Name:                "Statutory & Governance",
				ShortCode:           "Governance",
				ScorePct:            74,
				Status:              "watch",
				SharedElementsCount: 24,
				OpenGapsCount:       3,
				OwningUnit:          "Registrar & Statutory Compliance",
				LastSyncedAt:        "2026-04-08T07:20:00Z",
			},
		},
		KeyObservations: []KeyObservationItem{
			{
				ID:            "obs-phd-faculty-sync",
				Severity:      "positive",
				Title:         "PhD faculty count shared live across NAAC, NIRF, ESG",
				Description:   "HRMS single-source verification now feeds faculty headcount, doctoral qualification proofs, and designation splits simultaneously into NAAC Criterion 2, NIRF RP/FSR, and ESG workforce tables with zero manual reconciliation.",
				FrameworkTags: []string{"NAAC", "NIRF", "ESG"},
				OwningUnit:    "Human Resources & IQAC",
			},
			{
				ID:            "obs-esg-manual-logs",
				Severity:      "warning",
				Title:         "ESG & Sustainability trails due to manual environmental data",
				Description:   "Campus energy consumption, water recycling, and waste diversion logs are still submitted via monthly spreadsheets pending automated utility meter and IoT sensor feed integration.",
				FrameworkTags: []string{"ESG / SDG"},
				OwningUnit:    "Centre for Sustainability & Operations",
			},
			{
				ID:            "obs-criterion-3-gaps",
				Severity:      "critical",
				Title:         "6 evidence gaps in Criterion 3 unresolved past deadline",
				Description:   "Research, Innovations & Extension artifacts—covering extramural grant sanction letters, consultancy revenue proofs, and MoU activity records—are awaiting department-level verification sign-off.",
				FrameworkTags: []string{"NAAC", "AQAR"},
				OwningUnit:    "Office of Research & Criterion 3 Leads",
			},
		},
		DataConfidenceMix: []DataConfidenceSegment{
			{
				ID:           "verified",
				Label:        "Verified",
				Percentage:   71,
				Color:        "#011F7B",
				ElementCount: intPtr(144),
			},
			{
				ID:           "needs_review",
				Label:        "Needs review",
				Percentage:   18,
				Color:        "#FFBA09",
				ElementCount: intPtr(37),
			},
			{
				ID:           "unverified",
				Label:        "Unverified",
				Percentage:   11,
				Color:        "#64748B",
				ElementCount: intPtr(22),
			},
		},
	}
}
