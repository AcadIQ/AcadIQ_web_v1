package users

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

const (
	testActorID  = "22222222-2222-2222-2222-222222222222"
	testTargetID = "33333333-3333-3333-3333-333333333333"
)

type fakeRepo struct {
	checkErr    error
	createdUser UserRecord
	createErr   error
	createInput CreateUserInput

	updateInviteCalls []struct {
		userID string
		seq    int
		status string
	}
	updateInviteErr error

	listResp       ListUsersResponse
	listErr        error
	listGotFilter  ListUsersFilter
	listCalls      int
	getUserResp    UserRecord
	getUserErr     error
	updateUserResp UserRecord
	updateUserErr  error
	updateGotPatch UpdateUserPatch
	updateCalls    int

	bulkResp     []UserRecord
	bulkErr      error
	bulkCalls    int
	bulkGotActor string
	bulkGotIDs   []string
	bulkGotPatch UpdateUserPatch

	resendUser UserRecord
	resendErr  error

	deletableErr    error
	recordedDeletes []string
}

func (f *fakeRepo) CheckUserDeletable(_ context.Context, _, userID string) (UserRecord, error) {
	if f.deletableErr != nil {
		return UserRecord{}, f.deletableErr
	}
	return UserRecord{ID: userID}, nil
}

func (f *fakeRepo) RecordUserDeleted(_ context.Context, _ string, user UserRecord) error {
	f.recordedDeletes = append(f.recordedDeletes, user.ID)
	return nil
}

func (f *fakeRepo) CheckUserAvailable(_ context.Context, _, _ string, _ *string) error {
	return f.checkErr
}

func (f *fakeRepo) CreateUser(_ context.Context, _ string, input CreateUserInput) (UserRecord, error) {
	f.createInput = input
	if f.createErr != nil {
		return UserRecord{}, f.createErr
	}
	rec := f.createdUser
	if rec.ID == "" {
		now := time.Now().UTC()
		rec = UserRecord{
			ID:                    input.UserID,
			FullName:              input.FullName,
			Username:              input.Username,
			Email:                 input.Email,
			Role:                  input.Role,
			IsAdmin:               input.Role == "admin",
			Active:                true,
			MustChangePassword:    true,
			TempPasswordExpiresAt: &input.TempPasswordExpiresAt,
			InviteStatus:          "pending",
			InviteSeq:             1,
			CreatedAt:             now,
			UpdatedAt:             now,
		}
	}
	return rec, nil
}

func (f *fakeRepo) UpdateInviteStatus(_ context.Context, _, userID string, inviteSeq int, status string) error {
	f.updateInviteCalls = append(f.updateInviteCalls, struct {
		userID string
		seq    int
		status string
	}{userID: userID, seq: inviteSeq, status: status})
	return f.updateInviteErr
}

func (f *fakeRepo) ListUsers(_ context.Context, _ string, filter ListUsersFilter) (ListUsersResponse, error) {
	f.listCalls++
	f.listGotFilter = filter
	if f.listErr != nil {
		return ListUsersResponse{}, f.listErr
	}
	return f.listResp, nil
}

func (f *fakeRepo) UpdateUser(_ context.Context, _, _ string, patch UpdateUserPatch) (UserRecord, error) {
	f.updateCalls++
	f.updateGotPatch = patch
	if f.updateUserErr != nil {
		return UserRecord{}, f.updateUserErr
	}
	return f.updateUserResp, nil
}

func (f *fakeRepo) BulkUpdateUsers(_ context.Context, actorID string, ids []string, patch UpdateUserPatch) ([]UserRecord, error) {
	f.bulkCalls++
	f.bulkGotActor = actorID
	f.bulkGotIDs = ids
	f.bulkGotPatch = patch
	if f.bulkErr != nil {
		return nil, f.bulkErr
	}
	return f.bulkResp, nil
}

func (f *fakeRepo) ListRecentSignIns(_ context.Context, _, _ string, _ int) ([]SignInEvent, error) {
	return []SignInEvent{}, nil
}

func (f *fakeRepo) GetUser(_ context.Context, _, _ string) (UserRecord, error) {
	if f.getUserErr != nil {
		return UserRecord{}, f.getUserErr
	}
	return f.getUserResp, nil
}

func (f *fakeRepo) PrepareResendInvite(ctx context.Context, _, _ string, expiresAt time.Time, onLocked func(context.Context) error) (UserRecord, error) {
	if f.resendErr != nil {
		return UserRecord{}, f.resendErr
	}
	if f.resendUser.ID == "" {
		return UserRecord{}, ErrUserNotFound
	}
	if !f.resendUser.MustChangePassword || !f.resendUser.Active {
		return UserRecord{}, ErrResendNotAllowed
	}
	if onLocked != nil {
		if err := onLocked(ctx); err != nil {
			return UserRecord{}, err
		}
	}
	rec := f.resendUser
	rec.InviteSeq++
	rec.InviteStatus = "pending"
	rec.TempPasswordExpiresAt = &expiresAt
	f.resendUser = rec
	return rec, nil
}

