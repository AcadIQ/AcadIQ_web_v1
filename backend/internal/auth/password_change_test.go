package auth

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestChangePasswordCurrentPassword(t *testing.T) {
	const newPW = "Fake-Strong-Pass-9999"
	forced := GateState{Exists: true, Active: true, MustChangePassword: true}
	body := func(current string) string {
		if current == "" {
			return `{"new_password":"` + newPW + `"}`
		}
		return `{"current_password":"` + current + `","new_password":"` + newPW + `"}`
	}
	do := func(repo *mockAuthRepo, prov *mockProvisioner, payload string) *httptest.ResponseRecorder {
		repo.pwEmail = "Alice@Christuniversity.in"
		h := NewHandler(HandlerOptions{Repo: repo, Provisioner: prov, MaxFailures: 3, MaxFailuresIP: 9})
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/change-password", strings.NewReader(payload))
		req.Header.Set("Authorization", "Bearer jwt")
		rec := httptest.NewRecorder()
		h.ChangePassword(rec, req.WithContext(WithClaims(req.Context(), Claims{UserID: testUserID})))
		return rec
	}
	refused := func(t *testing.T, rec *httptest.ResponseRecorder, status int, code string, repo *mockAuthRepo, prov *mockProvisioner) {
		t.Helper()
		if rec.Code != status || !strings.Contains(rec.Body.String(), `"error":"`+code+`"`) {
			t.Fatalf("got %d %s, want %d %s", rec.Code, rec.Body.String(), status, code)
		}
		if prov.updateCalls != 0 || repo.completeCalls != 0 {
			t.Fatal("the password was changed")
		}
	}

	t.Run("missing", func(t *testing.T) {
		repo, prov := &mockAuthRepo{gateState: activeGate}, &mockProvisioner{currentPW: testCurrentPassword}
		refused(t, do(repo, prov, body("")), 400, "current_password_wrong", repo, prov)
		if prov.signInCalls != 0 {
			t.Fatal("an empty password was sent to the provider")
		}
	})

	t.Run("wrong is counted like a failed sign-in", func(t *testing.T) {
		repo, prov := &mockAuthRepo{gateState: activeGate}, &mockProvisioner{currentPW: testCurrentPassword}
		rec := do(repo, prov, body("Wrong-Password-0000"))
		refused(t, rec, 400, "current_password_wrong", repo, prov)
		if len(repo.events) != 1 || repo.events[0].Result != LoginResultFailure ||
			repo.events[0].Email != "alice@christuniversity.in" || repo.events[0].UserID == nil || *repo.events[0].UserID != testUserID {
			t.Fatalf("events = %+v", repo.events)
		}
		if strings.Contains(rec.Body.String(), "Wrong-Password-0000") {
			t.Fatal("the password is echoed")
		}
	})

	for name, repo := range map[string]*mockAuthRepo{
		"limit per account": {gateState: activeGate, emailFailures: 3},
		"limit per address": {gateState: activeGate, ipFailures: 9},
	} {
		t.Run(name, func(t *testing.T) {
			prov := &mockProvisioner{currentPW: testCurrentPassword}
			rec := do(repo, prov, body(testCurrentPassword))
			refused(t, rec, 429, "too_many_attempts", repo, prov)
			if prov.signInCalls != 0 || !strings.Contains(rec.Body.String(), "retry_after_seconds") {
				t.Fatalf("%d provider calls: %s", prov.signInCalls, rec.Body.String())
			}
			if len(repo.events) != 1 || repo.events[0].Result != LoginResultLocked {
				t.Fatalf("events = %+v", repo.events)
			}
		})
	}

	t.Run("forced change needs none", func(t *testing.T) {
		repo, prov := &mockAuthRepo{gateState: forced}, &mockProvisioner{currentPW: testCurrentPassword}
		if rec := do(repo, prov, body("")); rec.Code != http.StatusNoContent || prov.updateCalls != 1 || repo.completeCalls != 1 {
			t.Fatalf("got %d %s, %d updates", rec.Code, rec.Body.String(), prov.updateCalls)
		}
	})

	t.Run("forced change may not keep the temporary password", func(t *testing.T) {
		repo, prov := &mockAuthRepo{gateState: forced}, &mockProvisioner{currentPW: newPW}
		rec := do(repo, prov, body(""))
		refused(t, rec, 400, "weak_password", repo, prov)
		if !strings.Contains(rec.Body.String(), "must_differ_from_current") {
			t.Fatal(rec.Body.String())
		}
	})

	t.Run("no longer forced under the lock", func(t *testing.T) {
		repo := &mockAuthRepo{gateState: forced, lockedState: &GateState{Exists: true, Active: true}}
		prov := &mockProvisioner{currentPW: testCurrentPassword}
		refused(t, do(repo, prov, body("")), 400, "current_password_wrong", repo, prov)
	})
}
