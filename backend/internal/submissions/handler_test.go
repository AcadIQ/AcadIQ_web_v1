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

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
)

const (
	testOwnerID    = "22222222-2222-2222-2222-222222222222"
	testReviewerID = "55555555-5555-5555-5555-555555555555"
	testAdminID    = "66666666-6666-6666-6666-666666666666"
	testSubID      = "33333333-3333-3333-3333-333333333333"
)

type mockRepo struct {
	listOut   ListResult
	listErr   error
	gotFilter ListFilter

	createOut SubmissionRecord
	createErr error
	gotInput  ValidatedSubmission

	updateOut       SubmissionRecord
	updateErr       error
	gotUpdateUserID string
	gotUpdateInput  UpdateStatusInput
}

func (m *mockRepo) List(_ context.Context, _ string, filter ListFilter) (ListResult, error) {
	m.gotFilter = filter
	if m.listErr != nil {
		return ListResult{}, m.listErr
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
	status := input.Status
	if status == "" {
		status = "submitted"
	}
	return SubmissionRecord{
		ID:              testSubID,
		SubmittedBy:     userID,
		SubmittedByName: "Dr. Owner",
		FrameworkCode:   input.FrameworkCode,
		ElementCode:     input.ElementCode,
		MetricLabel:     input.MetricLabel,
		MetricValue:     input.MetricValue,
		Unit:            input.Unit,
		ReportingPeriod: input.ReportingPeriod,
		EvidenceNote:    input.EvidenceNote,
		Status:          status,
		CreatedAt:       time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC),
	}, nil
}

func (m *mockRepo) UpdateStatus(_ context.Context, userID string, input UpdateStatusInput) (SubmissionRecord, error) {
	m.gotUpdateUserID = userID
	m.gotUpdateInput = input
	if m.updateErr != nil {
		return SubmissionRecord{}, m.updateErr
	}
	if m.updateOut.ID != "" {
		return m.updateOut, nil
	}
	now := time.Date(2026, 12, 14, 9, 0, 0, 0, time.UTC)
	verifier := input.ActorID
	verifierName := "Dr. Reviewer"
	rec := SubmissionRecord{
		ID:              input.ID,
		SubmittedBy:     testOwnerID,
		SubmittedByName: "Dr. Owner",
		FrameworkCode:   "NAAC",
		ElementCode:     "2.2.2",
		MetricLabel:     "Student Full-Time Teacher Ratio",
		MetricValue:     "14.5",
		ReportingPeriod: "2025-26",
		ReviewNote:      input.ReviewNote,
		Status:          input.Status,
		CreatedAt:       now.Add(-time.Hour),
		UpdatedAt:       &now,
	}
	if input.Status != "submitted" {
		rec.VerifiedBy = &verifier
		rec.VerifiedByName = &verifierName
		rec.VerifiedAt = &now
	}
	return rec, nil
}

func newTestSubmissionsRouter(h *Handler) http.Handler {
	r := chi.NewRouter()
	r.Get("/api/v1/submissions", h.ListSubmissions)
	r.Post("/api/v1/submissions", h.CreateSubmission)
	r.Patch("/api/v1/submissions/{id}/status", h.UpdateSubmissionStatus)
	return r
}

