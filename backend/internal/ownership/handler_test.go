package ownership

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/users"
)

const (
	callerID = "11111111-1111-1111-1111-111111111111"
	personA  = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	personB  = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
	itemOne  = "00000000-0000-0000-0000-000000000001"
	itemTwo  = "00000000-0000-0000-0000-000000000002"
)

type fakeRepo struct {
	err     error
	list    OwnershipList
	items   []Item
	item    Item
	count   int
	preview HandoverPreview

	calls       []string // "method:arg:arg"
	assignInput AssignInput
	unowned     bool
}

func (f *fakeRepo) record(parts ...string) { f.calls = append(f.calls, strings.Join(parts, ":")) }

func (f *fakeRepo) ListOwnership(_ context.Context, actorID string, unownedOnly bool) (OwnershipList, error) {
	f.record("list", actorID)
	f.unowned = unownedOnly
	return f.list, f.err
}

func (f *fakeRepo) Assign(_ context.Context, actorID string, input AssignInput) (int, error) {
	f.record("assign", actorID)
	f.assignInput = input
	return f.count, f.err
}

func (f *fakeRepo) End(_ context.Context, actorID, itemID string) (Item, error) {
	f.record("end", actorID, itemID)
	return f.item, f.err
}

func (f *fakeRepo) PreviewHandover(_ context.Context, actorID, from, to string) (HandoverPreview, error) {
	f.record("preview", actorID, from, to)
	return f.preview, f.err
}

func (f *fakeRepo) ExecuteHandover(_ context.Context, actorID, from, to string) (int, error) {
	f.record("execute", actorID, from, to)
	return f.count, f.err
}

func (f *fakeRepo) ListOwnedItems(_ context.Context, actorID, userID string) ([]Item, error) {
	f.record("owned", actorID, userID)
	return f.items, f.err
}

func (f *fakeRepo) ListWorkspace(_ context.Context, actorID string) ([]Item, error) {
	f.record("workspace", actorID)
	return f.items, f.err
}

func (f *fakeRepo) SaveValue(_ context.Context, actorID, itemID, value, evidence string) (Item, error) {
	f.record("save", actorID, itemID, value, evidence)
	return f.item, f.err
}

func (f *fakeRepo) VerifyValue(_ context.Context, actorID, itemID string, seenAt time.Time) (Item, error) {
	f.record("verify", actorID, itemID, seenAt.Format(time.RFC3339Nano))
	return f.item, f.err
}

type fakeUsers struct {
	user      users.UserRecord
	userErr   error
	signIns   []users.SignInEvent
	signInErr error
	calls     []string
}

func (f *fakeUsers) GetUser(_ context.Context, actorID, userID string) (users.UserRecord, error) {
	f.calls = append(f.calls, "user:"+actorID+":"+userID)
	return f.user, f.userErr
}

func (f *fakeUsers) ListRecentSignIns(_ context.Context, actorID, userID string, _ int) ([]users.SignInEvent, error) {
	f.calls = append(f.calls, "signins:"+actorID+":"+userID)
	return f.signIns, f.signInErr
}

func serve(h *Handler, method, path, body string, withClaims bool) *httptest.ResponseRecorder {
	r := chi.NewRouter()
	r.Get("/admin/ownership", h.ListOwnership)
	r.Post("/admin/ownership/assign", h.Assign)
	r.Post("/admin/ownership/{id}/end", h.End)
	r.Post("/admin/handover/preview", h.PreviewHandover)
	r.Post("/admin/handover/execute", h.ExecuteHandover)
	r.Get("/admin/users/{id}", h.GetUserDetail)
	r.Get("/profile/me", h.GetProfile)
	r.Get("/workspace/items", h.ListWorkspace)
	r.Put("/workspace/items/{id}", h.SaveValue)
	r.Post("/workspace/items/{id}/verify", h.VerifyValue)

	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if withClaims {
		req = req.WithContext(auth.WithClaims(req.Context(), auth.Claims{UserID: callerID, Role: "admin"}))
	}
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	return rec
}

