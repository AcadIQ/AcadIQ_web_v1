package submissions

import (
	"context"
	"errors"
	"testing"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/ownership"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/ownership/ownershiptest"
)

func TestIntegrationCreateRespectsOwnership(t *testing.T) {
	env, ctx := ownershiptest.Open(t), context.Background()
	repo := NewPGRepository(env.Runner)
	admin, ann := env.AddUser("Admin", "admin"), env.AddUser("Ann", "owner")
	submit := func(actor, element string) error {
		_, err := repo.Create(ctx, actor, ValidatedSubmission{
			FrameworkCode: "NAAC", ElementCode: element, MetricLabel: "New metric", MetricValue: "1", Unit: "%", ReportingPeriod: "2025-26",
		})
		return err
	}
	wantCode := func(err error, code string) *ownership.Error {
		t.Helper()
		apiErr, ok := ownership.AsError(err)
		if !ok || apiErr.Code != code || apiErr.Status != 403 {
			t.Fatalf("err=%v, want 403 %s", err, code)
		}
		return apiErr
	}

	unknown := "NEW-" + ownershiptest.Unique()
	wantCode(submit(ann, unknown), "forbidden")
	for range 2 {
		if err := submit(admin, unknown); err != nil {
			t.Fatal(err)
		}
	}
	added := env.Text(`SELECT string_agg(title || '/' || unit, ',') FROM public.ownership_items WHERE framework_code = 'NAAC' AND element_code = $1`, unknown)
	if added != "New metric/%" {
		t.Fatalf("catalogue entry %q", added)
	}
	wantCode(submit(ann, unknown), "forbidden")

	current, currentCode := env.AddItem("Current")
	env.AddAssignment(current, ann, "deputy", 0, nil)
	if err := submit(ann, currentCode); err != nil {
		t.Fatal(err)
	}

	yesterday := -1
	expired, expiredCode := env.AddItem("Expired")
	env.AddAssignment(expired, ann, "owner", -9, &yesterday)
	want := `Save refused: ownership for "Expired" ended on ` + env.Day(-1) + `.`
	if got := wantCode(submit(ann, expiredCode), "ownership_expired"); got.Message != want {
		t.Fatalf("message=%q, want %q", got.Message, want)
	}

	// Both paths to a value must give the same answer for assignments that never began.
	repoOwnership := ownership.NewPGRepository(env.Runner)
	for name, revoke := range map[string]bool{"upcoming": false, "revoked before it began": true} {
		item, code := env.AddItem(name)
		env.AddAssignment(item, ann, "owner", 4, nil)
		if revoke {
			env.Exec(`UPDATE public.item_owners SET revoked_at = now() WHERE item_id = $1::text::uuid`, item)
		}
		_, saveErr := repoOwnership.SaveValue(ctx, ann, item, "1", "")
		saved, ok := ownership.AsError(saveErr)
		if !ok {
			t.Fatalf("%s: save err=%v", name, saveErr)
		}
		wantCode(submit(ann, code), saved.Code)
	}
}

func TestIntegrationUpdateStatusUsesLiveRole(t *testing.T) {
	env, ctx := ownershiptest.Open(t), context.Background()
	repo := NewPGRepository(env.Runner)
	actor := env.AddUser("Demoted", "admin")
	created, err := repo.Create(ctx, actor, ValidatedSubmission{
		FrameworkCode: "NAAC", ElementCode: "ROLE-" + ownershiptest.Unique(), MetricLabel: "x", MetricValue: "1", ReportingPeriod: "2025-26",
	})
	if err != nil {
		t.Fatal(err)
	}
	verify := func() (SubmissionRecord, error) {
		return repo.UpdateStatus(ctx, actor, UpdateStatusInput{ID: created.ID, ActorID: actor, ActorRole: "admin", Status: "verified"})
	}
	env.AddUser("Other", "admin") // so that the last-admin guard does not object to the demotion
	for role, want := range map[string]error{"reviewer": ErrSelfVerificationForbidden, "owner": ErrActorNotPermitted} {
		env.Exec(`UPDATE public.users SET role = $2::text::public.app_role WHERE id = $1::text::uuid`, actor, role)
		if _, err := verify(); !errors.Is(err, want) {
			t.Fatalf("role=%s err=%v, want %v", role, err, want)
		}
	}
	env.Exec(`UPDATE public.users SET role = 'admin' WHERE id = $1::text::uuid`, actor)
	updated, err := verify()
	if err != nil || updated.VerifiedBy == nil || *updated.VerifiedBy != actor || updated.Status != "verified" {
		t.Fatalf("updated=%+v err=%v", updated, err)
	}
}
