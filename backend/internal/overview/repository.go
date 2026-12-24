package overview

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

const (
	defaultBriefLabel      = "Executive Brief"
	defaultReportingCycle  = "AY 2025-26"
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

// PGRepository loads live institutional overview snapshots from PostgreSQL via RLS-scoped transactions.
type PGRepository struct {
	runner                 db.TxRunner
	defaultInstitutionName string
}

// NewPGRepository constructs a PostgreSQL-backed overview Repository.
func NewPGRepository(runner db.TxRunner, defaultInstitutionName string) *PGRepository {
	return &PGRepository{
		runner:                 runner,
		defaultInstitutionName: strings.TrimSpace(defaultInstitutionName),
	}
}

type overviewKPIsRow struct {
	OverallReadinessPct       float64
	VerifiedSubmissions       int64
	TotalSubmissions          int64
	PendingReviewCount        int64
	OpenObservationsCount     int64
	CriticalObservationsCount int64
	ActiveFrameworksCount     int64
}

// GetOverview queries Module 01 settings, views, and observations inside an RLS-scoped transaction.
func (r *PGRepository) GetOverview(ctx context.Context, userID string) (Payload, error) {
	if r == nil || r.runner == nil {
		return Payload{}, db.ErrPoolUnavailable
	}

	out := Payload{
		KPIs:               make([]KpiMetric, 0),
		FrameworkReadiness: make([]FrameworkReadinessItem, 0),
		KeyObservations:    make([]KeyObservationItem, 0),
		DataConfidenceMix:  make([]DataConfidenceSegment, 0),
	}

	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		autoDeriveKPIs, err := r.loadInstitutionSettings(ctx, tx, &out)
		if err != nil {
			return err
		}

		kpis, err := r.loadKPIs(ctx, tx, autoDeriveKPIs)
		if err != nil {
			return err
		}
		out.KPIs = kpis

		frameworks, err := loadFrameworkReadiness(ctx, tx)
		if err != nil {
			return err
		}
		out.FrameworkReadiness = frameworks

		mix, err := loadDataConfidenceMix(ctx, tx)
		if err != nil {
			return err
		}
		out.DataConfidenceMix = mix

		observations, err := loadExecutiveObservations(ctx, tx)
		if err != nil {
			return err
		}
		out.KeyObservations = observations

		lastUpdated, err := loadLastUpdated(ctx, tx)
		if err != nil {
			return err
		}
		out.LastUpdated = lastUpdated.UTC().Format(time.RFC3339)

		return nil
	})
	if err != nil {
		return Payload{}, err
	}

	return out, nil
}

func (r *PGRepository) loadInstitutionSettings(ctx context.Context, tx pgx.Tx, out *Payload) (bool, error) {
	var (
		instName        = DefaultInstitutionName
		briefLabel      = defaultBriefLabel
		reportingCycle  = defaultReportingCycle
		dataLayerStatus = defaultDataLayerStatus
		autoDeriveKPIs  = true
		updatedAt       time.Time
	)

	const settingsQuery = `
		SELECT
			institution_name,
			brief_label,
			reporting_cycle,
			data_layer_status,
			auto_derive_kpis,
			updated_at
		FROM public.institution_settings
		WHERE id = 1
	`
	err := tx.QueryRow(ctx, settingsQuery).Scan(
		&instName,
		&briefLabel,
		&reportingCycle,
		&dataLayerStatus,
		&autoDeriveKPIs,
		&updatedAt,
	)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return false, err
	}

	out.InstitutionName = r.resolveInstitutionName(instName)
	out.BriefLabel = briefLabel
	out.ReportingCycle = reportingCycle
	out.DataLayerStatus = dataLayerStatus
	return autoDeriveKPIs, nil
}

func (r *PGRepository) resolveInstitutionName(dbName string) string {
	trimmed := strings.TrimSpace(dbName)
	if (trimmed == "" || trimmed == DefaultInstitutionName) && r.defaultInstitutionName != "" {
		return r.defaultInstitutionName
	}
	if trimmed != "" {
		return trimmed
	}
	return DefaultInstitutionName
}