func wantError(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) string {
	t.Helper()
	var body struct{ Error, Message string }
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("error body is not JSON: %s", rec.Body.String())
	}
	if rec.Code != status || body.Error != code || body.Message == "" {
		t.Fatalf("got %d %s, want %d %s", rec.Code, rec.Body.String(), status, code)
	}
	return body.Message
}

func wantStatus(t *testing.T, rec *httptest.ResponseRecorder, status int) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status=%d body=%s, want %d", rec.Code, rec.Body.String(), status)
	}
}

const (
	validHandover = `{"from_user_id":"` + personA + `","to_user_id":"` + personB + `"}`
	validSave     = `{"value_text":"42","evidence_note":""}`
	validAssign   = `{"item_ids":["` + itemOne + `"],"owner_id":"` + personA + `","deputy_id":null,"start_date":"2026-12-01","end_date":null}`
)

var endpoints = []struct{ method, path, body string }{
	{"GET", "/admin/ownership", ""},
	{"POST", "/admin/ownership/assign", validAssign},
	{"POST", "/admin/ownership/" + itemOne + "/end", ""},
	{"POST", "/admin/handover/preview", validHandover},
	{"POST", "/admin/handover/execute", validHandover},
	{"GET", "/admin/users/" + personA, ""},
	{"GET", "/profile/me", ""},
	{"GET", "/workspace/items", ""},
	{"PUT", "/workspace/items/" + itemOne, validSave},
	{"POST", "/workspace/items/" + itemOne + "/verify", `{"seen_at":"2026-12-10T12:00:00.123456Z"}`},
}

func TestEveryEndpointNeedsClaimsAndRepository(t *testing.T) {
	for _, e := range endpoints {
		repo := &fakeRepo{}
		wantError(t, serve(NewHandler(HandlerOptions{Repo: repo, Users: &fakeUsers{}}), e.method, e.path, e.body, false), 401, "unauthorized")
		if len(repo.calls) != 0 {
			t.Fatalf("%s %s reached the repository without claims", e.method, e.path)
		}
		wantError(t, serve(NewHandler(HandlerOptions{}), e.method, e.path, e.body, true), 503, "service_unavailable")
	}
}

func TestEveryEndpointMapsRepositoryErrors(t *testing.T) {
	pg := func(state, detail, message string) error {
		return fmt.Errorf("query: %w", &pgconn.PgError{Code: state, Detail: detail, Message: message})
	}
	cases := []struct {
		name    string
		err     error
		status  int
		code    string
		message string
	}{
		{"known code", pg("P0403", "ownership_expired", "Save refused: x."), 403, "ownership_expired", "Save refused: x."},
		{"unknown detail", pg("P0400", "secret_code", "secret"), 500, "internal_error", ""},
		{"no detail", pg("P0403", "", "secret"), 500, "internal_error", ""},
		{"code under the wrong state", pg("P0400", "forbidden", "secret"), 500, "internal_error", ""},
		{"known detail on a system error", pg("XX000", "not_found", "secret"), 500, "internal_error", ""},
		{"row-level security", pg("42501", "", "secret"), 500, "internal_error", ""},
		{"plain error", errors.New("secret"), 500, "internal_error", ""},
		{"no database", db.ErrPoolUnavailable, 503, "service_unavailable", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			for _, e := range endpoints {
				var logs bytes.Buffer
				userID := callerID
				if strings.HasPrefix(e.path, "/admin/users/") {
					userID = personA
				}
				h := NewHandler(HandlerOptions{
					Repo:   &fakeRepo{err: tc.err},
					Users:  &fakeUsers{user: users.UserRecord{ID: userID}},
					Logger: slog.New(slog.NewTextHandler(&logs, nil)),
				})
				rec := serve(h, e.method, e.path, e.body, true)
				message := wantError(t, rec, tc.status, tc.code)
				if tc.message != "" && message != tc.message {
					t.Fatalf("message=%q, want %q", message, tc.message)
				}
				if strings.Contains(rec.Body.String(), "secret") {
					t.Fatalf("internal text leaked: %s", rec.Body.String())
				}
				if logged := logs.Len() > 0; logged != (tc.status == 500) {
					t.Fatalf("%s %s logged=%v for status %d", e.method, e.path, logged, tc.status)
				}
			}
		})
	}
}

