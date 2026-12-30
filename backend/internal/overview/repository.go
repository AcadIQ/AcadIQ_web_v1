package overview

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/profile"
)

const (
	defaultBriefLabel      = "Executive Brief"
	defaultDataLayerStatus = "SSDF LIVE"
)

// Repository loads institutional overview snapshots.
type Repository interface {
	GetOverview(ctx context.Context, userID string) (Payload, error)
}

// MemoryRepository returns baseline institutional overview data without querying PostgreSQL.
type MemoryRepository struct {
	institutionName string
}

// NewMemoryRepository constructs an in-memory overview Repository with an optional institution name override.
func NewMemoryRepository(institutionName string) *MemoryRepository {
	return &MemoryRepository{institutionName: strings.TrimSpace(institutionName)}
}

// GetOverview returns DefaultOverview() with the configured institution name or DefaultInstitutionName.
func (r *MemoryRepository) GetOverview(_ context.Context, _ string) (Payload, error) {
	payload := DefaultOverview()
	if r != nil && r.institutionName != "" {
		payload.InstitutionName = r.institutionName
	} else {
		payload.InstitutionName = DefaultInstitutionName
	}
	return payload, nil
}

// framework is one report the institution prepares: how many verified items it needs and how much
// it weighs in the overall readiness.
type framework struct {
	code, name, owningUnit string
	target                 int
	weight                 float64
}

var frameworks = []framework{
	{"NAAC", "NAAC Accreditation", "IQAC & Academic Affairs", 12, 25},
	{"NIRF", "NIRF Rankings", "Institutional Ranking Cell", 10, 20},
	{"ESG", "ESG & SDG Disclosures", "Centre for Sustainability & Operations", 10, 15},
	{"AQAR", "AQAR Annual Quality Assurance", "IQAC Quality Secretariat", 8, 15},
	{"IQAC", "IQAC Internal Quality Cell", "IQAC Executive Cell", 8, 15},
	{"GOVERNANCE", "Statutory & Governance", "Registrar & Statutory Compliance", 8, 10},
}

var confidenceBuckets = []struct{ status, label, color string }{
	{"verified", "Verified Data", "#10B981"},
	{"submitted", "Submitted Pending Review", "#154CB3"},
	{"needs_review", "Needs Review", "#F59E0B"},
	{"draft", "Draft / Unsubmitted", "#64748B"},
}

// PGRepository computes the overview from the entered values, inside an RLS-scoped transaction.
type PGRepository struct {
	runner          db.TxRunner
	institutionName string
	cycle           string
}

// NewPGRepository constructs a PostgreSQL-backed overview Repository.
func NewPGRepository(runner db.TxRunner, institutionName, cycle string) *PGRepository {
	name := strings.TrimSpace(institutionName)
	if name == "" {
		name = DefaultInstitutionName
	}
	return &PGRepository{runner: runner, institutionName: name, cycle: cycle}
}

// entryCount summarises the entries of one framework that have one status.
type entryCount struct {
	framework, status string
	entries, items    int64
	lastActivity      time.Time
	lastUpdate        time.Time
}

// GetOverview counts the entered values and derives every figure from those counts.
func (r *PGRepository) GetOverview(ctx context.Context, userID string) (Payload, error) {
	if r == nil || r.runner == nil {
		return Payload{}, db.ErrPoolUnavailable
	}
	const query = `
		SELECT framework, status, count(*), count(DISTINCT item_id),
		       max(COALESCE(verified_at, created_at)), max(updated_at)
		FROM app.v_entries s
		WHERE (app.current_is_admin() OR EXISTS (
				SELECT 1 FROM app.v_assignments a
				WHERE a.item_id = s.item_id AND a.user_id = app.current_user_id()
				  AND a.revoked_at IS NULL AND (a.ends_on IS NULL OR a.ends_on >= app.today())))
		GROUP BY framework, status
	`
	var counts []entryCount
	var institutionName string
	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, query)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var c entryCount
			if err := rows.Scan(&c.framework, &c.status, &c.entries, &c.items, &c.lastActivity, &c.lastUpdate); err != nil {
				return err
			}
			counts = append(counts, c)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		rows.Close()
		institutionName, err = profile.CollegeName(ctx, tx, r.institutionName)
		return err
	})
	if err != nil {
		return Payload{}, err
	}

	out := summarize(counts, time.Now())
	out.InstitutionName = institutionName
	out.BriefLabel = defaultBriefLabel
	out.ReportingCycle = r.cycle
	out.DataLayerStatus = defaultDataLayerStatus
	return out, nil
}