type fakeAuthAdmin struct {
	createdID    string
	createErr    error
	lastPassword string
	deletedIDs   []string
	deleteErr    error
	updatedPass  map[string]string
	updateErr    error
}

func (f *fakeAuthAdmin) CreateUser(_ context.Context, _, password, _, _ string) (string, error) {
	f.lastPassword = password
	if f.createErr != nil {
		return "", f.createErr
	}
	if f.createdID == "" {
		return testTargetID, nil
	}
	return f.createdID, nil
}

func (f *fakeAuthAdmin) DeleteUser(_ context.Context, userID string) error {
	f.deletedIDs = append(f.deletedIDs, userID)
	return f.deleteErr
}

func (f *fakeAuthAdmin) UpdateUserPassword(_ context.Context, userID, newPassword string) error {
	if f.updateErr != nil {
		return f.updateErr
	}
	if f.updatedPass == nil {
		f.updatedPass = make(map[string]string)
	}
	f.updatedPass[userID] = newPassword
	return nil
}

type fakeMailer struct {
	sent []InviteMessage
	err  error
}

func (f *fakeMailer) SendInvite(_ context.Context, msg InviteMessage) error {
	f.sent = append(f.sent, msg)
	return f.err
}

func adminClaims() auth.Claims {
	return auth.Claims{
		UserID: testActorID,
		Role:   "admin",
		Email:  "admin@christ.edu",
	}
}

func newTestRouter(h *Handler) http.Handler {
	r := chi.NewRouter()
	r.Post("/api/v1/admin/users", h.CreateUser)
	r.Get("/api/v1/admin/users", h.ListUsers)
	r.Patch("/api/v1/admin/users/bulk", h.BulkUpdateUsers)
	r.Patch("/api/v1/admin/users/{id}", h.UpdateUser)
	r.Delete("/api/v1/admin/users/{id}", h.DeleteUser)
	r.Post("/api/v1/admin/users/{id}/resend-invite", h.ResendInvite)
	return r
}

func serveAsAdmin(h *Handler, method, target, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
	rec := httptest.NewRecorder()
	newTestRouter(h).ServeHTTP(rec, req)
	return rec
}

func TestDeleteUserHandler(t *testing.T) {
	for _, tc := range []struct {
		name     string
		target   string
		checkErr error
		authErr  error
		status   int
		deletes  int
		recorded int
	}{
		{name: "deletes and records", target: testTargetID, status: 204, deletes: 1, recorded: 1},
		{name: "not yourself", target: adminClaims().UserID, status: 400},
		{name: "bad id", target: "nope", status: 400},
		{name: "unknown", target: testTargetID, checkErr: ErrUserNotFound, status: 404},
		{name: "last admin", target: testTargetID, checkErr: ErrLastAdmin, status: 409},
		{name: "has history", target: testTargetID, checkErr: ErrUserHasHistory, status: 409},
		{name: "auth provider down", target: testTargetID, authErr: ErrAuthUpstream, status: 502, deletes: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repo := &fakeRepo{deletableErr: tc.checkErr}
			authAdmin := &fakeAuthAdmin{deleteErr: tc.authErr}
			h := NewHandler(HandlerOptions{Repo: repo, AuthAdmin: authAdmin})

			rec := serveAsAdmin(h, http.MethodDelete, "/api/v1/admin/users/"+tc.target, "")

			if rec.Code != tc.status {
				t.Fatalf("status = %d, want %d; body=%s", rec.Code, tc.status, rec.Body.String())
			}
			if len(authAdmin.deletedIDs) != tc.deletes || len(repo.recordedDeletes) != tc.recorded {
				t.Fatalf("deleted %v, recorded %v", authAdmin.deletedIDs, repo.recordedDeletes)
			}
		})
	}
}