func TestAsErrorTable(t *testing.T) {
	want := map[string]struct {
		state  string
		status int
	}{
		"invalid_dates": {"P0400", 400}, "inactive_user": {"P0400", 400}, "bad_request": {"P0400", 400},
		"handover_failed": {"P0400", 400}, "no_value": {"P0400", 400},
		"forbidden": {"P0403", 403}, "ownership_expired": {"P0403", 403},
		"not_found": {"P0404", 404}, "overlapping_ownership": {"P0409", 409}, "value_changed": {"P0409", 409},
		"item_inactive": {"P0409", 409}, "item_frozen": {"P0409", 409},
		"verified_value_locked": {"P0409", 409}, "unknown_item": {"P0404", 404},
		"calculated_value": {"P0409", 409}, "invalid_value": {"P0400", 400}, "evidence_required": {"P0400", 400},
	}
	if len(want) != len(errorDefinitions) {
		t.Fatalf("%d known codes, want %d", len(errorDefinitions), len(want))
	}
	for code, w := range want {
		got, ok := AsError(&pgconn.PgError{Code: w.state, Detail: code, Message: "m"})
		if !ok || got.Status != w.status || got.Code != code || got.Message != "m" {
			t.Errorf("%s: got %+v ok=%v", code, got, ok)
		}
		if got, _ := AsError(&pgconn.PgError{Code: w.state, Detail: code}); got.Message == "" {
			t.Errorf("%s: no default message", code)
		}
	}
	if _, ok := AsError(nil); ok {
		t.Error("nil is not an ownership error")
	}
}

func TestListOwnership(t *testing.T) {
	t.Run("empty lists are arrays", func(t *testing.T) {
		repo := &fakeRepo{}
		rec := serve(NewHandler(HandlerOptions{Repo: repo}), "GET", "/admin/ownership", "", true)
		wantStatus(t, rec, 200)
		if rec.Body.String() != `{"items":[],"people":[]}` || repo.unowned {
			t.Fatalf("body=%s unowned=%v", rec.Body.String(), repo.unowned)
		}
	})
	t.Run("filter", func(t *testing.T) {
		repo := &fakeRepo{}
		h := NewHandler(HandlerOptions{Repo: repo})
		wantStatus(t, serve(h, "GET", "/admin/ownership?unowned=true", "", true), 200)
		if !repo.unowned {
			t.Fatal("unowned filter not passed on")
		}
		wantError(t, serve(h, "GET", "/admin/ownership?unowned=maybe", "", true), 400, "bad_request")
	})
}

func TestItemJSONShape(t *testing.T) {
	encoded, err := json.Marshal(Item{})
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if err := json.Unmarshal(encoded, &fields); err != nil {
		t.Fatal(err)
	}
	want := []string{
		"code", "deputy_id", "deputy_name", "end_date", "evidence_note", "framework", "id", "last_edited_at",
		"last_edited_by", "open_tasks", "owner_id", "owner_name", "start_date", "status", "title", "unit",
		"value_text", "verified",
	}
	var got []string
	for name := range fields {
		got = append(got, name)
	}
	slices.Sort(got)
	if !slices.Equal(got, want) {
		t.Fatalf("fields=%v, want %v", got, want)
	}
	if fields["owner_id"] != nil || fields["start_date"] != nil {
		t.Fatalf("absent owner and dates must be null: %s", encoded)
	}
}

