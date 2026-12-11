package submissions

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
)

type mockRepo struct {
	listOut   []SubmissionRecord
	listErr   error
	createOut SubmissionRecord
	createErr error
	gotInput  ValidatedSubmission
}

func (m *mockRepo) List(_ context.Context, _ string) ([]SubmissionRecord, error) {
	if m.listErr != nil {
		return nil, m.listErr
	}
	return m.listOut, nil
}

func (m *mockRepo) Create(_ context.Context, userID string, input ValidatedSubmission) (SubmissionRecord, error) {
	m.gotInput = input
	if m.createErr != nil {
		return SubmissionRecord{}, m.createErr
	}
	if m.createOut.ID != "" {
		return m.createOut, nil
	}
	return SubmissionRecord{
		ID:              "33333333-3333-3333-3333-333333333333",
		SubmittedBy:     userID,
		SubmittedByName: "Dr. Owner",
		FrameworkCode:   input.FrameworkCode,
		ElementCode:     input.ElementCode,
		MetricLabel:     input.MetricLabel,
		MetricValue:     input.MetricValue,
		Unit:            input.Unit,
		ReportingPeriod: input.ReportingPeriod,
		EvidenceNote:    input.EvidenceNote,
		Status:          "submitted",
		CreatedAt:       time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC),
	}, nil
}