func TestCreateUserHandler(t *testing.T) {
	t.Run("201 success sends invite and never returns or logs temp password", func(t *testing.T) {
		var logBuf bytes.Buffer
		logger := slog.New(slog.NewJSONHandler(&logBuf, nil))
		repo := &fakeRepo{}
		authAdmin := &fakeAuthAdmin{createdID: testTargetID}
		mailer := &fakeMailer{}

		h := NewHandler(HandlerOptions{
			Repo:      repo,
			AuthAdmin: authAdmin,
			Mailer:    mailer,
			LoginURL:  "https://app.acadiq.test/login",
			Logger:    logger,
		})

		body := `{"full_name":"  Alice Doe  ","email":"Alice@Example.EDU","username":"Alice.Doe","role":"owner","is_admin":false}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/users", strings.NewReader(body))
		req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
		rec := httptest.NewRecorder()

		newTestRouter(h).ServeHTTP(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want 201; body=%s", rec.Code, rec.Body.String())
		}
		if len(authAdmin.lastPassword) != 16 {
			t.Fatalf("expected 16-char temp password sent to AuthAdmin, got len=%d", len(authAdmin.lastPassword))
		}
		if strings.Contains(rec.Body.String(), authAdmin.lastPassword) {
			t.Fatalf("response body leaked temp password!")
		}
		if strings.Contains(logBuf.String(), authAdmin.lastPassword) {
			t.Fatalf("logs leaked temp password!")
		}

		if len(mailer.sent) != 1 {
			t.Fatalf("mailer sent count = %d, want 1", len(mailer.sent))
		}
		if mailer.sent[0].TempPassword != authAdmin.lastPassword || mailer.sent[0].InviteSeq != 1 {
			t.Fatalf("unexpected mailer payload: seq=%d", mailer.sent[0].InviteSeq)
		}
		if mailer.sent[0].InstitutionName != DefaultInstitutionName {
			t.Fatalf("InstitutionName = %q, want %q", mailer.sent[0].InstitutionName, DefaultInstitutionName)
		}

		var resp CreateUserResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("unmarshal response: %v", err)
		}
		if resp.Invite.Status != "sent" || len(resp.Warnings) != 0 {
			t.Fatalf("invite=%+v warnings=%v, want sent/empty", resp.Invite, resp.Warnings)
		}
		if resp.User.Email != "alice@example.edu" || resp.User.FullName != "Alice Doe" {
			t.Fatalf("unexpected normalized user: %+v", resp.User)
		}
		if resp.User.Username == nil || *resp.User.Username != "alice.doe" {
			t.Fatalf("unexpected username: %v", resp.User.Username)
		}
		if len(repo.updateInviteCalls) != 1 || repo.updateInviteCalls[0].status != "sent" {
			t.Fatalf("expected UpdateInviteStatus('sent'), got %+v", repo.updateInviteCalls)
		}
	})

	t.Run("db insert failure triggers auth user rollback", func(t *testing.T) {
		repo := &fakeRepo{createErr: errors.New("db insert failed")}
		authAdmin := &fakeAuthAdmin{createdID: testTargetID}
		mailer := &fakeMailer{}
		h := NewHandler(HandlerOptions{Repo: repo, AuthAdmin: authAdmin, Mailer: mailer})

		body := `{"full_name":"Bob Smith","email":"bob@example.edu","role":"owner","is_admin":false}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/users", strings.NewReader(body))
		req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
		rec := httptest.NewRecorder()

		newTestRouter(h).ServeHTTP(rec, req)

		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500; body=%s", rec.Code, rec.Body.String())
		}
		if len(authAdmin.deletedIDs) != 1 || authAdmin.deletedIDs[0] != testTargetID {
			t.Fatalf("expected DeleteUser(%s) rollback, got %v", testTargetID, authAdmin.deletedIDs)
		}
		if len(mailer.sent) != 0 {
			t.Fatalf("expected no email sent on db failure")
		}
	})

	t.Run("mail failure returns 201 with invite.status=failed and warning", func(t *testing.T) {
		var logBuf bytes.Buffer
		logger := slog.New(slog.NewJSONHandler(&logBuf, nil))
		repo := &fakeRepo{}
		authAdmin := &fakeAuthAdmin{createdID: testTargetID}
		mailer := &fakeMailer{err: errors.New("resend delivery failed: status 422")}

		h := NewHandler(HandlerOptions{
			Repo:      repo,
			AuthAdmin: authAdmin,
			Mailer:    mailer,
			LoginURL:  "https://app.acadiq.test/login",
			Logger:    logger,
		})

		body := `{"full_name":"Carol Lee","email":"carol@example.edu","role":"owner","is_admin":false}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/users", strings.NewReader(body))
		req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
		rec := httptest.NewRecorder()

		newTestRouter(h).ServeHTTP(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want 201; body=%s", rec.Code, rec.Body.String())
		}
		if strings.Contains(rec.Body.String(), authAdmin.lastPassword) || strings.Contains(logBuf.String(), authAdmin.lastPassword) {
			t.Fatalf("temp password leaked on mail failure")
		}

		var resp CreateUserResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if resp.Invite.Status != "failed" || resp.User.InviteStatus != "failed" {
			t.Fatalf("expected failed invite status, got invite=%s user=%s", resp.Invite.Status, resp.User.InviteStatus)
		}
		if len(resp.Warnings) != 1 || resp.Warnings[0] != "email_delivery_failed" {
			t.Fatalf("warnings = %v, want [email_delivery_failed]", resp.Warnings)
		}
		if len(repo.updateInviteCalls) != 1 || repo.updateInviteCalls[0].status != "failed" {
			t.Fatalf("expected UpdateInviteStatus('failed'), got %+v", repo.updateInviteCalls)
		}
	})

	t.Run("duplicate email or username returns 409", func(t *testing.T) {
		repo := &fakeRepo{checkErr: ErrDuplicateAccount}
		h := NewHandler(HandlerOptions{Repo: repo, AuthAdmin: &fakeAuthAdmin{}})

		body := `{"full_name":"Dup User","email":"dup@example.edu","role":"owner","is_admin":false}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/users", strings.NewReader(body))
		req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
		rec := httptest.NewRecorder()

		newTestRouter(h).ServeHTTP(rec, req)
		if rec.Code != http.StatusConflict {
			t.Fatalf("status = %d, want 409; body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("is_admin=true forces role=admin", func(t *testing.T) {
		repo := &fakeRepo{}
		h := NewHandler(HandlerOptions{Repo: repo, AuthAdmin: &fakeAuthAdmin{}, Mailer: &fakeMailer{}})

		body := `{"full_name":"Admin User","email":"newadmin@example.edu","role":"owner","is_admin":true}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/users", strings.NewReader(body))
		req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
		rec := httptest.NewRecorder()

		newTestRouter(h).ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want 201; body=%s", rec.Code, rec.Body.String())
		}
		if repo.createInput.Role != "admin" {
			t.Fatalf("role = %q, want admin", repo.createInput.Role)
		}
	})

	t.Run("validation rejects unknown fields, bad email, and oversized body", func(t *testing.T) {
		h := NewHandler(HandlerOptions{Repo: &fakeRepo{}, AuthAdmin: &fakeAuthAdmin{}})
		router := newTestRouter(h)

		cases := []struct {
			name string
			body string
			want int
		}{
			{"unknown field", `{"full_name":"Alice","email":"a@b.edu","role":"owner","is_apex_admin":true}`, http.StatusBadRequest},
			{"bad email", `{"full_name":"Alice","email":"not-an-email","role":"owner"}`, http.StatusBadRequest},
			{"control char in name", "{\"full_name\":\"Al\\u0000ice\",\"email\":\"a@b.edu\",\"role\":\"owner\"}", http.StatusBadRequest},
			{"reviewer not assignable", `{"full_name":"Alice","email":"a@b.edu","role":"reviewer"}`, http.StatusBadRequest},
			{"viewer not assignable", `{"full_name":"Alice","email":"a@b.edu","role":"viewer"}`, http.StatusBadRequest},
			{"guest not assignable", `{"full_name":"Alice","email":"a@b.edu","role":"guest"}`, http.StatusBadRequest},
			{"viewer not assignable with is_admin", `{"full_name":"Alice","email":"a@b.edu","role":"viewer","is_admin":true}`, http.StatusBadRequest},
			{"missing role", `{"full_name":"Alice","email":"a@b.edu"}`, http.StatusBadRequest},
			{"oversized", strings.Repeat("a", int(MaxUserBodyBytes)+10), http.StatusRequestEntityTooLarge},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/users", strings.NewReader(tc.body))
				req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
				rec := httptest.NewRecorder()
				router.ServeHTTP(rec, req)
				if rec.Code != tc.want {
					t.Fatalf("status = %d, want %d; body=%s", rec.Code, tc.want, rec.Body.String())
				}
			})
		}
	})
}

func TestListUsersHandlerAndCursor(t *testing.T) {
	t.Run("list pagination and cursor round-trip", func(t *testing.T) {
		now := time.Now().UTC().Truncate(time.Nanosecond)
		cursor := encodeCursor(now, testTargetID)
		gotTime, gotID, err := decodeCursor(cursor)
		if err != nil {
			t.Fatalf("decodeCursor failed: %v", err)
		}
		if !gotTime.Equal(now) || gotID != testTargetID {
			t.Fatalf("cursor round-trip mismatch: got=(%v, %s) want=(%v, %s)", gotTime, gotID, now, testTargetID)
		}

		repo := &fakeRepo{
			listResp: ListUsersResponse{
				Items:      []UserRecord{{ID: testTargetID, FullName: "Alice", Email: "a@b.edu", Role: "viewer"}},
				NextCursor: cursor,
			},
		}
		h := NewHandler(HandlerOptions{Repo: repo})
		req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/users?limit=500&cursor="+cursor, nil)
		req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
		rec := httptest.NewRecorder()

		newTestRouter(h).ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		if repo.listGotFilter.Limit != maxListLimit {
			t.Fatalf("limit clamped = %d, want %d", repo.listGotFilter.Limit, maxListLimit)
		}
		if repo.listGotFilter.Cursor != cursor {
			t.Fatalf("cursor = %q, want %q", repo.listGotFilter.Cursor, cursor)
		}
	})

	t.Run("bad cursor returns 400", func(t *testing.T) {
		if _, _, err := decodeCursor("not-valid-cursor!!!"); !errors.Is(err, ErrInvalidCursor) {
			t.Fatalf("expected ErrInvalidCursor from decodeCursor, got %v", err)
		}

		repo := &fakeRepo{listErr: ErrInvalidCursor}
		h := NewHandler(HandlerOptions{Repo: repo})
		req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/users?cursor=bad", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
		rec := httptest.NewRecorder()

		newTestRouter(h).ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want 400; body=%s", rec.Code, rec.Body.String())
		}
	})
}

func TestListUsersHandlerFilters(t *testing.T) {
	cases := []struct {
		name  string
		query url.Values
		want  int
		got   ListUsersFilter
	}{
		{"no filter", url.Values{}, http.StatusOK, ListUsersFilter{Limit: defaultListLimit}},
		{
			"all filters",
			url.Values{"q": {"  Asha 50%_\\ "}, "role": {"owner"}, "status": {"pending"}, "limit": {"10"}, "cursor": {"abc"}},
			http.StatusOK,
			ListUsersFilter{Limit: 10, Cursor: "abc", Query: "Asha 50%_\\", Role: "owner", Status: "pending"},
		},
		{"former role cannot be filtered", url.Values{"role": {"reviewer"}}, http.StatusBadRequest, ListUsersFilter{}},
		{"disabled", url.Values{"status": {"disabled"}}, http.StatusOK, ListUsersFilter{Limit: defaultListLimit, Status: "disabled"}},
		{"q of 200 characters", url.Values{"q": {strings.Repeat("é", 200)}}, http.StatusOK, ListUsersFilter{Limit: defaultListLimit, Query: strings.Repeat("é", 200)}},
		{"q too long", url.Values{"q": {strings.Repeat("a", 201)}}, http.StatusBadRequest, ListUsersFilter{}},
		{"q with NUL", url.Values{"q": {"a\x00b"}}, http.StatusBadRequest, ListUsersFilter{}},
		{"q not UTF-8", url.Values{"q": {"a\xff"}}, http.StatusBadRequest, ListUsersFilter{}},
		{"unknown role", url.Values{"role": {"root"}}, http.StatusBadRequest, ListUsersFilter{}},
		{"unknown status", url.Values{"status": {"all"}}, http.StatusBadRequest, ListUsersFilter{}},
		{"bad limit", url.Values{"limit": {"0"}}, http.StatusBadRequest, ListUsersFilter{}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo := &fakeRepo{}
			rec := serveAsAdmin(NewHandler(HandlerOptions{Repo: repo}), http.MethodGet, "/api/v1/admin/users?"+tc.query.Encode(), "")
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d; body=%s", rec.Code, tc.want, rec.Body.String())
			}
			if repo.listGotFilter != tc.got {
				t.Fatalf("filter = %+v, want %+v", repo.listGotFilter, tc.got)
			}
			if tc.want != http.StatusOK && repo.listCalls != 0 {
				t.Fatal("repository must not be queried for a rejected filter")
			}
		})
	}
}

func bulkBody(n int) string {
	ids := make([]string, n)
	for i := range ids {
		ids[i] = fmt.Sprintf(`"00000000-0000-4000-8000-%012d"`, i)
	}
	return `{"user_ids":[` + strings.Join(ids, ",") + `],"active":false}`
}

func TestBulkUpdateUsersHandler(t *testing.T) {
	const (
		idA    = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
		target = "/api/v1/admin/users/bulk"
	)

	t.Run("200 passes unique ids in request order", func(t *testing.T) {
		repo := &fakeRepo{bulkResp: []UserRecord{{ID: testTargetID}, {ID: idA}}}
		body := `{"user_ids":["` + testTargetID + `","` + idA + `","` + strings.ToUpper(idA) + `"],"role":" Owner ","active":true}`
		rec := serveAsAdmin(NewHandler(HandlerOptions{Repo: repo}), http.MethodPatch, target, body)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		if !slices.Equal(repo.bulkGotIDs, []string{testTargetID, idA}) || repo.bulkGotActor != testActorID {
			t.Fatalf("ids = %v, actor = %s", repo.bulkGotIDs, repo.bulkGotActor)
		}
		p := repo.bulkGotPatch
		if p.FullName != nil || p.Role == nil || *p.Role != "owner" || p.Active == nil || !*p.Active {
			t.Fatalf("unexpected patch %+v", p)
		}
		var resp BulkUpdateUsersResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil || len(resp.Updated) != 2 {
			t.Fatalf("updated = %+v, err = %v", resp.Updated, err)
		}
	})

	t.Run("active only leaves the role alone, 100 ids allowed", func(t *testing.T) {
		repo := &fakeRepo{}
		rec := serveAsAdmin(NewHandler(HandlerOptions{Repo: repo}), http.MethodPatch, target, bulkBody(100))
		if rec.Code != http.StatusOK || len(repo.bulkGotIDs) != 100 || repo.bulkGotPatch.Role != nil {
			t.Fatalf("status = %d, ids = %d, patch = %+v", rec.Code, len(repo.bulkGotIDs), repo.bulkGotPatch)
		}
	})

	one := `"user_ids":["` + idA + `"]`
	rejected := []struct {
		name string
		body string
		want int
	}{
		{"empty body", ``, http.StatusBadRequest},
		{"not an object", `[]`, http.StatusBadRequest},
		{"trailing data", `{` + one + `,"active":true}{}`, http.StatusBadRequest},
		{"unknown field", `{` + one + `,"active":true,"email":"x@y.edu"}`, http.StatusBadRequest},
		{"full_name not allowed", `{` + one + `,"full_name":"Same Name"}`, http.StatusBadRequest},
		{"empty patch", `{` + one + `}`, http.StatusBadRequest},
		{"null role", `{` + one + `,"role":null,"active":true}`, http.StatusBadRequest},
		{"null ids", `{"user_ids":null,"active":true}`, http.StatusBadRequest},
		{"no ids field", `{"active":true}`, http.StatusBadRequest},
		{"no ids", `{"user_ids":[],"active":true}`, http.StatusBadRequest},
		{"101 ids", bulkBody(101), http.StatusBadRequest},
		{"malformed uuid", `{"user_ids":["` + idA + `","nope"],"active":true}`, http.StatusBadRequest},
		{"null id", `{"user_ids":[null],"active":true}`, http.StatusBadRequest},
		{"numeric id", `{"user_ids":[1],"active":true}`, http.StatusBadRequest},
		{"string active", `{` + one + `,"active":"false"}`, http.StatusBadRequest},
		{"dormant role", `{` + one + `,"role":"reviewer"}`, http.StatusBadRequest},
		{"own id", `{"user_ids":["` + idA + `","` + testActorID + `"],"active":true}`, http.StatusBadRequest},
		{"oversized", strings.Repeat("a", int(MaxUserBodyBytes)+10), http.StatusRequestEntityTooLarge},
	}
	for _, tc := range rejected {
		t.Run("rejects "+tc.name, func(t *testing.T) {
			repo := &fakeRepo{}
			rec := serveAsAdmin(NewHandler(HandlerOptions{Repo: repo}), http.MethodPatch, target, tc.body)
			if rec.Code != tc.want || repo.bulkCalls != 0 {
				t.Fatalf("status = %d, repo calls = %d, want %d and none; body=%s", rec.Code, repo.bulkCalls, tc.want, rec.Body.String())
			}
		})
	}

	repoErrors := []struct {
		name string
		err  error
		want int
		code string
	}{
		{"unknown id", ErrUserNotFound, http.StatusNotFound, "not_found"},
		{"last admin", fmt.Errorf("bulk: %w", &pgconn.PgError{Code: "P0409", Message: "last active admin"}), http.StatusConflict, "conflict"},
		{"conflict sentinel", ErrConflict, http.StatusConflict, "conflict"},
		{"refused by the database guard", &pgconn.PgError{Code: "42501"}, http.StatusForbidden, "forbidden"},
		{"no database", db.ErrPoolUnavailable, http.StatusServiceUnavailable, "service_unavailable"},
	}
	for _, tc := range repoErrors {
		t.Run("maps "+tc.name, func(t *testing.T) {
			rec := serveAsAdmin(NewHandler(HandlerOptions{Repo: &fakeRepo{bulkErr: tc.err}}), http.MethodPatch, target, `{`+one+`,"active":false}`)
			var body httpx.ErrorBody
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatalf("unmarshal: %v", err)
			}
			if rec.Code != tc.want || body.Error != tc.code {
				t.Fatalf("got %d %q, want %d %q", rec.Code, body.Error, tc.want, tc.code)
			}
		})
	}

	t.Run("401 without claims", func(t *testing.T) {
		rec := httptest.NewRecorder()
		newTestRouter(NewHandler(HandlerOptions{Repo: &fakeRepo{}})).ServeHTTP(rec,
			httptest.NewRequest(http.MethodPatch, target, strings.NewReader(`{`+one+`,"active":false}`)))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
	})
}

func TestUpdateUserHandler(t *testing.T) {
	t.Run("200 updates role and active", func(t *testing.T) {
		repo := &fakeRepo{
			updateUserResp: UserRecord{
				ID:       testTargetID,
				FullName: "Target User",
				Email:    "target@example.edu",
				Role:     "owner",
				Active:   false,
			},
		}
		h := NewHandler(HandlerOptions{Repo: repo})

		req := httptest.NewRequest(http.MethodPatch, "/api/v1/admin/users/"+testTargetID, strings.NewReader(`{"role":"owner","active":false}`))
		req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
		rec := httptest.NewRecorder()

		newTestRouter(h).ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		if repo.updateGotPatch.Role == nil || *repo.updateGotPatch.Role != "owner" {
			t.Fatalf("expected role=owner patch")
		}
		if repo.updateGotPatch.Active == nil || *repo.updateGotPatch.Active != false {
			t.Fatalf("expected active=false patch")
		}
	})

	t.Run("a role that cannot be assigned returns 400 without an update", func(t *testing.T) {
		for _, role := range []string{"reviewer", "viewer", "guest", "root", ""} {
			repo := &fakeRepo{}
			rec := serveAsAdmin(NewHandler(HandlerOptions{Repo: repo}), http.MethodPatch,
				"/api/v1/admin/users/"+testTargetID, `{"role":"`+role+`"}`)
			if rec.Code != http.StatusBadRequest || repo.updateCalls != 0 {
				t.Fatalf("role %q: status = %d, updates = %d, want 400 and none", role, rec.Code, repo.updateCalls)
			}
		}
	})

	t.Run("a dormant role can be disabled and enabled without touching the role", func(t *testing.T) {
		for _, body := range []string{`{"active":false}`, `{"active":true}`} {
			repo := &fakeRepo{updateUserResp: UserRecord{ID: testTargetID, Role: "reviewer"}}
			rec := serveAsAdmin(NewHandler(HandlerOptions{Repo: repo}), http.MethodPatch,
				"/api/v1/admin/users/"+testTargetID, body)
			if rec.Code != http.StatusOK || repo.updateGotPatch.Role != nil || repo.updateGotPatch.Active == nil {
				t.Fatalf("%s: status = %d, patch = %+v", body, rec.Code, repo.updateGotPatch)
			}
		}
	})

	t.Run("self role or active change returns 400", func(t *testing.T) {
		h := NewHandler(HandlerOptions{Repo: &fakeRepo{}})
		router := newTestRouter(h)

		for _, payload := range []string{`{"role":"owner"}`, `{"active":false}`} {
			req := httptest.NewRequest(http.MethodPatch, "/api/v1/admin/users/"+testActorID, strings.NewReader(payload))
			req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("payload %s: status = %d, want 400; body=%s", payload, rec.Code, rec.Body.String())
			}
		}
	})

	t.Run("missing user returns 404", func(t *testing.T) {
		repo := &fakeRepo{updateUserErr: ErrUserNotFound}
		h := NewHandler(HandlerOptions{Repo: repo})

		req := httptest.NewRequest(http.MethodPatch, "/api/v1/admin/users/"+testTargetID, strings.NewReader(`{"active":false}`))
		req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
		rec := httptest.NewRecorder()

		newTestRouter(h).ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want 404; body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("last active admin P0409 returns 409", func(t *testing.T) {
		repo := &fakeRepo{
			updateUserErr: fmt.Errorf("update: %w", &pgconn.PgError{Code: "P0409", Message: "Cannot remove, demote, deactivate, or move the last active admin"}),
		}
		h := NewHandler(HandlerOptions{Repo: repo})

		req := httptest.NewRequest(http.MethodPatch, "/api/v1/admin/users/"+testTargetID, strings.NewReader(`{"role":"owner"}`))
		req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
		rec := httptest.NewRecorder()

		newTestRouter(h).ServeHTTP(rec, req)
		if rec.Code != http.StatusConflict {
			t.Fatalf("status = %d, want 409; body=%s", rec.Code, rec.Body.String())
		}
	})
}

func TestResendInviteHandler(t *testing.T) {
	t.Run("200 resends invite on pending active user with new temp password and seq=2", func(t *testing.T) {
		pendingUser := UserRecord{
			ID:                 testTargetID,
			FullName:           "Pending User",
			Email:              "pending@example.edu",
			Role:               "viewer",
			Active:             true,
			MustChangePassword: true,
			InviteStatus:       "sent",
			InviteSeq:          1,
		}
		repo := &fakeRepo{
			resendUser: pendingUser,
		}
		authAdmin := &fakeAuthAdmin{}
		mailer := &fakeMailer{}

		h := NewHandler(HandlerOptions{
			Repo:            repo,
			AuthAdmin:       authAdmin,
			Mailer:          mailer,
			InstitutionName: "Test Univ",
			LoginURL:        "https://app.acadiq.test/login",
		})

		req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/users/"+testTargetID+"/resend-invite", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
		rec := httptest.NewRecorder()

		newTestRouter(h).ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
		}

		newPass := authAdmin.updatedPass[testTargetID]
		if len(newPass) != 16 {
			t.Fatalf("expected 16-char updated password, got len=%d", len(newPass))
		}
		if strings.Contains(rec.Body.String(), newPass) {
			t.Fatalf("response leaked new temp password")
		}
		if len(mailer.sent) != 1 || mailer.sent[0].InviteSeq != 2 || mailer.sent[0].TempPassword != newPass || mailer.sent[0].InstitutionName != "Test Univ" {
			t.Fatalf("unexpected resend mailer call: %+v", mailer.sent)
		}
		if len(repo.updateInviteCalls) != 1 || repo.updateInviteCalls[0].seq != 2 || repo.updateInviteCalls[0].status != "sent" {
			t.Fatalf("expected UpdateInviteStatus(seq=2, sent), got %+v", repo.updateInviteCalls)
		}
	})

	t.Run("409 when user already accepted or inactive", func(t *testing.T) {
		cases := []struct {
			name string
			user UserRecord
		}{
			{
				name: "already accepted",
				user: UserRecord{ID: testTargetID, Active: true, MustChangePassword: false},
			},
			{
				name: "inactive",
				user: UserRecord{ID: testTargetID, Active: false, MustChangePassword: true},
			},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				repo := &fakeRepo{resendUser: tc.user}
				authAdmin := &fakeAuthAdmin{}
				mailer := &fakeMailer{}
				h := NewHandler(HandlerOptions{Repo: repo, AuthAdmin: authAdmin, Mailer: mailer})

				req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/users/"+testTargetID+"/resend-invite", nil)
				req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
				rec := httptest.NewRecorder()

				newTestRouter(h).ServeHTTP(rec, req)
				if rec.Code != http.StatusConflict {
					t.Fatalf("status = %d, want 409; body=%s", rec.Code, rec.Body.String())
				}
				if len(authAdmin.updatedPass) != 0 || len(mailer.sent) != 0 {
					t.Fatalf("expected no password update or email when resend rejected")
				}
			})
		}
	})

	t.Run("404 when user missing", func(t *testing.T) {
		repo := &fakeRepo{}
		authAdmin := &fakeAuthAdmin{}
		mailer := &fakeMailer{}
		h := NewHandler(HandlerOptions{Repo: repo, AuthAdmin: authAdmin, Mailer: mailer})

		req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/users/"+testTargetID+"/resend-invite", nil)
		req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
		rec := httptest.NewRecorder()

		newTestRouter(h).ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want 404; body=%s", rec.Code, rec.Body.String())
		}
		if len(authAdmin.updatedPass) != 0 || len(mailer.sent) != 0 {
			t.Fatalf("expected no password update or email when user missing")
		}
	})

	t.Run("auth update failure rolls back without bumping invite_seq", func(t *testing.T) {
		pendingUser := UserRecord{
			ID:                 testTargetID,
			FullName:           "Pending User",
			Email:              "pending@example.edu",
			Role:               "viewer",
			Active:             true,
			MustChangePassword: true,
			InviteStatus:       "sent",
			InviteSeq:          1,
		}
		cases := []struct {
			name   string
			err    error
			status int
		}{
			{"unavailable", ErrAuthUnavailable, http.StatusServiceUnavailable},
			{"upstream", ErrAuthUpstream, http.StatusBadGateway},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				repo := &fakeRepo{resendUser: pendingUser}
				authAdmin := &fakeAuthAdmin{updateErr: tc.err}
				mailer := &fakeMailer{}
				h := NewHandler(HandlerOptions{Repo: repo, AuthAdmin: authAdmin, Mailer: mailer})

				req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/users/"+testTargetID+"/resend-invite", nil)
				req = req.WithContext(auth.WithClaims(req.Context(), adminClaims()))
				rec := httptest.NewRecorder()

				newTestRouter(h).ServeHTTP(rec, req)
				if rec.Code != tc.status {
					t.Fatalf("status = %d, want %d; body=%s", rec.Code, tc.status, rec.Body.String())
				}
				if repo.resendUser.InviteSeq != 1 {
					t.Fatalf("invite_seq = %d, want 1 (unchanged on rollback)", repo.resendUser.InviteSeq)
				}
				if len(mailer.sent) != 0 {
					t.Fatalf("expected no email sent when auth update failed")
				}
			})
		}
	})
}