func TestAssignValid(t *testing.T) {
	str := func(s string) *string { return &s }
	cases := []struct {
		name, body string
		want       AssignInput
	}{
		{
			"ids are normalised and deduplicated, empty end date is null",
			`{"item_ids":["` + itemOne + `"," ` + itemOne + `","` + itemTwo + `"],"owner_id":"` + strings.ToUpper(personA) +
				`","deputy_id":"` + personB + `","start_date":" 2026-12-01 ","end_date":""}`,
			AssignInput{ItemIDs: []string{itemOne, itemTwo}, OwnerID: str(personA), DeputyID: str(personB), StartDate: str("2026-12-01")},
		},
		{
			"same first and last day",
			`{"item_ids":["` + itemOne + `"],"owner_id":null,"deputy_id":"` + personB + `","start_date":"2028-02-29","end_date":"2028-02-29"}`,
			AssignInput{ItemIDs: []string{itemOne}, DeputyID: str(personB), StartDate: str("2028-02-29"), EndDate: str("2028-02-29")},
		},
		{
			"nobody assigned needs no start date",
			`{"item_ids":["` + itemOne + `"],"owner_id":null,"deputy_id":null,"start_date":"","end_date":null}`,
			AssignInput{ItemIDs: []string{itemOne}},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo := &fakeRepo{count: 2}
			rec := serve(NewHandler(HandlerOptions{Repo: repo}), "POST", "/admin/ownership/assign", tc.body, true)
			wantStatus(t, rec, 200)
			if rec.Body.String() != `{"updated_count":2}` {
				t.Fatalf("body=%s", rec.Body.String())
			}
			if !reflect.DeepEqual(repo.assignInput, tc.want) {
				t.Fatalf("input=%+v, want %+v", repo.assignInput, tc.want)
			}
		})
	}
}

func manyItemIDs(n int) string {
	ids := make([]string, n)
	for i := range ids {
		ids[i] = fmt.Sprintf(`"00000000-0000-0000-0000-%012d"`, i)
	}
	return strings.Join(ids, ",")
}

func TestAssignItemLimit(t *testing.T) {
	body := func(n int) string {
		return `{"item_ids":[` + manyItemIDs(n) + `],"owner_id":null,"deputy_id":null}`
	}
	h := NewHandler(HandlerOptions{Repo: &fakeRepo{}})
	wantStatus(t, serve(h, "POST", "/admin/ownership/assign", body(200), true), 200)
	wantError(t, serve(h, "POST", "/admin/ownership/assign", body(201), true), 400, "bad_request")
}

