package ownership

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/ownership/ownershiptest"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/users"
)

const missingID = "99999999-9999-4999-8999-999999999999"

func wantCode(t *testing.T, err error, code string) *Error {
	t.Helper()
	apiErr, ok := AsError(err)
	if !ok || apiErr.Code != code {
		t.Fatalf("err=%v, want %s", err, code)
	}
	return apiErr
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func ptr[T any](v T) *T { return &v }

func itemIDs(items []Item) []string {
	ids := []string{}
	for _, item := range items {
		ids = append(ids, item.ID)
	}
	slices.Sort(ids)
	return ids
}

func wantItems(t *testing.T, items []Item, want ...string) {
	t.Helper()
	slices.Sort(want)
	if got := itemIDs(items); !slices.Equal(got, want) {
		t.Fatalf("items=%v, want %v", got, want)
	}
}

func findItem(t *testing.T, items []Item, id string) Item {
	t.Helper()
	for _, item := range items {
		if item.ID == id {
			return item
		}
	}
	t.Fatalf("item %s is missing", id)
	return Item{}
}

func TestIntegrationAssignListAndEnd(t *testing.T) {
	env, ctx := ownershiptest.Open(t), context.Background()
	repo := NewPGRepository(env.Runner)
	admin, ann, ben := env.AddUser("Admin", "admin"), env.AddUser("Ann", "owner"), env.AddUser("Ben", "owner")
	x, code := env.AddItem("Item X")
	y, _ := env.AddItem("Item Y")

	count, err := repo.Assign(ctx, admin, AssignInput{
		ItemIDs: []string{x, y}, OwnerID: &ann, DeputyID: &ben, StartDate: ptr(env.Day(0)), EndDate: ptr(env.Day(30)),
	})
	must(t, err)
	if count != 2 {
		t.Fatalf("count=%d, want 2", count)
	}

	list, err := repo.ListOwnership(ctx, admin, false)
	must(t, err)
	item := findItem(t, list.Items, x)
	if item.Code != code || item.Framework != "NAAC" || item.Title != "Item X" || item.Unit != "%" ||
		item.OwnerID == nil || *item.OwnerID != ann || *item.OwnerName != "Ann" || *item.DeputyID != ben || *item.DeputyName != "Ben" ||
		*item.StartDate != env.Day(0) || *item.EndDate != env.Day(30) || item.ValueText != "" || item.Status != "" || item.Verified ||
		item.LastEditedAt != nil || item.LastEditedBy != nil {
		t.Fatalf("item=%+v", item)
	}
	names := map[string]Person{}
	for _, p := range list.People {
		names[p.ID] = p
	}
	if p := names[ann]; p.FullName != "Ann" || p.Role != "owner" || !p.Active || !strings.HasSuffix(p.Email, "@example.test") {
		t.Fatalf("person=%+v", p)
	}

	unowned, err := repo.ListOwnership(ctx, admin, true)
	must(t, err)
	if slices.Contains(itemIDs(unowned.Items), x) {
		t.Fatal("an owned item is listed as unowned")
	}

	t.Run("a refused assignment changes no item", func(t *testing.T) {
		_, err := repo.Assign(ctx, admin, AssignInput{ItemIDs: []string{x, missingID}, OwnerID: &ben, StartDate: ptr(env.Day(0))})
		wantCode(t, err, "not_found")
		env.Exec(`UPDATE public.users SET active = false WHERE id = $1::text::uuid`, ben)
		_, err = repo.Assign(ctx, admin, AssignInput{ItemIDs: []string{x}, OwnerID: &ben, StartDate: ptr(env.Day(0))})
		wantCode(t, err, "inactive_user")
		env.Exec(`UPDATE public.users SET active = true WHERE id = $1::text::uuid`, ben)
		_, err = repo.Assign(ctx, admin, AssignInput{ItemIDs: []string{x}, OwnerID: &ann, DeputyID: &ann, StartDate: ptr(env.Day(0))})
		wantCode(t, err, "overlapping_ownership")
		_, err = repo.Assign(ctx, admin, AssignInput{ItemIDs: []string{x}, OwnerID: &ann, StartDate: ptr(env.Day(1)), EndDate: ptr(env.Day(0))})
		wantCode(t, err, "invalid_dates")
		_, err = repo.Assign(ctx, ann, AssignInput{ItemIDs: []string{x}, OwnerID: &ann, StartDate: ptr(env.Day(0))})
		wantCode(t, err, "forbidden")
		list, err := repo.ListOwnership(ctx, admin, false)
		must(t, err)
		if got := findItem(t, list.Items, x); *got.OwnerID != ann || *got.DeputyID != ben {
			t.Fatalf("item changed: %+v", got)
		}
	})

	t.Run("null people end ownership without a start date", func(t *testing.T) {
		count, err := repo.Assign(ctx, admin, AssignInput{ItemIDs: []string{y}})
		must(t, err)
		list, err := repo.ListOwnership(ctx, admin, true)
		must(t, err)
		if got := findItem(t, list.Items, y); count != 1 || got.OwnerID != nil || got.DeputyID != nil || got.StartDate != nil {
			t.Fatalf("count=%d item=%+v", count, got)
		}
	})

	t.Run("end", func(t *testing.T) {
		_, err := repo.End(ctx, ben, x)
		wantCode(t, err, "forbidden")
		_, err = repo.End(ctx, admin, missingID)
		wantCode(t, err, "not_found")
		item, err := repo.End(ctx, admin, x)
		must(t, err)
		if item.ID != x || item.OwnerID != nil || item.DeputyID != nil {
			t.Fatalf("item=%+v", item)
		}
	})
}

func TestIntegrationWorkspaceVisibility(t *testing.T) {
	env, ctx := ownershiptest.Open(t), context.Background()
	repo := NewPGRepository(env.Runner)
	admin, ann, viewer := env.AddUser("Admin", "admin"), env.AddUser("Ann", "owner"), env.AddUser("Vic", "viewer")
	add := func(title, kind string, startsIn int, endsIn *int) string {
		id, _ := env.AddItem(title)
		env.AddAssignment(id, ann, kind, startsIn, endsIn)
		return id
	}
	owned := add("Owned", "owner", -5, nil)
	lastDay := add("Last day", "owner", -5, ptr(0))
	deputised := add("Deputised", "deputy", 0, ptr(5))
	upcoming := add("Upcoming", "owner", 1, nil)
	expired := add("Expired", "owner", -5, ptr(-1))
	revoked := add("Revoked", "owner", -5, nil)
	env.Exec(`UPDATE public.item_owners SET revoked_at = now() WHERE item_id = $1::text::uuid`, revoked)
	other, _ := env.AddItem("Other")

	items, err := repo.ListWorkspace(ctx, ann)
	must(t, err)
	wantItems(t, items, owned, lastDay, deputised)

	items, err = repo.ListOwnedItems(ctx, admin, ann)
	must(t, err)
	wantItems(t, items, owned, lastDay, deputised, upcoming)

	for _, actor := range []string{admin, viewer} {
		items, err = repo.ListWorkspace(ctx, actor)
		must(t, err)
		for _, id := range []string{owned, upcoming, expired, revoked, other} {
			findItem(t, items, id)
		}
	}

	env.Exec(`UPDATE public.users SET active = false WHERE id = $1::text::uuid`, ann)
	_, err = repo.ListWorkspace(ctx, ann)
	wantCode(t, err, "forbidden")
}

func TestIntegrationSaveAndVerify(t *testing.T) {
	env, ctx := ownershiptest.Open(t), context.Background()
	repo := NewPGRepository(env.Runner)
	admin, ann, ben := env.AddUser("Admin", "admin"), env.AddUser("Ann", "owner"), env.AddUser("Ben", "owner")
	reviewer := env.AddUser("Rita", "reviewer")
	x, code := env.AddItem("Item X")
	env.AddAssignment(x, ann, "owner", -10, nil)

	seen := func(actor, item string) time.Time {
		t.Helper()
		items, err := repo.ListWorkspace(ctx, actor)
		must(t, err)
		for _, it := range items {
			if it.ID == item && it.LastEditedAt != nil {
				return *it.LastEditedAt
			}
		}
		t.Fatal("no value to look at")
		return time.Time{}
	}

	_, err := repo.VerifyValue(ctx, admin, x, time.Now())
	wantCode(t, err, "no_value")

	item, err := repo.SaveValue(ctx, ann, x, "१२ %'; --", "line 1\nline 2")
	must(t, err)
	if item.ValueText != "१२ %'; --" || item.EvidenceNote != "line 1\nline 2" || item.Status != "submitted" || item.Verified ||
		item.LastEditedBy == nil || *item.LastEditedBy != ann || item.LastEditedAt == nil {
		t.Fatalf("item=%+v", item)
	}

	t.Run("who may not save", func(t *testing.T) {
		_, err := repo.SaveValue(ctx, ben, x, "1", "")
		wantCode(t, err, "forbidden")
		_, err = repo.SaveValue(ctx, reviewer, x, "1", "")
		wantCode(t, err, "forbidden")
		_, err = repo.SaveValue(ctx, admin, missingID, "1", "")
		wantCode(t, err, "not_found")

		upcoming, _ := env.AddItem("Upcoming")
		env.AddAssignment(upcoming, ann, "owner", 1, nil)
		_, err = repo.SaveValue(ctx, ann, upcoming, "1", "")
		wantCode(t, err, "forbidden")

		expired, _ := env.AddItem("Old item")
		env.AddAssignment(expired, ann, "deputy", -5, ptr(-2))
		_, err = repo.SaveValue(ctx, ann, expired, "1", "")
		want := `Save refused: ownership for "Old item" ended on ` + env.Day(-2) + `.`
		if got := wantCode(t, err, "ownership_expired"); got.Status != 403 || got.Message != want {
			t.Fatalf("got %+v, want message %q", got, want)
		}
	})

	t.Run("who may verify", func(t *testing.T) {
		_, err := repo.VerifyValue(ctx, ann, x, seen(ann, x))
		wantCode(t, err, "forbidden")
		_, err = repo.VerifyValue(ctx, admin, missingID, time.Now())
		wantCode(t, err, "not_found")

		mine, mineCode := env.AddItem("Edited by the reviewer")
		env.Exec(`
			INSERT INTO public.submissions (submitted_by, framework_code, element_code, metric_label, metric_value, reporting_period)
			SELECT $1::text::uuid, 'NAAC', $2, 'x', '1', reporting_cycle FROM public.institution_settings
		`, reviewer, mineCode)
		_, err = repo.VerifyValue(ctx, reviewer, mine, time.Now())
		wantCode(t, err, "self_verification_forbidden")

		item, err := repo.VerifyValue(ctx, reviewer, x, seen(admin, x))
		must(t, err)
		if !item.Verified || item.Status != "verified" || *item.LastEditedBy != ann {
			t.Fatalf("item=%+v", item)
		}
	})

	t.Run("a verified value is kept and an admin may verify their own", func(t *testing.T) {
		item, err := repo.SaveValue(ctx, admin, x, "13", "")
		must(t, err)
		if item.Verified || item.ValueText != "13" || *item.LastEditedBy != admin {
			t.Fatalf("item=%+v", item)
		}
		_, err = repo.VerifyValue(ctx, admin, x, item.LastEditedAt.Add(-time.Microsecond))
		wantCode(t, err, "value_changed")
		item, err = repo.VerifyValue(ctx, admin, x, *item.LastEditedAt)
		must(t, err)
		if !item.Verified {
			t.Fatalf("item=%+v", item)
		}
		rows := env.Text(`SELECT count(*)::text FROM public.submissions WHERE element_code = $1 AND status = 'verified'`, code)
		if rows != "2" {
			t.Fatalf("%s verified rows, want both versions", rows)
		}
	})

	t.Run("ownership ended by an admin", func(t *testing.T) {
		_, err := repo.End(ctx, admin, x)
		must(t, err)
		_, err = repo.SaveValue(ctx, ann, x, "14", "")
		if got := wantCode(t, err, "ownership_expired"); !strings.Contains(got.Message, env.Day(0)) {
			t.Fatalf("message=%q", got.Message)
		}
	})
}

func TestIntegrationHandover(t *testing.T) {
	env, ctx := ownershiptest.Open(t), context.Background()
	repo := NewPGRepository(env.Runner)
	admin, ann, ben := env.AddUser("Admin", "admin"), env.AddUser("Ann", "owner"), env.AddUser("Ben", "owner")
	reviewer := env.AddUser("Rita", "reviewer")
	owned, code := env.AddItem("Owned")
	upcoming, _ := env.AddItem("Upcoming")
	both, _ := env.AddItem("Both")
	expired, _ := env.AddItem("Expired")
	env.AddAssignment(owned, ann, "owner", -5, nil)
	env.AddAssignment(upcoming, ann, "deputy", 3, ptr(9))
	env.AddAssignment(both, ann, "owner", -5, nil)
	env.AddAssignment(both, ben, "deputy", -5, nil)
	env.AddAssignment(expired, ann, "owner", -5, ptr(-1))
	env.Exec(`
		INSERT INTO public.submissions (submitted_by, framework_code, element_code, metric_label, metric_value, reporting_period, status)
		SELECT $1::text::uuid, 'NAAC', $2, 'x', '1', reporting_cycle, 'needs_review' FROM public.institution_settings
	`, ann, code)
	env.Exec(`UPDATE public.users SET active = false WHERE id = $1::text::uuid`, ann)

	snapshot := func() string {
		return env.Text(`SELECT md5(string_agg(o::text, '|' ORDER BY o.id)) FROM public.item_owners o WHERE item_id = ANY($1::text[]::uuid[])`,
			[]string{owned, upcoming, both, expired})
	}
	before := snapshot()

	t.Run("refusals are the same for preview and execute", func(t *testing.T) {
		inactive := env.AddUser("Gone", "owner")
		env.Exec(`UPDATE public.users SET active = false WHERE id = $1::text::uuid`, inactive)
		cases := []struct{ name, actor, from, to, code string }{
			{"inactive successor", admin, ann, inactive, "inactive_user"},
			{"successor with another role", admin, ann, reviewer, "inactive_user"},
			{"unknown leaver", admin, missingID, ben, "not_found"},
			{"unknown successor", admin, ann, missingID, "not_found"},
			{"not an admin", ben, ann, ben, "forbidden"},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				_, err := repo.PreviewHandover(ctx, tc.actor, tc.from, tc.to)
				wantCode(t, err, tc.code)
				_, err = repo.ExecuteHandover(ctx, tc.actor, tc.from, tc.to)
				wantCode(t, err, tc.code)
			})
		}
	})

	preview, err := repo.PreviewHandover(ctx, admin, ann, ben)
	must(t, err)
	wantItems(t, preview.Items, owned, upcoming, both)
	if preview.TotalItems != 3 || preview.TotalOpenTasks != 1 || preview.LeavingUserName != "Ann" || preview.SuccessorUserName != "Ben" {
		t.Fatalf("preview=%+v", preview)
	}
	if snapshot() != before {
		t.Fatal("preview or a refused hand-over changed assignments")
	}

	list, err := repo.ListOwnership(ctx, admin, false)
	must(t, err)
	if !slices.ContainsFunc(list.People, func(p Person) bool { return p.ID == ann && !p.Active }) {
		t.Fatal("the disabled leaver cannot be selected")
	}

	moved, err := repo.ExecuteHandover(ctx, admin, ann, ben)
	must(t, err)
	if moved != preview.TotalItems {
		t.Fatalf("moved %d items, preview said %d", moved, preview.TotalItems)
	}
	items, err := repo.ListWorkspace(ctx, ben)
	must(t, err)
	wantItems(t, items, owned, both)
	if got := findItem(t, items, both); *got.OwnerID != ben || got.DeputyID != nil {
		t.Fatalf("successor must be owner only: %+v", got)
	}
	items, err = repo.ListOwnedItems(ctx, admin, ann)
	must(t, err)
	wantItems(t, items)
}