func TestListSubmissionsHandler(t *testing.T) {
	claims := auth.Claims{
		UserID: "22222222-2222-2222-2222-222222222222",
		Role:   "owner",
	}

	t.Run("401 without claims", func(t *testing.T) {
		h := NewHandler(&mockRepo{})
		rec := httptest.NewRecorder()
		h.ListSubmissions(rec, httptest.NewRequest(http.MethodGet, "/api/v1/submissions", nil))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
	})

	t.Run("200 returns non-nil submissions slice", func(t *testing.T) {
		username := "priya.nair"
		h := NewHandler(&mockRepo{
			listOut: []SubmissionRecord{
				{
					ID:                  "44444444-4444-4444-4444-444444444444",
					SubmittedBy:         claims.UserID,
					SubmittedByName:     "Dr. Priya Nair",
					SubmittedByUsername: &username,
					FrameworkCode:       "NAAC",
					ElementCode:         "2.2.2",
					MetricLabel:         "Student Full-Time Teacher Ratio",
					MetricValue:         "14.5",
					Unit:                "ratio",
					ReportingPeriod:     "2025-26",
					Status:              "submitted",
				},
			},
		})
		req := httptest.NewRequest(http.MethodGet, "/api/v1/submissions", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()
		h.ListSubmissions(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		var out ListResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("unmarshal response failed: %v", err)
		}
		if len(out.Items) != 1 || out.Items[0].FrameworkCode != "NAAC" {
			t.Fatalf("unexpected submissions payload: %+v", out)
		}
	})

	t.Run("200 returns empty array instead of null when no rows", func(t *testing.T) {
		h := NewHandler(&mockRepo{listOut: nil})
		req := httptest.NewRequest(http.MethodGet, "/api/v1/submissions", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()
		h.ListSubmissions(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if strings.Contains(rec.Body.String(), `"items":null`) {
			t.Fatalf("expected empty JSON array, got %s", rec.Body.String())
		}
	})
}

func TestCreateSubmissionHandler(t *testing.T) {
	claims := auth.Claims{
		UserID: "22222222-2222-2222-2222-222222222222",
		Role:   "owner",
	}

	t.Run("401 without claims", func(t *testing.T) {
		h := NewHandler(&mockRepo{})
		rec := httptest.NewRecorder()
		h.CreateSubmission(rec, httptest.NewRequest(http.MethodPost, "/api/v1/submissions", strings.NewReader(`{}`)))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
	})

	t.Run("201 creates valid submissions across all frameworks and numeric/string metric_value", func(t *testing.T) {
		for _, fw := range []string{"naac", "NIRF", "ESG", "AQAR", "IQAC", "GOVERNANCE"} {
			repo := &mockRepo{}
			h := NewHandler(repo)
			payload := `{
				"framework_code":"` + fw + `",
				"element_code":"2.4.1",
				"metric_label":"Full-time Teachers with PhD",
				"metric_value":78.4,
				"unit":"%",
				"reporting_period":"2025-26",
				"evidence_note":"Verified against HRMS ledger"
			}`
			req := httptest.NewRequest(http.MethodPost, "/api/v1/submissions", strings.NewReader(payload))
			req = req.WithContext(auth.WithClaims(req.Context(), claims))
			rec := httptest.NewRecorder()
			h.CreateSubmission(rec, req)

			if rec.Code != http.StatusCreated {
				t.Fatalf("fw=%s status = %d, want 201; body=%s", fw, rec.Code, rec.Body.String())
			}
			if repo.gotInput.FrameworkCode != strings.ToUpper(fw) || repo.gotInput.MetricValue != "78.4" {
				t.Fatalf("unexpected validated input: %+v", repo.gotInput)
			}
		}

		// Also accept frontend field aliases ("framework", "value", "evidence_note").
		repo := &mockRepo{}
		h := NewHandler(repo)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/submissions", strings.NewReader(`{
			"framework":"nirf","element_code":"NIRF-FSR","metric_label":"FSR","value":"18.2","unit":"ratio","reporting_period":"AY 2025-26","evidence_note":"HRMS snapshot"
		}`))
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()
		h.CreateSubmission(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("alias payload status = %d, want 201; body=%s", rec.Code, rec.Body.String())
		}
		if repo.gotInput.FrameworkCode != "NIRF" || repo.gotInput.MetricValue != "18.2" || repo.gotInput.EvidenceNote != "HRMS snapshot" {
			t.Fatalf("unexpected alias validated input: %+v", repo.gotInput)
		}
	})

	t.Run("400 rejects invalid framework_code, SQLi/control chars, missing fields, trailing json", func(t *testing.T) {
		h := NewHandler(&mockRepo{})
		badBodies := []string{
			`{"framework_code":"UNKNOWN","element_code":"2.4.1","metric_label":"M","metric_value":"10","reporting_period":"2025-26"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1; DROP TABLE submissions;--","metric_label":"M","metric_value":"10","reporting_period":"2025-26"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1","metric_label":"","metric_value":"10","reporting_period":"2025-26"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1","metric_label":"M","metric_value":"","reporting_period":"2025-26"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1","metric_label":"M","metric_value":"10","reporting_period":"2025-26;"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1","metric_label":"M","metric_value":true,"reporting_period":"2025-26"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1","metric_label":"M","metric_value":"10","reporting_period":"2025-26"}{"extra":1}`,
		}
		for _, body := range badBodies {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/submissions", strings.NewReader(body))
			req = req.WithContext(auth.WithClaims(req.Context(), claims))
			rec := httptest.NewRecorder()
			h.CreateSubmission(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("body=%s -> status=%d, want 400; resp=%s", body, rec.Code, rec.Body.String())
			}
		}
	})

	t.Run("413 payload > 64 KiB", func(t *testing.T) {
		h := NewHandler(&mockRepo{})
		oversized := bytes.Repeat([]byte("x"), int(MaxSubmissionBodyBytes)+16)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/submissions", bytes.NewReader(oversized))
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()
		h.CreateSubmission(rec, req)
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("status = %d, want 413", rec.Code)
		}
	})

	t.Run("403 on RLS denial 42501", func(t *testing.T) {
		h := NewHandler(&mockRepo{createErr: &pgconn.PgError{Code: "42501"}})
		payload := `{"framework_code":"NAAC","element_code":"2.4.1","metric_label":"M","metric_value":"10","reporting_period":"2025-26"}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/submissions", strings.NewReader(payload))
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()
		h.CreateSubmission(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want 403; body=%s", rec.Code, rec.Body.String())
		}
	})
}

func TestMemoryRepository(t *testing.T) {
	repo := NewMemoryRepository()
	ctx := context.Background()
	userID := "22222222-2222-2222-2222-222222222222"

	empty, err := repo.List(ctx, userID)
	if err != nil {
		t.Fatalf("List empty failed: %v", err)
	}
	if len(empty) != 0 {
		t.Fatalf("expected 0 records initially, got %d", len(empty))
	}

	first, err := repo.Create(ctx, userID, ValidatedSubmission{
		FrameworkCode:   "NAAC",
		ElementCode:     "2.2.2",
		MetricLabel:     "First",
		MetricValue:     "14.5",
		ReportingPeriod: "2025-26",
	})
	if err != nil {
		t.Fatalf("Create first failed: %v", err)
	}
	second, err := repo.Create(ctx, userID, ValidatedSubmission{
		FrameworkCode:   "NIRF",
		ElementCode:     "FSR",
		MetricLabel:     "Second",
		MetricValue:     "16.0",
		ReportingPeriod: "2025-26",
	})
	if err != nil {
		t.Fatalf("Create second failed: %v", err)
	}

	items, err := repo.List(ctx, userID)
	if err != nil {
		t.Fatalf("List failed: %v", err)
	}
	if len(items) != 2 {
		t.Fatalf("len(items) = %d, want 2", len(items))
	}
	if items[0].ID != second.ID || items[1].ID != first.ID {
		t.Fatalf("expected newest-first ordering (%s, %s), got (%s, %s)", second.ID, first.ID, items[0].ID, items[1].ID)
	}
}