func TestAssignRejects(t *testing.T) {
	assign := func(items, owner, deputy, start, end string) string {
		return `{"item_ids":` + items + `,"owner_id":` + owner + `,"deputy_id":` + deputy + `,"start_date":` + start + `,"end_date":` + end + `}`
	}
	one, a, b := `["`+itemOne+`"]`, `"`+personA+`"`, `"`+personB+`"`
	cases := []struct {
		name, body string
		status     int
		code       string
	}{
		{"empty body", ``, 400, "bad_request"},
		{"array body", `[]`, 400, "bad_request"},
		{"unknown field", `{"item_ids":` + one + `,"owner_id":null,"deputy_id":null,"x":1}`, 400, "bad_request"},
		{"trailing data", assign(one, a, "null", `"2026-12-01"`, "null") + `{}`, 400, "bad_request"},
		{"no items", assign(`[]`, a, "null", `"2026-12-01"`, "null"), 400, "bad_request"},
		{"null items", assign(`null`, a, "null", `"2026-12-01"`, "null"), 400, "bad_request"},
		{"bad item id", assign(`["x"]`, a, "null", `"2026-12-01"`, "null"), 400, "bad_request"},
		{"bad owner id", assign(one, `"x"`, "null", `"2026-12-01"`, "null"), 400, "bad_request"},
		{"empty owner id", assign(one, `""`, "null", `"2026-12-01"`, "null"), 400, "bad_request"},
		{"numeric deputy id", assign(one, a, "7", `"2026-12-01"`, "null"), 400, "bad_request"},
		{"missing owner would silently end ownership", `{"item_ids":` + one + `,"deputy_id":` + b + `,"start_date":"2026-12-01"}`, 400, "bad_request"},
		{"missing deputy would silently end ownership", `{"item_ids":` + one + `,"owner_id":` + a + `,"start_date":"2026-12-01"}`, 400, "bad_request"},
		{"no start date", assign(one, a, "null", `null`, "null"), 400, "invalid_dates"},
		{"empty start date", assign(one, "null", b, `""`, "null"), 400, "invalid_dates"},
		{"timestamp", assign(one, a, "null", `"2026-12-01T00:00:00Z"`, "null"), 400, "invalid_dates"},
		{"impossible day", assign(one, a, "null", `"2026-02-30"`, "null"), 400, "invalid_dates"},
		{"year PostgreSQL refuses", assign(one, a, "null", `"0000-01-01"`, "null"), 400, "invalid_dates"},
		{"bad end date", assign(one, a, "null", `"2026-12-01"`, `"soon"`), 400, "invalid_dates"},
		{"end before start", assign(one, a, "null", `"2026-12-02"`, `"2026-12-01"`), 400, "invalid_dates"},
		{"deputy equals owner", assign(one, a, strings.ToUpper(a), `"2026-12-01"`, "null"), 409, "overlapping_ownership"},
		{"oversized", `{"item_ids":["` + strings.Repeat("a", 70*1024) + `"]}`, 413, "payload_too_large"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo := &fakeRepo{}
			wantError(t, serve(NewHandler(HandlerOptions{Repo: repo}), "POST", "/admin/ownership/assign", tc.body, true), tc.status, tc.code)
			if len(repo.calls) != 0 {
				t.Fatal("an invalid request reached the repository")
			}
		})
	}
}

func TestHandover(t *testing.T) {
	t.Run("preview", func(t *testing.T) {
		repo := &fakeRepo{preview: HandoverPreview{
			LeavingUserID: personA, LeavingUserName: "A", SuccessorUserID: personB, SuccessorUserName: "B",
		}}
		rec := serve(NewHandler(HandlerOptions{Repo: repo}), "POST", "/admin/handover/preview", validHandover, true)
		wantStatus(t, rec, 200)
		want := `{"leaving_user_id":"` + personA + `","leaving_user_name":"A","successor_user_id":"` + personB +
			`","successor_user_name":"B","items":[],"total_items":0,"total_open_tasks":0}`
		if rec.Body.String() != want {
			t.Fatalf("body=%s, want %s", rec.Body.String(), want)
		}
		if !slices.Equal(repo.calls, []string{"preview:" + callerID + ":" + personA + ":" + personB}) {
			t.Fatalf("calls=%v", repo.calls)
		}
	})
	t.Run("execute", func(t *testing.T) {
		repo := &fakeRepo{count: 3}
		rec := serve(NewHandler(HandlerOptions{Repo: repo}), "POST", "/admin/handover/execute", validHandover, true)
		wantStatus(t, rec, 200)
		if rec.Body.String() != `{"moved_items":3}` || !slices.Equal(repo.calls, []string{"execute:" + callerID + ":" + personA + ":" + personB}) {
			t.Fatalf("body=%s calls=%v", rec.Body.String(), repo.calls)
		}
	})
	t.Run("invalid requests", func(t *testing.T) {
		cases := []struct{ body, code string }{
			{`{}`, "bad_request"},
			{`{"from_user_id":"` + personA + `"}`, "bad_request"},
			{`{"from_user_id":"x","to_user_id":"` + personB + `"}`, "bad_request"},
			{`{"from_user_id":"` + personA + `","to_user_id":"` + personB + `","force":true}`, "bad_request"},
			{`{"from_user_id":"` + personA + `","to_user_id":"` + strings.ToUpper(personA) + `"}`, "handover_failed"},
		}
		for _, path := range []string{"/admin/handover/preview", "/admin/handover/execute"} {
			for _, tc := range cases {
				repo := &fakeRepo{}
				wantError(t, serve(NewHandler(HandlerOptions{Repo: repo}), "POST", path, tc.body, true), 400, tc.code)
				if len(repo.calls) != 0 {
					t.Fatalf("%s reached the repository", tc.body)
				}
			}
		}
	})
}