func TestIntegrationProfileAndUserDetail(t *testing.T) {
	env := ownershiptest.Open(t)
	admin, ann, ben := env.AddUser("Admin", "admin"), env.AddUser("Ann", "owner"), env.AddUser("Ben", "owner")
	annItem, _ := env.AddItem("Ann's")
	benItem, _ := env.AddItem("Ben's")
	env.AddAssignment(annItem, ann, "owner", 0, nil)
	env.AddAssignment(benItem, ben, "owner", 0, nil)
	for _, id := range []string{ann, ben} {
		env.Exec(`
			INSERT INTO public.login_events (user_id, email, ip, result)
			SELECT id, email, '192.0.2.1', 'success' FROM public.users WHERE id = $1::text::uuid
		`, id)
	}
	h := NewHandler(HandlerOptions{Repo: NewPGRepository(env.Runner), Users: users.NewPGRepository(env.Runner)})
	router := chi.NewRouter()
	router.Get("/admin/users/{id}", h.GetUserDetail)
	router.Get("/profile/me", h.GetProfile)
	get := func(actor, path string) (*httptest.ResponseRecorder, UserDetailResponse) {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req = req.WithContext(auth.WithClaims(req.Context(), auth.Claims{UserID: actor}))
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		var out UserDetailResponse
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec, out
	}

	rec, profile := get(ann, "/profile/me")
	wantStatus(t, rec, 200)
	wantItems(t, profile.OwnedItems, annItem)
	if profile.User.ID != ann || len(profile.RecentSignIns) != 1 || strings.Contains(rec.Body.String(), ben) {
		t.Fatalf("profile=%s", rec.Body.String())
	}
	rec, detail := get(admin, "/admin/users/"+ben)
	wantStatus(t, rec, 200)
	wantItems(t, detail.OwnedItems, benItem)
	if detail.User.ID != ben || len(detail.RecentSignIns) != 1 || detail.RecentSignIns[0].IP != "192.0.2.1" {
		t.Fatalf("detail=%s", rec.Body.String())
	}
	rec, _ = get(admin, "/admin/users/"+missingID)
	wantError(t, rec, 404, "not_found")
}
