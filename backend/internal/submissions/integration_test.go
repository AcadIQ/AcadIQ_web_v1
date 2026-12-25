package submissions

import (
	"context"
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
	added := env.Text(`SELECT string_agg(title || '/' || unit, ',') FROM public.data_items WHERE framework = 'NAAC' AND code = $1`, unknown)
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
	repoOwnership := ownership.NewPGRepository(env.Runner, ownershiptest.Cycle)
	for name, revoke := range map[string]bool{"upcoming": false, "revoked before it began": true} {
		item, code := env.AddItem(name)
		env.AddAssignment(item, ann, "owner", 4, nil)
		if revoke {
			env.RevokeAssignments(item)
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
		return repo.UpdateStatus(ctx, actor, UpdateStatusInput{ID: created.ID, ActorID: actor, ActorRole: "admin", Status: "verified", SeenAt: created.UpdatedAt})
	}
	env.AddUser("Other", "admin") // so that the last-admin guard does not object to the demotion
	env.Exec(`UPDATE public.users SET is_admin = false WHERE id = $1::text::uuid`, actor)
	if _, err := verify(); err == nil {
		t.Fatal("a demoted admin verified a value")
	} else if apiErr, ok := ownership.AsError(err); !ok || apiErr.Code != "forbidden" {
		t.Fatalf("err=%v, want forbidden", err)
	}
	env.Exec(`UPDATE public.users SET is_admin = true WHERE id = $1::text::uuid`, actor)
	updated, err := verify()
	if err != nil || updated.VerifiedBy == nil || *updated.VerifiedBy != actor || updated.Status != "verified" {
		t.Fatalf("updated=%+v err=%v", updated, err)
	}
	if _, err := verify(); err == nil {
		t.Fatal("a value that changed since it was opened was verified")
	} else if apiErr, ok := ownership.AsError(err); !ok || apiErr.Code != "value_changed" {
		t.Fatalf("err=%v, want value_changed", err)
	}
	if _, err := repo.UpdateStatus(ctx, actor, UpdateStatusInput{ID: "99999999-9999-4999-8999-999999999999", Status: "rejected"}); err == nil {
		t.Fatal("an unknown entry was changed")
	} else if apiErr, ok := ownership.AsError(err); !ok || apiErr.Code != "not_found" {
		t.Fatalf("err=%v, want not_found", err)
	}
	found, err := repo.List(ctx, actor, ListFilter{Framework: "NAAC", Status: "verified", Query: created.ElementCode})
	if err != nil || found.Total != 1 || found.Items[0].ID != created.ID || found.Items[0].SubmittedByName != "Demoted" {
		t.Fatalf("found=%+v err=%v", found, err)
	}
}