func TestUserDetailAndProfile(t *testing.T) {
	event := users.SignInEvent{ID: "7", At: time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC), Method: "password", Result: "success"}

	t.Run("detail reads the requested user", func(t *testing.T) {
		repo := &fakeRepo{items: []Item{{ID: itemOne}}}
		reader := &fakeUsers{user: users.UserRecord{ID: personA, FullName: "A"}, signIns: []users.SignInEvent{event}}
		rec := serve(NewHandler(HandlerOptions{Repo: repo, Users: reader}), "GET", "/admin/users/"+personA, "", true)
		wantStatus(t, rec, 200)
		var got UserDetailResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if got.User.ID != personA || len(got.OwnedItems) != 1 || len(got.RecentSignIns) != 1 {
			t.Fatalf("got %+v", got)
		}
		if !slices.Equal(repo.calls, []string{"owned:" + callerID + ":" + personA}) ||
			!slices.Equal(reader.calls, []string{"user:" + callerID + ":" + personA, "signins:" + callerID + ":" + personA}) {
			t.Fatalf("calls=%v %v", repo.calls, reader.calls)
		}
	})

	t.Run("profile only ever asks for the caller", func(t *testing.T) {
		repo, reader := &fakeRepo{}, &fakeUsers{user: users.UserRecord{ID: callerID}}
		rec := serve(NewHandler(HandlerOptions{Repo: repo, Users: reader}), "GET", "/profile/me?id="+personA+"&user_id="+personA, `{"id":"`+personA+`"}`, true)
		wantStatus(t, rec, 200)
		if !strings.Contains(rec.Body.String(), `"owned_items":[],"recent_sign_ins":[]`) {
			t.Fatalf("empty lists must be arrays: %s", rec.Body.String())
		}
		for _, call := range append(repo.calls, reader.calls...) {
			if !strings.HasSuffix(call, ":"+callerID+":"+callerID) {
				t.Fatalf("read someone else: %s", call)
			}
		}
	})

	t.Run("profile refuses a record of somebody else", func(t *testing.T) {
		reader := &fakeUsers{user: users.UserRecord{ID: personA, Email: "a@example.edu"}}
		rec := serve(NewHandler(HandlerOptions{Repo: &fakeRepo{}, Users: reader}), "GET", "/profile/me", "", true)
		wantError(t, rec, 500, "internal_error")
		if strings.Contains(rec.Body.String(), "a@example.edu") {
			t.Fatal("another person's data leaked")
		}
	})

	t.Run("failures", func(t *testing.T) {
		notFound := &fakeUsers{userErr: users.ErrUserNotFound}
		wantError(t, serve(NewHandler(HandlerOptions{Repo: &fakeRepo{}, Users: notFound}), "GET", "/admin/users/"+personA, "", true), 404, "not_found")
		wantError(t, serve(NewHandler(HandlerOptions{Repo: &fakeRepo{}, Users: notFound}), "GET", "/admin/users/nope", "", true), 400, "bad_request")
		wantError(t, serve(NewHandler(HandlerOptions{Repo: &fakeRepo{}}), "GET", "/profile/me", "", true), 503, "service_unavailable")
		broken := &fakeUsers{user: users.UserRecord{ID: personA}, signInErr: errors.New("boom")}
		wantError(t, serve(NewHandler(HandlerOptions{Repo: &fakeRepo{}, Users: broken}), "GET", "/admin/users/"+personA, "", true), 500, "internal_error")
	})
}

