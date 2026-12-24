package admin

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/overview"
)

const (
	defaultInstitutionName = "AcadIQ University"
	defaultBriefLabel      = "Executive Brief"
	defaultReportingCycle  = "AY 2025-26"
	defaultDataLayerStatus = "SSDF LIVE"
	auditLogLimit          = 25
)

var (
	// ErrAccountInactive indicates a missing or inactive user account.
	ErrAccountInactive = errors.New("account is not active")
	// ErrObservationNotFound indicates the target executive observation does not exist.
	ErrObservationNotFound = errors.New("observation not found")
	// ErrInvalidObservationID indicates a malformed observation UUID.
	ErrInvalidObservationID = errors.New("invalid observation id")
)

// Repository provides identity/RBAC profile, control-state, and executive observation persistence.
type Repository interface {
	GetMe(ctx context.Context, userID string) (MeResponse, error)
	GetControlState(ctx context.Context, userID string) (AcadIQControlState, error)
	UpsertControlState(ctx context.Context, userID string, state AcadIQControlState) (AcadIQControlState, error)
	CreateObservation(ctx context.Context, userID string, input CreateObservationInput) (ObservationRecord, error)
	UpdateObservation(ctx context.Context, userID, id string, patch UpdateObservationPatch) (ObservationRecord, error)
	DeleteObservation(ctx context.Context, userID, id string) error
}

// PGRepository implements Repository using ssdf_app RLS transactions.
type PGRepository struct {
	runner          db.TxRunner
	institutionName string
}

// NewPGRepository creates an admin Repository backed by runner and configured institutionName.
func NewPGRepository(runner db.TxRunner, institutionName string) *PGRepository {
	name := strings.TrimSpace(institutionName)
	if name == "" {
		name = defaultInstitutionName
	}
	return &PGRepository{
		runner:          runner,
		institutionName: name,
	}
}

// GetMe fetches the caller's profile from public.users and canonical role permissions.
func (r *PGRepository) GetMe(ctx context.Context, userID string) (MeResponse, error) {
	if r == nil || r.runner == nil {
		return MeResponse{}, db.ErrPoolUnavailable
	}

	var out MeResponse
	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		const userQuery = `
			SELECT
				id::text,
				full_name,
				username,
				email,
				role::text,
				active,
				must_change_password,
				temp_password_expires_at
			FROM public.users
			WHERE id = (SELECT app.current_user_id())
		`
		err := tx.QueryRow(ctx, userQuery).Scan(
			&out.UserID,
			&out.FullName,
			&out.Username,
			&out.Email,
			&out.Role,
			&out.Active,
			&out.MustChangePassword,
			&out.TempPasswordExpiresAt,
		)
		out.IsAdmin = out.Role == "admin"
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrAccountInactive
			}
			return err
		}

		if !out.Active {
			return ErrAccountInactive
		}
		return nil
	})
	if err != nil {
		return MeResponse{}, err
	}

	out.InstitutionName = r.institutionName
	authPerms := auth.PermissionsForRole(out.Role)
	perms := make([]PermissionDTO, len(authPerms))
	for i, p := range authPerms {
		perms[i] = PermissionDTO{Action: p.Action, Resource: p.Resource}
	}
	out.Permissions = perms
	return out, nil
}

// GetControlState loads the live AcadIQControlState from PostgreSQL inside an RLS-scoped transaction.
func (r *PGRepository) GetControlState(ctx context.Context, userID string) (AcadIQControlState, error) {
	if r == nil || r.runner == nil {
		return AcadIQControlState{}, db.ErrPoolUnavailable
	}

	var state AcadIQControlState
	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		var txErr error
		state, txErr = getControlStateTx(ctx, tx, r.institutionName)
		return txErr
	})
	if err != nil {
		return AcadIQControlState{}, err
	}
	return state, nil
}