func TestListSubmissionsHandler(t *testing.T) {
	claims := auth.Claims{
		UserID: testOwnerID,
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

	t.Run("200 returns non-nil submissions slice with total and next_cursor", func(t *testing.T) {
		username := "priya.nair"
		h := NewHandler(&mockRepo{
			listOut: ListResult{
				Items: []SubmissionRecord{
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
				Total:      12,
				NextCursor: "cursor-token-1",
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
		if len(out.Items) != 1 || out.Items[0].FrameworkCode != "NAAC" || out.Total != 12 || out.NextCursor != "cursor-token-1" {
			t.Fatalf("unexpected submissions payload: %+v", out)
		}
	})

	t.Run("200 returns empty array instead of null when no rows", func(t *testing.T) {
		h := NewHandler(&mockRepo{listOut: ListResult{Items: nil, Total: 0}})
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

	t.Run("200 parses and normalizes filter, limit, and cursor query params", func(t *testing.T) {
		repo := &mockRepo{}
		h := NewHandler(repo)
		req := httptest.NewRequest(
			http.MethodGet,
			"/api/v1/submissions?framework=naac&status=NEEDS_REVIEW&q=%20PhD%20&limit=500&cursor=abc123",
			nil,
		)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()
		h.ListSubmissions(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		if repo.gotFilter.Framework != "NAAC" ||
			repo.gotFilter.Status != "needs_review" ||
			repo.gotFilter.Query != "PhD" ||
			repo.gotFilter.Limit != MaxListLimit ||
			repo.gotFilter.Cursor != "abc123" {
			t.Fatalf("unexpected filter forwarded to repo: %+v", repo.gotFilter)
		}
	})

	t.Run("400 rejects invalid framework, status, limit, q, or cursor", func(t *testing.T) {
		badURLs := []string{
			"/api/v1/submissions?framework=UNKNOWN",
			"/api/v1/submissions?status=approved",
			"/api/v1/submissions?limit=0",
			"/api/v1/submissions?limit=-5",
			"/api/v1/submissions?limit=abc",
		}
		for _, url := range badURLs {
			h := NewHandler(&mockRepo{})
			req := httptest.NewRequest(http.MethodGet, url, nil)
			req = req.WithContext(auth.WithClaims(req.Context(), claims))
			rec := httptest.NewRecorder()
			h.ListSubmissions(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("url=%s -> status=%d, want 400; body=%s", url, rec.Code, rec.Body.String())
			}
		}

		// Invalid cursor returned from repo -> 400
		h := NewHandler(&mockRepo{listErr: ErrInvalidCursor})
		req := httptest.NewRequest(http.MethodGet, "/api/v1/submissions?cursor=bad", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), claims))
		rec := httptest.NewRecorder()
		h.ListSubmissions(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("invalid cursor status=%d, want 400; body=%s", rec.Code, rec.Body.String())
		}
	})
}

func TestCreateSubmissionHandler(t *testing.T) {
	claims := auth.Claims{
		UserID: testOwnerID,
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

	t.Run("201 creates valid submissions across all frameworks, numeric/string metric_value, and draft status", func(t *testing.T) {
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
			if repo.gotInput.FrameworkCode != strings.ToUpper(fw) || repo.gotInput.MetricValue != "78.4" || repo.gotInput.Status != "submitted" {
				t.Fatalf("unexpected validated input: %+v", repo.gotInput)
			}
		}

		// Draft status support
		draftRepo := &mockRepo{}
		hDraft := NewHandler(draftRepo)
		reqDraft := httptest.NewRequest(http.MethodPost, "/api/v1/submissions", strings.NewReader(`{
			"framework_code":"NAAC","element_code":"2.4.1","metric_label":"PhD Ratio","metric_value":"75.0","reporting_period":"2025-26","status":"DRAFT"
		}`))
		reqDraft = reqDraft.WithContext(auth.WithClaims(reqDraft.Context(), claims))
		recDraft := httptest.NewRecorder()
		hDraft.CreateSubmission(recDraft, reqDraft)
		if recDraft.Code != http.StatusCreated {
			t.Fatalf("draft status = %d, want 201; body=%s", recDraft.Code, recDraft.Body.String())
		}
		if draftRepo.gotInput.Status != "draft" {
			t.Fatalf("got status %q, want draft", draftRepo.gotInput.Status)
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

	t.Run("400 rejects invalid framework_code, invalid status, SQLi/control chars, missing fields, trailing json", func(t *testing.T) {
		h := NewHandler(&mockRepo{})
		badBodies := []string{
			`{"framework_code":"UNKNOWN","element_code":"2.4.1","metric_label":"M","metric_value":"10","reporting_period":"2025-26"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1; DROP TABLE submissions;--","metric_label":"M","metric_value":"10","reporting_period":"2025-26"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1","metric_label":"","metric_value":"10","reporting_period":"2025-26"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1","metric_label":"M","metric_value":"","reporting_period":"2025-26"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1","metric_label":"M","metric_value":"10","reporting_period":"2025-26;"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1","metric_label":"M","metric_value":true,"reporting_period":"2025-26"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1","metric_label":"M","metric_value":"10","reporting_period":"2025-26","status":"verified"}`,
			`{"framework_code":"NAAC","element_code":"2.4.1","metric_label":"M","metric_value":"10","reporting_period":"2025-26","status":"rejected"}`,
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

func TestCreateSubmissionOwnershipErrors(t *testing.T) {
	const body = `{"framework_code":"NAAC","element_code":"2.2.2","metric_label":"Ratio","metric_value":"14.5","reporting_period":"2025-26"}`
	const expired = `Save refused: ownership for "Ratio" ended on 2026-12-01.`
	cases := []struct {
		name     string
		err      error
		status   int
		code     string
		contains string
	}{
		{"expired", &pgconn.PgError{Code: "P0403", Detail: "ownership_expired", Message: expired}, 403, "ownership_expired", expired},
		{"not assigned", &pgconn.PgError{Code: "P0403", Detail: "forbidden", Message: "no"}, 403, "forbidden", "no"},
		{"row-level security refusal", &pgconn.PgError{Code: "42501", Message: "secret policy"}, 403, "forbidden", ""},
		{"unknown failure", &pgconn.PgError{Code: "XX000", Message: "secret detail"}, 500, "internal_error", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/submissions", strings.NewReader(body))
			req = req.WithContext(auth.WithClaims(req.Context(), auth.Claims{UserID: testOwnerID, Role: "owner"}))
			rec := httptest.NewRecorder()
			NewHandler(&mockRepo{createErr: tc.err}).CreateSubmission(rec, req)
			var got struct{ Error, Message string }
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if rec.Code != tc.status || got.Error != tc.code || !strings.Contains(got.Message, tc.contains) || strings.Contains(got.Message, "secret") {
				t.Fatalf("status=%d body=%s, want %d %s", rec.Code, rec.Body.String(), tc.status, tc.code)
			}
		})
	}
}

func TestCreateSubmissionCountsCharacters(t *testing.T) {
	payload := func(label int) []byte {
		return []byte(`{"framework_code":"NAAC","element_code":"2.2.2","metric_label":"` + strings.Repeat("क", label) +
			`","metric_value":"` + strings.Repeat("₹", 120) + `","reporting_period":"2025-26"}`)
	}
	if _, err := DecodeAndValidateCreateRequest(payload(200)); err != nil {
		t.Fatalf("200 multi-byte characters refused: %v", err)
	}
	if _, err := DecodeAndValidateCreateRequest(payload(201)); err == nil {
		t.Fatal("201 characters accepted")
	}
}

func TestUpdateSubmissionStatusHandler(t *testing.T) {
	reviewerClaims := auth.Claims{
		UserID: testReviewerID,
		Role:   "reviewer",
	}

	t.Run("401 without claims", func(t *testing.T) {
		h := NewHandler(&mockRepo{})
		router := newTestSubmissionsRouter(h)
		req := httptest.NewRequest(http.MethodPatch, "/api/v1/submissions/"+testSubID+"/status", strings.NewReader(`{"status":"verified","seen_at":"2026-12-10T12:00:00.123456Z"}`))
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
	})

	t.Run("400 bad UUID", func(t *testing.T) {
		h := NewHandler(&mockRepo{})
		router := newTestSubmissionsRouter(h)
		req := httptest.NewRequest(http.MethodPatch, "/api/v1/submissions/not-a-uuid/status", strings.NewReader(`{"status":"verified","seen_at":"2026-12-10T12:00:00.123456Z"}`))
		req = req.WithContext(auth.WithClaims(req.Context(), reviewerClaims))
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want 400; body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("400 rejects missing review_note on needs_review/rejected, bad status, unknown fields, control chars, trailing json", func(t *testing.T) {
		h := NewHandler(&mockRepo{})
		router := newTestSubmissionsRouter(h)
		badBodies := []string{
			`{"status":"needs_review"}`,
			`{"status":"needs_review","review_note":"   "}`,
			`{"status":"rejected","review_note":""}`,
			`{"status":"draft"}`,
			`{"status":"verified"}`,
			`{"status":"unknown"}`,
			`{"status":"verified","extra":true}`,
			`{"status":"verified","seen_at":"2026-12-10T12:00:00.123456Z","review_note":"line1\nline2"}`,
			`{"status":"verified","seen_at":"2026-12-10T12:00:00.123456Z","review_note":"` + strings.Repeat("a", 1001) + `"}`,
			`{"status":"verified"}{"trailing":1}`,
			`[]`,
		}
		for _, body := range badBodies {
			req := httptest.NewRequest(http.MethodPatch, "/api/v1/submissions/"+testSubID+"/status", strings.NewReader(body))
			req = req.WithContext(auth.WithClaims(req.Context(), reviewerClaims))
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("body=%s -> status=%d, want 400; resp=%s", body, rec.Code, rec.Body.String())
			}
		}
	})

	t.Run("403 self-verify by reviewer (ErrSelfVerificationForbidden and a forbidden refusal)", func(t *testing.T) {
		for _, repoErr := range []error{
			ErrSelfVerificationForbidden,
			&pgconn.PgError{Code: "P0403", Detail: "forbidden", Message: "not allowed"},
			&pgconn.PgError{Code: "42501"},
		} {
			h := NewHandler(&mockRepo{updateErr: repoErr})
			router := newTestSubmissionsRouter(h)
			req := httptest.NewRequest(http.MethodPatch, "/api/v1/submissions/"+testSubID+"/status", strings.NewReader(`{"status":"verified","seen_at":"2026-12-10T12:00:00.123456Z"}`))
			req = req.WithContext(auth.WithClaims(req.Context(), reviewerClaims))
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != http.StatusForbidden {
				t.Fatalf("err=%v -> status=%d, want 403; body=%s", repoErr, rec.Code, rec.Body.String())
			}
		}
	})

	t.Run("409 when the entry changed after it was opened", func(t *testing.T) {
		router := newTestSubmissionsRouter(NewHandler(&mockRepo{updateErr: &pgconn.PgError{Code: "P0409", Detail: "value_changed", Message: "Changed."}}))
		req := httptest.NewRequest(http.MethodPatch, "/api/v1/submissions/"+testSubID+"/status", strings.NewReader(`{"status":"verified","seen_at":"2026-12-10T12:00:00.123456Z"}`))
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req.WithContext(auth.WithClaims(req.Context(), reviewerClaims)))
		if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"value_changed"`) {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("404 missing row (ErrSubmissionNotFound and pgx.ErrNoRows)", func(t *testing.T) {
		for _, repoErr := range []error{ErrSubmissionNotFound, pgx.ErrNoRows} {
			h := NewHandler(&mockRepo{updateErr: repoErr})
			router := newTestSubmissionsRouter(h)
			req := httptest.NewRequest(http.MethodPatch, "/api/v1/submissions/"+testSubID+"/status", strings.NewReader(`{"status":"verified","seen_at":"2026-12-10T12:00:00.123456Z"}`))
			req = req.WithContext(auth.WithClaims(req.Context(), reviewerClaims))
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != http.StatusNotFound {
				t.Fatalf("err=%v -> status=%d, want 404; body=%s", repoErr, rec.Code, rec.Body.String())
			}
		}
	})

	t.Run("200 verify, reject, needs_review, and reopen submitted", func(t *testing.T) {
		cases := []struct {
			name string
			body string
			want string
		}{
			{name: "verify", body: `{"status":"verified","seen_at":"2026-12-10T12:00:00.123456Z","review_note":"Matches HRMS"}`, want: "verified"},
			{name: "needs_review", body: `{"status":"needs_review","review_note":"Attach signed PDF"}`, want: "needs_review"},
			{name: "rejected", body: `{"status":"rejected","review_note":"Duplicate entry"}`, want: "rejected"},
			{name: "reopen", body: `{"status":"submitted"}`, want: "submitted"},
		}
		for _, tc := range cases {
			repo := &mockRepo{}
			h := NewHandler(repo)
			router := newTestSubmissionsRouter(h)
			req := httptest.NewRequest(http.MethodPatch, "/api/v1/submissions/"+testSubID+"/status", strings.NewReader(tc.body))
			req = req.WithContext(auth.WithClaims(req.Context(), reviewerClaims))
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Fatalf("%s status=%d, want 200; body=%s", tc.name, rec.Code, rec.Body.String())
			}
			var got SubmissionRecord
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatalf("%s unmarshal failed: %v", tc.name, err)
			}
			if got.Status != tc.want || repo.gotUpdateInput.ID != testSubID || repo.gotUpdateInput.ActorID != testReviewerID || repo.gotUpdateInput.ActorRole != "reviewer" {
				t.Fatalf("%s unexpected result: got=%+v input=%+v", tc.name, got, repo.gotUpdateInput)
			}
		}
	})
}

func TestMemoryRepository(t *testing.T) {
	repo := NewMemoryRepository()
	ctx := context.Background()

	empty, err := repo.List(ctx, testOwnerID, ListFilter{})
	if err != nil {
		t.Fatalf("List empty failed: %v", err)
	}
	if empty.Items == nil || len(empty.Items) != 0 || empty.Total != 0 {
		t.Fatalf("expected non-nil empty slice and total=0, got %+v", empty)
	}

	first, err := repo.Create(ctx, testOwnerID, ValidatedSubmission{
		FrameworkCode:   "NAAC",
		ElementCode:     "2.2.2",
		MetricLabel:     "First PhD Metric",
		MetricValue:     "14.5",
		ReportingPeriod: "2025-26",
		EvidenceNote:    "HRMS verified",
	})
	if err != nil {
		t.Fatalf("Create first failed: %v", err)
	}
	second, err := repo.Create(ctx, testOwnerID, ValidatedSubmission{
		FrameworkCode:   "NIRF",
		ElementCode:     "FSR",
		MetricLabel:     "Second Metric",
		MetricValue:     "16.0",
		ReportingPeriod: "2025-26",
		Status:          "draft",
	})
	if err != nil {
		t.Fatalf("Create second failed: %v", err)
	}

	res, err := repo.List(ctx, testOwnerID, ListFilter{})
	if err != nil {
		t.Fatalf("List failed: %v", err)
	}
	if len(res.Items) != 2 || res.Total != 2 {
		t.Fatalf("len(items)=%d total=%d, want 2, 2", len(res.Items), res.Total)
	}
	if res.Items[0].ID != second.ID || res.Items[1].ID != first.ID {
		t.Fatalf("expected newest-first ordering (%s, %s), got (%s, %s)", second.ID, first.ID, res.Items[0].ID, res.Items[1].ID)
	}

	// Cursor pagination with limit=1
	page1, err := repo.List(ctx, testOwnerID, ListFilter{Limit: 1})
	if err != nil {
		t.Fatalf("List page1 failed: %v", err)
	}
	if len(page1.Items) != 1 || page1.Total != 2 || page1.NextCursor == "" || page1.Items[0].ID != second.ID {
		t.Fatalf("unexpected page1: %+v", page1)
	}
	page2, err := repo.List(ctx, testOwnerID, ListFilter{Limit: 1, Cursor: page1.NextCursor})
	if err != nil {
		t.Fatalf("List page2 failed: %v", err)
	}
	if len(page2.Items) != 1 || page2.Total != 2 || page2.NextCursor != "" || page2.Items[0].ID != first.ID {
		t.Fatalf("unexpected page2: %+v", page2)
	}

	// Filter by framework, status, query
	filtered, err := repo.List(ctx, testOwnerID, ListFilter{Framework: "NAAC", Status: "submitted", Query: "phd"})
	if err != nil {
		t.Fatalf("List filtered failed: %v", err)
	}
	if filtered.Total != 1 || len(filtered.Items) != 1 || filtered.Items[0].ID != first.ID {
		t.Fatalf("unexpected filtered result: %+v", filtered)
	}

	// 4-eyes: owner/reviewer cannot verify own submission
	if _, err := repo.UpdateStatus(ctx, testOwnerID, UpdateStatusInput{
		ID:        first.ID,
		ActorID:   testOwnerID,
		ActorRole: "reviewer",
		Status:    "verified",
	}); err != ErrSelfVerificationForbidden {
		t.Fatalf("expected ErrSelfVerificationForbidden, got %v", err)
	}

	// Admin can verify any submission (including own)
	verified, err := repo.UpdateStatus(ctx, testOwnerID, UpdateStatusInput{
		ID:         first.ID,
		ActorID:    testOwnerID,
		ActorRole:  "admin",
		Status:     "verified",
		ReviewNote: "Admin override",
	})
	if err != nil {
		t.Fatalf("admin UpdateStatus failed: %v", err)
	}
	if verified.Status != "verified" || verified.VerifiedBy == nil || verified.VerifiedAt == nil {
		t.Fatalf("unexpected verified record: %+v", verified)
	}

	// Reopen to submitted clears verified_by / verified_at
	reopened, err := repo.UpdateStatus(ctx, testReviewerID, UpdateStatusInput{
		ID:        first.ID,
		ActorID:   testReviewerID,
		ActorRole: "reviewer",
		Status:    "submitted",
	})
	if err != nil {
		t.Fatalf("reopen UpdateStatus failed: %v", err)
	}
	if reopened.Status != "submitted" || reopened.VerifiedBy != nil || reopened.VerifiedAt != nil {
		t.Fatalf("expected cleared verification fields on reopen, got %+v", reopened)
	}

	// Missing submission returns ErrSubmissionNotFound
	if _, err := repo.UpdateStatus(ctx, testReviewerID, UpdateStatusInput{
		ID:        "99999999-9999-9999-9999-999999999999",
		ActorID:   testReviewerID,
		ActorRole: "reviewer",
		Status:    "verified",
	}); err != ErrSubmissionNotFound {
		t.Fatalf("expected ErrSubmissionNotFound, got %v", err)
	}
}