func TestWorkspace(t *testing.T) {
	path := "/workspace/items/" + itemOne

	t.Run("list", func(t *testing.T) {
		repo := &fakeRepo{}
		rec := serve(NewHandler(HandlerOptions{Repo: repo}), "GET", "/workspace/items", "", true)
		wantStatus(t, rec, 200)
		if rec.Body.String() != `{"items":[]}` || !slices.Equal(repo.calls, []string{"workspace:" + callerID}) {
			t.Fatalf("body=%s calls=%v", rec.Body.String(), repo.calls)
		}
	})

	t.Run("save trims and returns the item", func(t *testing.T) {
		repo := &fakeRepo{item: Item{ID: itemOne, ValueText: "42"}}
		rec := serve(NewHandler(HandlerOptions{Repo: repo}), "PUT", path, `{"value_text":"  42 ","evidence_note":" line 1\nline 2 "}`, true)
		wantStatus(t, rec, 200)
		if !slices.Equal(repo.calls, []string{"save:" + callerID + ":" + itemOne + ":42:line 1\nline 2"}) {
			t.Fatalf("calls=%q", repo.calls)
		}
		var got ItemResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || got.Item.ValueText != "42" {
			t.Fatalf("body=%s err=%v", rec.Body.String(), err)
		}
	})

	t.Run("limits count characters", func(t *testing.T) {
		h := NewHandler(HandlerOptions{Repo: &fakeRepo{}})
		body := func(value, evidence int) string {
			return `{"value_text":"` + strings.Repeat("क", value) + `","evidence_note":"` + strings.Repeat("é", evidence) + `"}`
		}
		wantStatus(t, serve(h, "PUT", path, body(500, 2000), true), 200)
		wantError(t, serve(h, "PUT", path, body(501, 0), true), 400, "bad_request")
		wantError(t, serve(h, "PUT", path, body(1, 2001), true), 400, "bad_request")
	})

	t.Run("save rejects", func(t *testing.T) {
		repo := &fakeRepo{}
		h := NewHandler(HandlerOptions{Repo: repo})
		for _, body := range []string{
			``, `null`, `{}`, `{"value_text":"   "}`, `{"value_text":42}`, `{"value_text":"a\u0000b"}`, `{"value_text":"a\nb"}`,
			`{"value_text":"1","evidence_note":"\u0000"}`, `{"value_text":"1","status":"verified"}`, `{"value_text":"1"} x`,
		} {
			wantError(t, serve(h, "PUT", path, body, true), 400, "bad_request")
		}
		wantError(t, serve(h, "PUT", "/workspace/items/nope", validSave, true), 400, "bad_request")
		if len(repo.calls) != 0 {
			t.Fatalf("calls=%v", repo.calls)
		}
	})

	t.Run("verify and end", func(t *testing.T) {
		repo := &fakeRepo{item: Item{ID: itemOne, Verified: true}}
		h := NewHandler(HandlerOptions{Repo: repo})
		wantStatus(t, serve(h, "POST", path+"/verify", `{"seen_at":"2026-12-10T12:00:00.123456Z"}`, true), 200)
		for _, body := range []string{"", "{}", `{"seen_at":null}`, `{"seen_at":"today"}`} {
			wantError(t, serve(h, "POST", path+"/verify", body, true), 400, "bad_request")
		}
		wantStatus(t, serve(h, "POST", "/admin/ownership/"+itemOne+"/end", "", true), 200)
		if !slices.Equal(repo.calls, []string{"verify:" + callerID + ":" + itemOne + ":2026-12-10T12:00:00.123456Z", "end:" + callerID + ":" + itemOne}) {
			t.Fatalf("calls=%v", repo.calls)
		}
		wantError(t, serve(h, "POST", "/workspace/items/nope/verify", `{"seen_at":"2026-12-10T12:00:00.123456Z"}`, true), 400, "bad_request")
		wantError(t, serve(h, "POST", "/admin/ownership/nope/end", "", true), 400, "bad_request")
	})
}