// summarize turns the counts into the figures on the overview page. now is used as the last update
// while nothing has been entered.
func summarize(counts []entryCount, now time.Time) Payload {
	readiness := make([]FrameworkReadinessItem, 0, len(frameworks))
	byStatus := map[string]int64{}
	var kpis overviewKPIsRow
	var weighted, weights float64
	var lastUpdate time.Time

	for _, c := range counts {
		byStatus[c.status] += c.entries
		kpis.TotalSubmissions += c.entries
		if c.lastUpdate.After(lastUpdate) {
			lastUpdate = c.lastUpdate
		}
	}
	kpis.VerifiedSubmissions = byStatus["verified"]
	kpis.PendingReviewCount = byStatus["submitted"] + byStatus["needs_review"]

	for _, f := range frameworks {
		var total, verified, pending, verifiedItems int
		var lastActivity time.Time
		for _, c := range counts {
			if c.framework != f.code {
				continue
			}
			total += int(c.entries)
			switch c.status {
			case "verified":
				verified, verifiedItems = int(c.entries), int(c.items)
			case "submitted", "needs_review":
				pending += int(c.entries)
			}
			if c.lastActivity.After(lastActivity) {
				lastActivity = c.lastActivity
			}
		}
		score := roundTenth(min(100, float64(verifiedItems)*100/float64(f.target)))
		weighted += score * f.weight
		weights += f.weight
		lastSynced := ""
		if !lastActivity.IsZero() {
			lastSynced = lastActivity.UTC().Format(time.RFC3339)
		}
		readiness = append(readiness, FrameworkReadinessItem{
			ID:                  strings.ToLower(f.code),
			Name:                f.name,
			ShortCode:           f.code,
			ScorePct:            score,
			Status:              DeriveReadinessStatus(score),
			SharedElementsCount: total,
			OpenGapsCount:       max(0, f.target-verifiedItems),
			OwningUnit:          f.owningUnit,
			LastSyncedAt:        lastSynced,
			TargetElements:      intPtr(f.target),
			VerifiedCount:       intPtr(verified),
			PendingCount:        intPtr(pending),
		})
	}
	kpis.OverallReadinessPct = weighted / weights

	var counted int64
	for _, b := range confidenceBuckets {
		counted += byStatus[b.status]
	}
	mix := make([]DataConfidenceSegment, 0, len(confidenceBuckets))
	for _, b := range confidenceBuckets {
		share := 0.0
		if counted > 0 {
			share = roundTenth(float64(byStatus[b.status]) * 100 / float64(counted))
		}
		mix = append(mix, DataConfidenceSegment{
			ID: b.status, Label: b.label, Percentage: share, Color: b.color, ElementCount: intPtr(int(byStatus[b.status])),
		})
	}

	if lastUpdate.IsZero() {
		lastUpdate = now
	}
	return Payload{
		KPIs:               buildEmpiricalKPIs(kpis),
		FrameworkReadiness: readiness,
		KeyObservations:    []KeyObservationItem{},
		DataConfidenceMix:  mix,
		LastUpdated:        lastUpdate.UTC().Format(time.RFC3339),
	}
}

func roundTenth(v float64) float64 {
	return math.Round(v*10) / 10
}

type overviewKPIsRow struct {
	OverallReadinessPct float64
	VerifiedSubmissions int64
	TotalSubmissions    int64
	PendingReviewCount  int64
}

func buildEmpiricalKPIs(row overviewKPIsRow) []KpiMetric {
	readinessPct := roundTenth(row.OverallReadinessPct)
	readinessTone := "neutral"
	if row.TotalSubmissions > 0 {
		if readinessPct >= 80 {
			readinessTone = "positive"
		} else if readinessPct < 60 {
			readinessTone = "negative"
		}
	}

	verifiedUnit := ""
	verifiedSubtext := "No submissions yet"
	verifiedTone := "neutral"
	if row.TotalSubmissions > 0 {
		verifiedUnit = fmt.Sprintf("/ %d", row.TotalSubmissions)
		verifiedSubtext = fmt.Sprintf("%d of %d submissions verified", row.VerifiedSubmissions, row.TotalSubmissions)
		if row.VerifiedSubmissions > 0 {
			verifiedTone = "positive"
		}
	}

	pendingSubtext := "Review queue clear"
	pendingTone := "positive"
	if row.PendingReviewCount > 0 {
		pendingSubtext = "Submitted & needs review"
		pendingTone = "negative"
	}

	return []KpiMetric{
		{
			ID:        "overall-readiness",
			Label:     "Overall Readiness",
			Value:     readinessPct,
			Unit:      "%",
			Subtext:   fmt.Sprintf("Across %d frameworks", len(frameworks)),
			DeltaTone: readinessTone,
			Accent:    "primary",
		},
		{
			ID:        "verified-records",
			Label:     "Verified Records",
			Value:     row.VerifiedSubmissions,
			Unit:      verifiedUnit,
			Subtext:   verifiedSubtext,
			DeltaTone: verifiedTone,
			Accent:    "blue",
		},
		{
			ID:        "pending-review",
			Label:     "Pending Review",
			Value:     row.PendingReviewCount,
			Subtext:   pendingSubtext,
			DeltaTone: pendingTone,
			Accent:    "gold",
		},
	}
}
