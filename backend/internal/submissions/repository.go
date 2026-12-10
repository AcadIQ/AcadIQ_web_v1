package submissions

import (
	"context"

	"github.com/jackc/pgx/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

// Repository persists and retrieves tenant-scoped institutional metric submissions.
type Repository interface {
	List(ctx context.Context, tenantID, userID string) ([]SubmissionRecord, error)
	Create(ctx context.Context, tenantID, userID string, input ValidatedSubmission) (SubmissionRecord, error)
}

// PGRepository implements Repository using ssdf_app RLS transactions.
type PGRepository struct {
	runner db.TxRunner
}

// NewPGRepository creates a PostgreSQL-backed submissions Repository.
func NewPGRepository(runner db.TxRunner) *PGRepository {
	return &PGRepository{runner: runner}
}

// List returns the tenant's submissions joined with submitter profiles, ordered newest first.
func (r *PGRepository) List(ctx context.Context, tenantID, userID string) ([]SubmissionRecord, error) {
	if r == nil || r.runner == nil {
		return nil, db.ErrPoolUnavailable
	}

	records := make([]SubmissionRecord, 0, 16)
	err := r.runner.WithTenantTx(ctx, tenantID, userID, func(tx pgx.Tx) error {
		const query = `
			SELECT
				s.id::text,
				s.tenant_id::text,
				s.submitted_by::text,
				p.full_name,
				p.username,
				s.framework_code,
				s.element_code,
				s.metric_label,
				s.metric_value,
				COALESCE(s.unit, ''),
				s.reporting_period,
				COALESCE(s.evidence_note, ''),
				s.status,
				s.created_at
			FROM public.submissions s
			JOIN public.profiles p
			  ON p.tenant_id = s.tenant_id
			 AND p.id = s.submitted_by
			WHERE s.tenant_id = (SELECT app.current_tenant_id())
			ORDER BY s.created_at DESC
		`
		rows, err := tx.Query(ctx, query)
		if err != nil {
			return err
		}
		defer rows.Close()

		for rows.Next() {
			var rec SubmissionRecord
			if err := rows.Scan(
				&rec.ID,
				&rec.TenantID,
				&rec.SubmittedBy,
				&rec.SubmittedByName,
				&rec.SubmittedByUsername,
				&rec.FrameworkCode,
				&rec.ElementCode,
				&rec.MetricLabel,
				&rec.MetricValue,
				&rec.Unit,
				&rec.ReportingPeriod,
				&rec.EvidenceNote,
				&rec.Status,
				&rec.CreatedAt,
			); err != nil {
				return err
			}
			records = append(records, rec)
		}
		return rows.Err()
	})
	if err != nil {
		return nil, err
	}
	return records, nil
}

// Create inserts a new submission inside an RLS transaction with parameterized $1..$7 values.
func (r *PGRepository) Create(ctx context.Context, tenantID, userID string, input ValidatedSubmission) (SubmissionRecord, error) {
	if r == nil || r.runner == nil {
		return SubmissionRecord{}, db.ErrPoolUnavailable
	}

	var rec SubmissionRecord
	err := r.runner.WithTenantTx(ctx, tenantID, userID, func(tx pgx.Tx) error {
		const query = `
			WITH inserted AS (
				INSERT INTO public.submissions (
					tenant_id,
					submitted_by,
					framework_code,
					element_code,
					metric_label,
					metric_value,
					unit,
					reporting_period,
					evidence_note
				)
				VALUES (
					(SELECT app.current_tenant_id()),
					(SELECT app.current_user_id()),
					$1,
					$2,
					$3,
					$4,
					$5,
					$6,
					$7
				)
				RETURNING
					id,
					tenant_id,
					submitted_by,
					framework_code,
					element_code,
					metric_label,
					metric_value,
					unit,
					reporting_period,
					evidence_note,
					status,
					created_at
			)
			SELECT
				i.id::text,
				i.tenant_id::text,
				i.submitted_by::text,
				p.full_name,
				p.username,
				i.framework_code,
				i.element_code,
				i.metric_label,
				i.metric_value,
				COALESCE(i.unit, ''),
				i.reporting_period,
				COALESCE(i.evidence_note, ''),
				i.status,
				i.created_at
			FROM inserted i
			JOIN public.profiles p
			  ON p.tenant_id = i.tenant_id
			 AND p.id = i.submitted_by
		`
		return tx.QueryRow(
			ctx,
			query,
			input.FrameworkCode,
			input.ElementCode,
			input.MetricLabel,
			input.MetricValue,
			input.Unit,
			input.ReportingPeriod,
			input.EvidenceNote,
		).Scan(
			&rec.ID,
			&rec.TenantID,
			&rec.SubmittedBy,
			&rec.SubmittedByName,
			&rec.SubmittedByUsername,
			&rec.FrameworkCode,
			&rec.ElementCode,
			&rec.MetricLabel,
			&rec.MetricValue,
			&rec.Unit,
			&rec.ReportingPeriod,
			&rec.EvidenceNote,
			&rec.Status,
			&rec.CreatedAt,
		)
	})
	if err != nil {
		return SubmissionRecord{}, err
	}
	return rec, nil
}