func (r *PGRepository) loadKPIs(ctx context.Context, tx pgx.Tx, autoDeriveKPIs bool) ([]KpiMetric, error) {
	if !autoDeriveKPIs {
		const overrideQuery = `
			SELECT kpis_override
			FROM public.control_state_extensions
			WHERE id = 1
		`
		var rawOverride []byte
		err := tx.QueryRow(ctx, overrideQuery).Scan(&rawOverride)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		if trimmed := bytes.TrimSpace(rawOverride); len(trimmed) > 0 {
			var overrides []KpiMetric
			if err := json.Unmarshal(trimmed, &overrides); err == nil && len(overrides) > 0 {
				return overrides, nil
			}
		}
	}

	const kpisQuery = `
		SELECT
			overall_readiness_pct,
			verified_submissions,
			total_submissions,
			pending_review_count,
			open_observations_count,
			critical_observations_count,
			active_frameworks_count
		FROM public.v_overview_kpis
	`
	var row overviewKPIsRow
	err := tx.QueryRow(ctx, kpisQuery).Scan(
		&row.OverallReadinessPct,
		&row.VerifiedSubmissions,
		&row.TotalSubmissions,
		&row.PendingReviewCount,
		&row.OpenObservationsCount,
		&row.CriticalObservationsCount,
		&row.ActiveFrameworksCount,
	)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}

	return buildEmpiricalKPIs(row), nil
}