// UpsertControlState persists AcadIQControlState atomically in PostgreSQL and returns the freshly hydrated state.
func (r *PGRepository) UpsertControlState(ctx context.Context, userID string, state AcadIQControlState) (AcadIQControlState, error) {
	if r == nil || r.runner == nil {
		return AcadIQControlState{}, db.ErrPoolUnavailable
	}

	var persisted AcadIQControlState
	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		if err := upsertInstitutionSettingsTx(ctx, tx, userID, state); err != nil {
			return err
		}
		if err := upsertModulesTx(ctx, tx, state.Modules); err != nil {
			return err
		}
		if err := upsertValidationGatesTx(ctx, tx, state.ValidationGates); err != nil {
			return err
		}
		obsCount, err := syncObservationsTx(ctx, tx, userID, state.Overview.KeyObservations)
		if err != nil {
			return err
		}
		if err := upsertExtensionsTx(ctx, tx, userID, state); err != nil {
			return err
		}

		detailJSON, err := json.Marshal(map[string]any{
			"auto_derive_kpis":       state.AutoDeriveKpis,
			"modules_count":          len(state.Modules),
			"validation_gates_count": len(state.ValidationGates),
			"observations_count":     obsCount,
		})
		if err != nil {
			return fmt.Errorf("marshal control_state audit detail: %w", err)
		}
		if err := insertAuditLogTx(ctx, tx, userID, "control_state.updated", "control_state", "1", detailJSON); err != nil {
			return err
		}

		var loadErr error
		persisted, loadErr = getControlStateTx(ctx, tx, r.institutionName)
		return loadErr
	})
	if err != nil {
		return AcadIQControlState{}, err
	}
	return persisted, nil
}

// CreateObservation inserts a new row into public.executive_observations and records an audit event.
func (r *PGRepository) CreateObservation(ctx context.Context, userID string, input CreateObservationInput) (ObservationRecord, error) {
	if r == nil || r.runner == nil {
		return ObservationRecord{}, db.ErrPoolUnavailable
	}

	tags := input.FrameworkTags
	if tags == nil {
		tags = []string{}
	}

	var created ObservationRecord
	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		const query = `
			INSERT INTO public.executive_observations (
				severity,
				title,
				description,
				framework_tags,
				owning_unit,
				status,
				created_by,
				resolved_by,
				resolved_at
			) VALUES (
				$1::public.observation_severity,
				$2,
				$3,
				$4,
				$5,
				$6::public.observation_status,
				$7::uuid,
				CASE WHEN $6::text = 'resolved' THEN $7::uuid ELSE NULL END,
				CASE WHEN $6::text = 'resolved' THEN now() ELSE NULL END
			)
			RETURNING
				id::text,
				severity::text,
				title,
				description,
				framework_tags,
				owning_unit,
				status::text,
				created_by::text,
				resolved_by::text,
				resolved_at,
				created_at,
				updated_at
		`
		if err := scanObservationRecord(
			tx.QueryRow(ctx, query,
				input.Severity,
				input.Title,
				input.Description,
				tags,
				input.OwningUnit,
				input.Status,
				userID,
			),
			&created,
		); err != nil {
			return err
		}

		detailJSON, err := json.Marshal(map[string]any{
			"severity": created.Severity,
			"status":   created.Status,
			"title":    created.Title,
		})
		if err != nil {
			return fmt.Errorf("marshal observation.created audit detail: %w", err)
		}
		return insertAuditLogTx(ctx, tx, userID, "observation.created", "executive_observation", created.ID, detailJSON)
	})
	if err != nil {
		return ObservationRecord{}, err
	}
	return created, nil
}

// UpdateObservation updates an existing row in public.executive_observations and records an audit event.
func (r *PGRepository) UpdateObservation(ctx context.Context, userID, id string, patch UpdateObservationPatch) (ObservationRecord, error) {
	if r == nil || r.runner == nil {
		return ObservationRecord{}, db.ErrPoolUnavailable
	}
	if !db.IsValidUUID(id) {
		return ObservationRecord{}, ErrInvalidObservationID
	}

	setClauses := make([]string, 0, 8)
	args := make([]any, 0, 8)

	if patch.Severity != nil {
		args = append(args, *patch.Severity)
		setClauses = append(setClauses, fmt.Sprintf("severity = $%d::public.observation_severity", len(args)))
	}
	if patch.Title != nil {
		args = append(args, *patch.Title)
		setClauses = append(setClauses, fmt.Sprintf("title = $%d", len(args)))
	}
	if patch.Description != nil {
		args = append(args, *patch.Description)
		setClauses = append(setClauses, fmt.Sprintf("description = $%d", len(args)))
	}
	if patch.FrameworkTags != nil {
		tags := *patch.FrameworkTags
		if tags == nil {
			tags = []string{}
		}
		args = append(args, tags)
		setClauses = append(setClauses, fmt.Sprintf("framework_tags = $%d", len(args)))
	}
	if patch.OwningUnit != nil {
		args = append(args, *patch.OwningUnit)
		setClauses = append(setClauses, fmt.Sprintf("owning_unit = $%d", len(args)))
	}
	if patch.Status != nil {
		args = append(args, *patch.Status)
		statusIdx := len(args)
		setClauses = append(setClauses, fmt.Sprintf("status = $%d::public.observation_status", statusIdx))
		if *patch.Status == "resolved" {
			args = append(args, userID)
			setClauses = append(setClauses, fmt.Sprintf("resolved_by = $%d::uuid", len(args)))
			setClauses = append(setClauses, "resolved_at = now()")
		} else {
			setClauses = append(setClauses, "resolved_by = NULL")
			setClauses = append(setClauses, "resolved_at = NULL")
		}
	}

	if len(setClauses) == 0 {
		return ObservationRecord{}, errors.New("empty observation update patch")
	}

	args = append(args, id)
	query := fmt.Sprintf(`
		UPDATE public.executive_observations
		SET %s
		WHERE id = $%d::uuid
		RETURNING
			id::text,
			severity::text,
			title,
			description,
			framework_tags,
			owning_unit,
			status::text,
			created_by::text,
			resolved_by::text,
			resolved_at,
			created_at,
			updated_at
	`, strings.Join(setClauses, ", "), len(args))

	var updated ObservationRecord
	err := r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		if err := scanObservationRecord(tx.QueryRow(ctx, query, args...), &updated); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrObservationNotFound
			}
			return err
		}

		detailJSON, err := json.Marshal(map[string]any{
			"severity": updated.Severity,
			"status":   updated.Status,
			"title":    updated.Title,
		})
		if err != nil {
			return fmt.Errorf("marshal observation.updated audit detail: %w", err)
		}
		return insertAuditLogTx(ctx, tx, userID, "observation.updated", "executive_observation", updated.ID, detailJSON)
	})
	if err != nil {
		return ObservationRecord{}, err
	}
	return updated, nil
}