func buildEmpiricalKPIs(row overviewKPIsRow) []KpiMetric {
	readinessPct := math.Round(row.OverallReadinessPct*10) / 10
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

	obsSubtext := "No critical flags"
	obsDelta := ""
	obsTone := "positive"
	if row.CriticalObservationsCount > 0 {
		obsSubtext = fmt.Sprintf("%d critical", row.CriticalObservationsCount)
		obsDelta = obsSubtext
		obsTone = "negative"
	} else if row.OpenObservationsCount > 0 {
		obsSubtext = "Active executive brief items"
		obsTone = "neutral"
	}

	return []KpiMetric{
		{
			ID:        "overall-readiness",
			Label:     "Overall Readiness",
			Value:     readinessPct,
			Unit:      "%",
			Subtext:   fmt.Sprintf("Across %d active frameworks", row.ActiveFrameworksCount),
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
		{
			ID:        "open-observations",
			Label:     "Open Observations",
			Value:     row.OpenObservationsCount,
			Subtext:   obsSubtext,
			Delta:     obsDelta,
			DeltaTone: obsTone,
			Accent:    "gold",
		},
	}
}

func loadFrameworkReadiness(ctx context.Context, tx pgx.Tx) ([]FrameworkReadinessItem, error) {
	const query = `
		SELECT
			id::text,
			code,
			name,
			owning_unit,
			target_elements,
			verified_count,
			submitted_count,
			needs_review_count,
			total_count,
			open_gaps_count,
			score_pct,
			status::text,
			last_synced_at
		FROM public.v_framework_readiness
		WHERE is_active = true
		ORDER BY display_order ASC, code ASC
	`
	rows, err := tx.Query(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]FrameworkReadinessItem, 0)
	for rows.Next() {
		var (
			id, code, name, owningUnit, status string
			targetElements, openGapsCount      int
			verifiedCount, submittedCount      int64
			needsReviewCount, totalCount       int64
			scorePct                           float64
			lastSyncedAt                       *time.Time
		)
		if err := rows.Scan(
			&id,
			&code,
			&name,
			&owningUnit,
			&targetElements,
			&verifiedCount,
			&submittedCount,
			&needsReviewCount,
			&totalCount,
			&openGapsCount,
			&scorePct,
			&status,
			&lastSyncedAt,
		); err != nil {
			return nil, err
		}

		if status == "" {
			status = DeriveReadinessStatus(scorePct)
		}
		lastSyncedStr := ""
		if lastSyncedAt != nil && !lastSyncedAt.IsZero() {
			lastSyncedStr = lastSyncedAt.UTC().Format(time.RFC3339)
		}

		items = append(items, FrameworkReadinessItem{
			ID:                  id,
			Name:                name,
			ShortCode:           code,
			ScorePct:            scorePct,
			Status:              status,
			SharedElementsCount: int(totalCount),
			OpenGapsCount:       openGapsCount,
			OwningUnit:          owningUnit,
			LastSyncedAt:        lastSyncedStr,
			TargetElements:      intPtr(targetElements),
			VerifiedCount:       intPtr(int(verifiedCount)),
			PendingCount:        intPtr(int(submittedCount + needsReviewCount)),
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

func loadDataConfidenceMix(ctx context.Context, tx pgx.Tx) ([]DataConfidenceSegment, error) {
	const query = `
		SELECT
			id,
			label,
			percentage,
			color,
			element_count
		FROM public.v_data_confidence_mix
		ORDER BY CASE id
			WHEN 'verified' THEN 1
			WHEN 'submitted' THEN 2
			WHEN 'needs_review' THEN 3
			WHEN 'draft' THEN 4
			ELSE 5
		END ASC
	`
	rows, err := tx.Query(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	segments := make([]DataConfidenceSegment, 0)
	for rows.Next() {
		var (
			id, label, color string
			percentage       float64
			elementCount     int64
		)
		if err := rows.Scan(&id, &label, &percentage, &color, &elementCount); err != nil {
			return nil, err
		}
		segments = append(segments, DataConfidenceSegment{
			ID:           id,
			Label:        label,
			Percentage:   percentage,
			Color:        color,
			ElementCount: intPtr(int(elementCount)),
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return segments, nil
}

func loadExecutiveObservations(ctx context.Context, tx pgx.Tx) ([]KeyObservationItem, error) {
	const query = `
		SELECT
			id::text,
			severity::text,
			title,
			description,
			framework_tags,
			owning_unit,
			status::text,
			created_at
		FROM public.executive_observations
		WHERE status IN ('open', 'acknowledged')
		ORDER BY CASE severity
			WHEN 'critical' THEN 1
			WHEN 'warning' THEN 2
			WHEN 'info' THEN 3
			ELSE 4
		END ASC, created_at DESC
		LIMIT 20
	`
	rows, err := tx.Query(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]KeyObservationItem, 0)
	for rows.Next() {
		var (
			id, severity, title, description, owningUnit, status string
			tags                                                 []string
			createdAt                                            time.Time
		)
		if err := rows.Scan(
			&id,
			&severity,
			&title,
			&description,
			&tags,
			&owningUnit,
			&status,
			&createdAt,
		); err != nil {
			return nil, err
		}

		createdAtStr := ""
		if !createdAt.IsZero() {
			createdAtStr = createdAt.UTC().Format(time.RFC3339)
		}

		var copiedTags []string
		if len(tags) > 0 {
			copiedTags = make([]string, len(tags))
			copy(copiedTags, tags)
		}

		items = append(items, KeyObservationItem{
			ID:            id,
			Severity:      severity,
			Title:         title,
			Description:   description,
			FrameworkTags: copiedTags,
			OwningUnit:    owningUnit,
			Status:        status,
			CreatedAt:     createdAtStr,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

func loadLastUpdated(ctx context.Context, tx pgx.Tx) (time.Time, error) {
	const query = `
		SELECT COALESCE(
			GREATEST(
				(SELECT MAX(updated_at) FROM public.institution_settings WHERE id = 1),
				(SELECT MAX(updated_at) FROM public.submissions),
				(SELECT MAX(updated_at) FROM public.executive_observations)
			),
			now()
		)
	`
	var lastUpdated time.Time
	if err := tx.QueryRow(ctx, query).Scan(&lastUpdated); err != nil {
		return time.Time{}, err
	}
	if lastUpdated.IsZero() {
		return time.Now().UTC(), nil
	}
	return lastUpdated, nil
}