// DeleteObservation removes a row from public.executive_observations and records an audit event.
func (r *PGRepository) DeleteObservation(ctx context.Context, userID, id string) error {
	if r == nil || r.runner == nil {
		return db.ErrPoolUnavailable
	}
	if !db.IsValidUUID(id) {
		return ErrInvalidObservationID
	}

	return r.runner.WithUserTx(ctx, userID, func(tx pgx.Tx) error {
		const deleteQuery = `
			DELETE FROM public.executive_observations
			WHERE id = $1::uuid
		`
		tag, err := tx.Exec(ctx, deleteQuery, id)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrObservationNotFound
		}

		detailJSON, err := json.Marshal(map[string]any{
			"observation_id": id,
		})
		if err != nil {
			return fmt.Errorf("marshal observation.deleted audit detail: %w", err)
		}
		return insertAuditLogTx(ctx, tx, userID, "observation.deleted", "executive_observation", id, detailJSON)
	})
}

func getControlStateTx(ctx context.Context, tx pgx.Tx, configuredInstitutionName string) (AcadIQControlState, error) {
	instName, briefLabel, reportingCycle, dataLayerStatus, autoDeriveKpis, updatedAt, err := loadInstitutionSettingsTx(ctx, tx, configuredInstitutionName)
	if err != nil {
		return AcadIQControlState{}, err
	}
	lastUpdated := updatedAt.UTC().Format(time.RFC3339)

	kpis, err := loadOverviewKPIsTx(ctx, tx)
	if err != nil {
		return AcadIQControlState{}, err
	}
	frameworks, err := loadFrameworkReadinessTx(ctx, tx, lastUpdated)
	if err != nil {
		return AcadIQControlState{}, err
	}
	confidenceMix, err := loadDataConfidenceMixTx(ctx, tx)
	if err != nil {
		return AcadIQControlState{}, err
	}
	observations, err := loadActiveObservationsTx(ctx, tx)
	if err != nil {
		return AcadIQControlState{}, err
	}
	modules, err := loadPlatformModulesTx(ctx, tx)
	if err != nil {
		return AcadIQControlState{}, err
	}
	gates, err := loadValidationGatesTx(ctx, tx)
	if err != nil {
		return AcadIQControlState{}, err
	}
	ext, err := loadControlStateExtensionsTx(ctx, tx)
	if err != nil {
		return AcadIQControlState{}, err
	}

	if !autoDeriveKpis {
		if len(ext.kpisOverride) > 0 {
			kpis = ext.kpisOverride
		}
		if len(ext.frameworkOverrides) > 0 {
			frameworks = ext.frameworkOverrides
		}
	}

	auditLog, err := loadRecentAuditLogTx(ctx, tx)
	if err != nil {
		return AcadIQControlState{}, err
	}

	return AcadIQControlState{
		Version:        1,
		AutoDeriveKpis: autoDeriveKpis,
		Overview: overview.Payload{
			InstitutionName:    instName,
			BriefLabel:         briefLabel,
			DataLayerStatus:    dataLayerStatus,
			ReportingCycle:     reportingCycle,
			LastUpdated:        lastUpdated,
			KPIs:               kpis,
			FrameworkReadiness: frameworks,
			KeyObservations:    observations,
			DataConfidenceMix:  confidenceMix,
		},
		Modules:         modules,
		ValidationGates: gates,
		Connectors:      ext.connectors,
		DomainOwners:    ext.domainOwners,
		AuditLog:        auditLog,
	}, nil
}

func loadInstitutionSettingsTx(ctx context.Context, tx pgx.Tx, configuredInstitutionName string) (string, string, string, string, bool, time.Time, error) {
	const query = `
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
	var (
		instName        string
		briefLabel      string
		reportingCycle  string
		dataLayerStatus string
		autoDeriveKpis  bool
		updatedAt       time.Time
	)
	err := tx.QueryRow(ctx, query).Scan(
		&instName,
		&briefLabel,
		&reportingCycle,
		&dataLayerStatus,
		&autoDeriveKpis,
		&updatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return resolveInstitutionName("", configuredInstitutionName),
				defaultBriefLabel,
				defaultReportingCycle,
				defaultDataLayerStatus,
				true,
				time.Now().UTC(),
				nil
		}
		return "", "", "", "", false, time.Time{}, err
	}

	instName = resolveInstitutionName(instName, configuredInstitutionName)
	if strings.TrimSpace(briefLabel) == "" {
		briefLabel = defaultBriefLabel
	}
	if strings.TrimSpace(reportingCycle) == "" {
		reportingCycle = defaultReportingCycle
	}
	if strings.TrimSpace(dataLayerStatus) == "" {
		dataLayerStatus = defaultDataLayerStatus
	}
	if updatedAt.IsZero() {
		updatedAt = time.Now().UTC()
	}
	return instName, briefLabel, reportingCycle, dataLayerStatus, autoDeriveKpis, updatedAt, nil
}

func loadOverviewKPIsTx(ctx context.Context, tx pgx.Tx) ([]overview.KpiMetric, error) {
	const query = `
		SELECT
			overall_readiness_pct::float8,
			verified_submissions,
			total_submissions,
			pending_review_count,
			open_observations_count,
			critical_observations_count,
			active_frameworks_count
		FROM public.v_overview_kpis
	`
	var (
		overallReadinessPct       float64
		verifiedSubmissions       int64
		totalSubmissions          int64
		pendingReviewCount        int64
		openObservationsCount     int64
		criticalObservationsCount int64
		activeFrameworksCount     int64
	)
	err := tx.QueryRow(ctx, query).Scan(
		&overallReadinessPct,
		&verifiedSubmissions,
		&totalSubmissions,
		&pendingReviewCount,
		&openObservationsCount,
		&criticalObservationsCount,
		&activeFrameworksCount,
	)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}

	readinessScore := math.Round(overallReadinessPct*10) / 10
	readinessTone := "neutral"
	if readinessScore >= 80 {
		readinessTone = "positive"
	}

	pendingTone := "positive"
	if pendingReviewCount > 0 {
		pendingTone = "neutral"
	}

	obsTone := "neutral"
	if criticalObservationsCount > 0 {
		obsTone = "negative"
	}

	return []overview.KpiMetric{
		{
			ID:        "overall-readiness",
			Label:     "Overall Readiness",
			Value:     readinessScore,
			Unit:      "/ 100",
			Subtext:   fmt.Sprintf("%d active frameworks", activeFrameworksCount),
			DeltaTone: readinessTone,
			Accent:    "primary",
		},
		{
			ID:        "verified-records",
			Label:     "Verified Records",
			Value:     int(verifiedSubmissions),
			Unit:      fmt.Sprintf("/ %d", totalSubmissions),
			Subtext:   "verified institutional submissions",
			DeltaTone: "positive",
			Accent:    "blue",
		},
		{
			ID:        "pending-review",
			Label:     "Pending Review",
			Value:     int(pendingReviewCount),
			Subtext:   "awaiting reviewer verification",
			DeltaTone: pendingTone,
			Accent:    "gold",
		},
		{
			ID:        "open-observations",
			Label:     "Open Observations",
			Value:     int(openObservationsCount),
			Subtext:   fmt.Sprintf("%d critical open", criticalObservationsCount),
			DeltaTone: obsTone,
			Accent:    "gold",
		},
	}, nil
}

func loadFrameworkReadinessTx(ctx context.Context, tx pgx.Tx, fallbackTimestamp string) ([]overview.FrameworkReadinessItem, error) {
	const query = `
		SELECT
			id::text,
			code,
			name,
			owning_unit,
			verified_elements_count,
			open_gaps_count,
			score_pct::float8,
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

	items := make([]overview.FrameworkReadinessItem, 0)
	for rows.Next() {
		var (
			id           string
			code         string
			name         string
			owningUnit   string
			verifiedElem int
			openGaps     int
			scorePct     float64
			status       string
			lastSyncedAt *time.Time
		)
		if err := rows.Scan(
			&id,
			&code,
			&name,
			&owningUnit,
			&verifiedElem,
			&openGaps,
			&scorePct,
			&status,
			&lastSyncedAt,
		); err != nil {
			return nil, err
		}
		if strings.TrimSpace(owningUnit) == "" {
			owningUnit = "Unassigned"
		}
		syncedAtStr := fallbackTimestamp
		if lastSyncedAt != nil && !lastSyncedAt.IsZero() {
			syncedAtStr = lastSyncedAt.UTC().Format(time.RFC3339)
		}
		if status == "" {
			status = overview.DeriveReadinessStatus(scorePct)
		}
		items = append(items, overview.FrameworkReadinessItem{
			ID:                  id,
			Name:                name,
			ShortCode:           code,
			ScorePct:            scorePct,
			Status:              status,
			SharedElementsCount: verifiedElem,
			OpenGapsCount:       openGaps,
			OwningUnit:          owningUnit,
			LastSyncedAt:        syncedAtStr,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

func loadDataConfidenceMixTx(ctx context.Context, tx pgx.Tx) ([]overview.DataConfidenceSegment, error) {
	const query = `
		SELECT
			id,
			label,
			percentage::float8,
			color,
			element_count
		FROM public.v_data_confidence_mix
		ORDER BY sort_order ASC
	`
	rows, err := tx.Query(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	segments := make([]overview.DataConfidenceSegment, 0, 4)
	for rows.Next() {
		var (
			id           string
			label        string
			pct          float64
			color        string
			elementCount int64
		)
		if err := rows.Scan(&id, &label, &pct, &color, &elementCount); err != nil {
			return nil, err
		}
		cnt := int(elementCount)
		segments = append(segments, overview.DataConfidenceSegment{
			ID:           id,
			Label:        label,
			Percentage:   pct,
			Color:        color,
			ElementCount: &cnt,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return segments, nil
}

func loadActiveObservationsTx(ctx context.Context, tx pgx.Tx) ([]overview.KeyObservationItem, error) {
	const query = `
		SELECT
			id::text,
			severity::text,
			title,
			description,
			framework_tags,
			owning_unit
		FROM public.executive_observations
		WHERE status IN ('open', 'acknowledged')
		ORDER BY
			CASE severity
				WHEN 'critical' THEN 1
				WHEN 'warning' THEN 2
				ELSE 3
			END ASC,
			created_at DESC,
			id ASC
	`
	rows, err := tx.Query(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	observations := make([]overview.KeyObservationItem, 0)
	for rows.Next() {
		var (
			id         string
			severity   string
			title      string
			desc       string
			tags       []string
			owningUnit string
		)
		if err := rows.Scan(&id, &severity, &title, &desc, &tags, &owningUnit); err != nil {
			return nil, err
		}
		if tags == nil {
			tags = []string{}
		}
		observations = append(observations, overview.KeyObservationItem{
			ID:            id,
			Severity:      mapDBSeverityToOverview(severity),
			Title:         title,
			Description:   desc,
			FrameworkTags: tags,
			OwningUnit:    owningUnit,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return observations, nil
}

func loadPlatformModulesTx(ctx context.Context, tx pgx.Tx) ([]ModuleControlRecord, error) {
	const query = `
		SELECT
			id,
			code,
			slug,
			title,
			href,
			status,
			owner,
			notes
		FROM public.platform_modules
		ORDER BY id ASC
	`
	rows, err := tx.Query(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	modules := make([]ModuleControlRecord, 0, 15)
	for rows.Next() {
		var m ModuleControlRecord
		if err := rows.Scan(&m.ID, &m.Code, &m.Slug, &m.Title, &m.Href, &m.Status, &m.Owner, &m.Notes); err != nil {
			return nil, err
		}
		modules = append(modules, m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return modules, nil
}

func loadValidationGatesTx(ctx context.Context, tx pgx.Tx) ([]ValidationGateControl, error) {
	const query = `
		SELECT
			level,
			name,
			cost_order,
			rule,
			example,
			enabled,
			mode,
			pass_rate_pct::float8
		FROM public.validation_gates
		ORDER BY level ASC
	`
	rows, err := tx.Query(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	gates := make([]ValidationGateControl, 0, 5)
	for rows.Next() {
		var g ValidationGateControl
		if err := rows.Scan(&g.Level, &g.Name, &g.CostOrder, &g.Rule, &g.Example, &g.Enabled, &g.Mode, &g.PassRatePct); err != nil {
			return nil, err
		}
		gates = append(gates, g)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return gates, nil
}

type controlStateExtensions struct {
	connectors         []DataConnectorControl
	domainOwners       []DomainOwnerControl
	kpisOverride       []overview.KpiMetric
	frameworkOverrides []overview.FrameworkReadinessItem
}

func loadControlStateExtensionsTx(ctx context.Context, tx pgx.Tx) (controlStateExtensions, error) {
	out := controlStateExtensions{
		connectors:   make([]DataConnectorControl, 0),
		domainOwners: make([]DomainOwnerControl, 0),
	}

	const query = `
		SELECT
			connectors,
			domain_owners,
			kpis_override,
			framework_overrides
		FROM public.control_state_extensions
		WHERE id = 1
	`
	var (
		connectorsRaw   []byte
		domainOwnersRaw []byte
		kpisOverrideRaw []byte
		fwOverridesRaw  []byte
	)
	err := tx.QueryRow(ctx, query).Scan(
		&connectorsRaw,
		&domainOwnersRaw,
		&kpisOverrideRaw,
		&fwOverridesRaw,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return out, nil
		}
		return controlStateExtensions{}, err
	}

	if len(connectorsRaw) > 0 {
		var connectors []DataConnectorControl
		if err := json.Unmarshal(connectorsRaw, &connectors); err != nil {
			return controlStateExtensions{}, fmt.Errorf("unmarshal control_state_extensions.connectors: %w", err)
		}
		if connectors != nil {
			out.connectors = connectors
		}
	}
	if len(domainOwnersRaw) > 0 {
		var owners []DomainOwnerControl
		if err := json.Unmarshal(domainOwnersRaw, &owners); err != nil {
			return controlStateExtensions{}, fmt.Errorf("unmarshal control_state_extensions.domain_owners: %w", err)
		}
		if owners != nil {
			out.domainOwners = owners
		}
	}
	if len(kpisOverrideRaw) > 0 {
		var kpis []overview.KpiMetric
		if err := json.Unmarshal(kpisOverrideRaw, &kpis); err == nil && len(kpis) > 0 {
			out.kpisOverride = kpis
		}
	}
	if len(fwOverridesRaw) > 0 {
		var fws []overview.FrameworkReadinessItem
		if err := json.Unmarshal(fwOverridesRaw, &fws); err == nil && len(fws) > 0 {
			out.frameworkOverrides = fws
		}
	}

	return out, nil
}

func loadRecentAuditLogTx(ctx context.Context, tx pgx.Tx) ([]AdminAuditEntry, error) {
	const query = `
		SELECT
			a.id::text,
			a.at,
			COALESCE(NULLIF(btrim(u.full_name), ''), NULLIF(btrim(u.email), ''), a.actor_id::text, 'system') AS actor,
			a.action,
			CASE
				WHEN NULLIF(btrim(a.target_id), '') IS NOT NULL THEN a.target_type || ':' || a.target_id
				ELSE a.target_type
			END AS target
		FROM public.audit_log a
		LEFT JOIN public.users u ON u.id = a.actor_id
		ORDER BY a.at DESC, a.id DESC
		LIMIT $1
	`
	rows, err := tx.Query(ctx, query, auditLogLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	entries := make([]AdminAuditEntry, 0)
	for rows.Next() {
		var (
			id     string
			at     time.Time
			actor  string
			action string
			target string
		)
		if err := rows.Scan(&id, &at, &actor, &action, &target); err != nil {
			return nil, err
		}
		entries = append(entries, AdminAuditEntry{
			ID:        id,
			Timestamp: at.UTC().Format(time.RFC3339),
			Actor:     actor,
			Action:    action,
			Target:    target,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return entries, nil
}

func upsertInstitutionSettingsTx(ctx context.Context, tx pgx.Tx, userID string, state AcadIQControlState) error {
	const query = `
		INSERT INTO public.institution_settings (
			id,
			institution_name,
			brief_label,
			reporting_cycle,
			data_layer_status,
			auto_derive_kpis,
			updated_by
		) VALUES (
			1,
			$1,
			$2,
			$3,
			$4,
			$5,
			$6::uuid
		)
		ON CONFLICT (id) DO UPDATE SET
			institution_name  = EXCLUDED.institution_name,
			brief_label       = EXCLUDED.brief_label,
			reporting_cycle   = EXCLUDED.reporting_cycle,
			data_layer_status = EXCLUDED.data_layer_status,
			auto_derive_kpis  = EXCLUDED.auto_derive_kpis,
			updated_by        = EXCLUDED.updated_by
	`
	_, err := tx.Exec(
		ctx,
		query,
		strings.TrimSpace(state.Overview.InstitutionName),
		strings.TrimSpace(state.Overview.BriefLabel),
		strings.TrimSpace(state.Overview.ReportingCycle),
		strings.TrimSpace(state.Overview.DataLayerStatus),
		state.AutoDeriveKpis,
		userID,
	)
	return err
}

func upsertModulesTx(ctx context.Context, tx pgx.Tx, modules []ModuleControlRecord) error {
	const query = `
		INSERT INTO public.platform_modules (
			id, code, slug, title, href, status, owner, notes
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8
		)
		ON CONFLICT (id) DO UPDATE SET
			code   = EXCLUDED.code,
			slug   = EXCLUDED.slug,
			title  = EXCLUDED.title,
			href   = EXCLUDED.href,
			status = EXCLUDED.status,
			owner  = EXCLUDED.owner,
			notes  = EXCLUDED.notes
	`
	for _, m := range modules {
		if _, err := tx.Exec(ctx, query, m.ID, m.Code, m.Slug, m.Title, m.Href, m.Status, m.Owner, m.Notes); err != nil {
			return err
		}
	}
	return nil
}

func upsertValidationGatesTx(ctx context.Context, tx pgx.Tx, gates []ValidationGateControl) error {
	const query = `
		INSERT INTO public.validation_gates (
			level, name, cost_order, rule, example, enabled, mode, pass_rate_pct
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8
		)
		ON CONFLICT (level) DO UPDATE SET
			name          = EXCLUDED.name,
			cost_order    = EXCLUDED.cost_order,
			rule          = EXCLUDED.rule,
			example       = EXCLUDED.example,
			enabled       = EXCLUDED.enabled,
			mode          = EXCLUDED.mode,
			pass_rate_pct = EXCLUDED.pass_rate_pct
	`
	for _, g := range gates {
		if _, err := tx.Exec(ctx, query, g.Level, g.Name, g.CostOrder, g.Rule, g.Example, g.Enabled, g.Mode, g.PassRatePct); err != nil {
			return err
		}
	}
	return nil
}

func syncObservationsTx(ctx context.Context, tx pgx.Tx, userID string, items []overview.KeyObservationItem) (int, error) {
	const upsertQuery = `
		INSERT INTO public.executive_observations (
			id,
			severity,
			title,
			description,
			framework_tags,
			owning_unit,
			status,
			created_by
		) VALUES (
			$1::uuid,
			$2::public.observation_severity,
			$3,
			$4,
			$5,
			$6,
			'open'::public.observation_status,
			$7::uuid
		)
		ON CONFLICT (id) DO UPDATE SET
			severity       = EXCLUDED.severity,
			title          = EXCLUDED.title,
			description    = EXCLUDED.description,
			framework_tags = EXCLUDED.framework_tags,
			owning_unit    = EXCLUDED.owning_unit
	`

	keptIDs := make([]string, 0, len(items))
	for _, item := range items {
		obsID := strings.TrimSpace(item.ID)
		if !db.IsValidUUID(obsID) {
			generated, err := newUUIDv4()
			if err != nil {
				return 0, fmt.Errorf("generate observation uuid: %w", err)
			}
			obsID = generated
		}

		tags := item.FrameworkTags
		if tags == nil {
			tags = []string{}
		}
		if _, err := tx.Exec(
			ctx,
			upsertQuery,
			obsID,
			mapOverviewSeverityToDB(item.Severity),
			strings.TrimSpace(item.Title),
			strings.TrimSpace(item.Description),
			tags,
			strings.TrimSpace(item.OwningUnit),
			userID,
		); err != nil {
			return 0, err
		}
		keptIDs = append(keptIDs, obsID)
	}

	if len(keptIDs) == 0 {
		if _, err := tx.Exec(ctx, `DELETE FROM public.executive_observations WHERE status = 'open'`); err != nil {
			return 0, err
		}
	} else {
		const pruneQuery = `
			DELETE FROM public.executive_observations
			WHERE status = 'open'
			  AND NOT (id = ANY($1::uuid[]))
		`
		if _, err := tx.Exec(ctx, pruneQuery, keptIDs); err != nil {
			return 0, err
		}
	}

	return len(keptIDs), nil
}

func upsertExtensionsTx(ctx context.Context, tx pgx.Tx, userID string, state AcadIQControlState) error {
	connectors := state.Connectors
	if connectors == nil {
		connectors = []DataConnectorControl{}
	}
	connectorsJSON, err := json.Marshal(connectors)
	if err != nil {
		return fmt.Errorf("marshal connectors: %w", err)
	}

	owners := state.DomainOwners
	if owners == nil {
		owners = []DomainOwnerControl{}
	}
	ownersJSON, err := json.Marshal(owners)
	if err != nil {
		return fmt.Errorf("marshal domainOwners: %w", err)
	}

	kpisOverrideJSON := []byte("[]")
	fwOverridesJSON := []byte("[]")
	if !state.AutoDeriveKpis {
		kpis := state.Overview.KPIs
		if kpis == nil {
			kpis = []overview.KpiMetric{}
		}
		kpisOverrideJSON, err = json.Marshal(kpis)
		if err != nil {
			return fmt.Errorf("marshal kpis_override: %w", err)
		}
		fws := state.Overview.FrameworkReadiness
		if fws == nil {
			fws = []overview.FrameworkReadinessItem{}
		}
		fwOverridesJSON, err = json.Marshal(fws)
		if err != nil {
			return fmt.Errorf("marshal framework_overrides: %w", err)
		}
	}

	const query = `
		INSERT INTO public.control_state_extensions (
			id,
			connectors,
			domain_owners,
			kpis_override,
			framework_overrides,
			updated_by
		) VALUES (
			1,
			$1::jsonb,
			$2::jsonb,
			$3::jsonb,
			$4::jsonb,
			$5::uuid
		)
		ON CONFLICT (id) DO UPDATE SET
			connectors          = EXCLUDED.connectors,
			domain_owners       = EXCLUDED.domain_owners,
			kpis_override       = EXCLUDED.kpis_override,
			framework_overrides = EXCLUDED.framework_overrides,
			updated_by          = EXCLUDED.updated_by
	`
	_, err = tx.Exec(
		ctx,
		query,
		string(connectorsJSON),
		string(ownersJSON),
		string(kpisOverrideJSON),
		string(fwOverridesJSON),
		userID,
	)
	return err
}

func insertAuditLogTx(ctx context.Context, tx pgx.Tx, userID, action, targetType, targetID string, detailJSON []byte) error {
	if len(detailJSON) == 0 {
		detailJSON = []byte("{}")
	}
	const query = `
		INSERT INTO public.audit_log (
			actor_id,
			action,
			target_type,
			target_id,
			detail
		) VALUES (
			$1::uuid,
			$2,
			$3,
			$4,
			$5::jsonb
		)
	`
	_, err := tx.Exec(ctx, query, userID, action, targetType, targetID, string(detailJSON))
	return err
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanObservationRecord(s rowScanner, rec *ObservationRecord) error {
	if err := s.Scan(
		&rec.ID,
		&rec.Severity,
		&rec.Title,
		&rec.Description,
		&rec.FrameworkTags,
		&rec.OwningUnit,
		&rec.Status,
		&rec.CreatedBy,
		&rec.ResolvedBy,
		&rec.ResolvedAt,
		&rec.CreatedAt,
		&rec.UpdatedAt,
	); err != nil {
		return err
	}
	if rec.FrameworkTags == nil {
		rec.FrameworkTags = []string{}
	}
	return nil
}

func resolveInstitutionName(dbName, configuredName string) string {
	trimmedDB := strings.TrimSpace(dbName)
	trimmedCfg := strings.TrimSpace(configuredName)
	if trimmedDB == "" {
		if trimmedCfg != "" {
			return trimmedCfg
		}
		return defaultInstitutionName
	}
	if trimmedDB == defaultInstitutionName && trimmedCfg != "" && trimmedCfg != defaultInstitutionName {
		return trimmedCfg
	}
	return trimmedDB
}

func mapDBSeverityToOverview(severity string) string {
	switch strings.ToLower(strings.TrimSpace(severity)) {
	case "critical":
		return "critical"
	case "warning":
		return "warning"
	default:
		return "positive"
	}
}

func mapOverviewSeverityToDB(severity string) string {
	switch strings.ToLower(strings.TrimSpace(severity)) {
	case "critical":
		return "critical"
	case "warning":
		return "warning"
	default:
		return "info"
	}
}

func newUUIDv4() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x",
		b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}
