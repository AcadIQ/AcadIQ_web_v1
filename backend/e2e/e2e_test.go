package e2e_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/golang-jwt/jwt/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/admin"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/mailer"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/overview"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/submissions"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/users"
)

const (
	testJWTSecret       = "e2e-test-jwt-secret-not-a-real-secret-0000"
	testAnonKey         = "fake-anon-key-0000"
	testServiceKey      = "fake-service-role-key-0000"
	testLoginURL        = "https://app.acadiq.local/login"
	testInstitutionName = "AcadIQ University"
)

func newUUIDUnsafe() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// -----------------------------------------------------------------------------
// Stateful In-Memory Store (implements all backend repo interfaces + clock)
// -----------------------------------------------------------------------------

type memLoginEvent struct {
	UserID *string
	Email  string
	IP     string
	Result auth.LoginResult
	At     time.Time
}

type memAuditEntry struct {
	ActorID    *string
	Action     string
	TargetType string
	TargetID   string
	At         time.Time
}

type e2eStore struct {
	mu              sync.RWMutex
	now             func() time.Time
	institutionName string
	users           map[string]*users.UserRecord
	loginEvents     []memLoginEvent
	auditLog        []memAuditEntry
	submissions     []submissions.SubmissionRecord
	observations    []admin.ObservationRecord
	controlState    *admin.AcadIQControlState
	afterPermHook   func(claims auth.Claims, perms ...auth.Permission)
}

func newE2EStore(clock func() time.Time) *e2eStore {
	return &e2eStore{
		now:             clock,
		institutionName: testInstitutionName,
		users:           make(map[string]*users.UserRecord),
	}
}

func (s *e2eStore) Ping(_ context.Context) error {
	return nil
}

func (s *e2eStore) BootstrapFirstAdmin(_ context.Context, userID, fullName, email string, username *string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := s.now()
	for _, u := range s.users {
		if u.Role == "admin" && u.Active && u.ID != userID {
			return fmt.Errorf("a different active admin already exists: %w", users.ErrConflict)
		}
	}

	if existing, exists := s.users[userID]; exists && existing.Role == "admin" && existing.Active {
		return nil
	}

	s.users[userID] = &users.UserRecord{
		ID:                 userID,
		FullName:           strings.TrimSpace(fullName),
		Username:           username,
		Email:              strings.ToLower(strings.TrimSpace(email)),
		Role:               "admin",
		IsAdmin:            true,
		Active:             true,
		MustChangePassword: false,
		InviteStatus:       "accepted",
		InviteSeq:          0,
		CreatedAt:          now,
		UpdatedAt:          now,
	}
	s.auditLog = append(s.auditLog, memAuditEntry{
		Action:     "user.created",
		TargetType: "user",
		TargetID:   userID,
		At:         now,
	})
	return nil
}

func (s *e2eStore) hookLookup(userID string) (role string, active, exists bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	u, ok := s.users[userID]
	if !ok {
		return "", false, false
	}
	return u.Role, u.Active, true
}

func (s *e2eStore) LookupLoginAccount(_ context.Context, identifier string) (auth.LoginAccount, bool, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	ident := strings.ToLower(strings.TrimSpace(identifier))
	if ident == "" {
		return auth.LoginAccount{}, false, nil
	}

	isEmail := strings.Contains(ident, "@")
	var matched []*users.UserRecord
	for _, u := range s.users {
		if isEmail {
			if strings.EqualFold(u.Email, ident) {
				matched = append(matched, u)
			}
		} else if u.Username != nil && strings.EqualFold(*u.Username, ident) {
			matched = append(matched, u)
		}
	}
	if len(matched) != 1 {
		return auth.LoginAccount{}, false, nil
	}
	u := matched[0]
	return auth.LoginAccount{
		UserID:   u.ID,
		Email:    u.Email,
		FullName: u.FullName,
		Role:     u.Role,
		IsAdmin:  u.IsAdmin,
		Active:   u.Active,
	}, true, nil
}

func (s *e2eStore) CountRecentLoginFailures(_ context.Context, email, clientIP string, window time.Duration) (int64, int64, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	cutoff := s.now().Add(-window)
	cleanEmail := strings.ToLower(strings.TrimSpace(email))
	cleanIP := strings.TrimSpace(clientIP)

	var emailCnt, ipCnt int64
	for _, ev := range s.loginEvents {
		if ev.At.Before(cutoff) {
			continue
		}
		if ev.Result != auth.LoginResultFailure && ev.Result != auth.LoginResultDisabled {
			continue
		}
		if cleanEmail != "" && strings.ToLower(strings.TrimSpace(ev.Email)) == cleanEmail {
			emailCnt++
		}
		if cleanIP != "" && ev.IP == cleanIP {
			ipCnt++
		}
	}
	return emailCnt, ipCnt, nil
}

func (s *e2eStore) RecordLoginEvent(_ context.Context, userID *string, email, clientIP string, result auth.LoginResult) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.loginEvents = append(s.loginEvents, memLoginEvent{
		UserID: userID,
		Email:  email,
		IP:     strings.TrimSpace(clientIP),
		Result: result,
		At:     s.now(),
	})
	return nil
}

func (s *e2eStore) TouchLastLogin(_ context.Context, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if u, ok := s.users[userID]; ok {
		now := s.now()
		u.LastLoginAt = &now
		u.UpdatedAt = now
	}
	return nil
}

func (s *e2eStore) GetGateState(_ context.Context, userID string) (auth.GateState, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	u, ok := s.users[userID]
	if !ok {
		return auth.GateState{}, nil
	}
	tempExpired := u.MustChangePassword && u.TempPasswordExpiresAt != nil && !u.TempPasswordExpiresAt.After(s.now())
	return auth.GateState{
		Exists:             true,
		Active:             u.Active,
		MustChangePassword: u.MustChangePassword,
		TempExpired:        tempExpired,
	}, nil
}

func (s *e2eStore) GetUserForPasswordChange(_ context.Context, userID string) (string, string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	u, ok := s.users[userID]
	if !ok {
		return "", "", auth.ErrAccountNotFound
	}
	var username string
	if u.Username != nil {
		username = *u.Username
	}
	return u.Email, username, nil
}

func (s *e2eStore) ChangePassword(ctx context.Context, userID string, onLocked func(context.Context, auth.GateState) error) error {
	state, err := s.GetGateState(ctx, userID)
	if err != nil {
		return err
	}
	if err := onLocked(ctx, state); err != nil {
		return err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	u, ok := s.users[userID]
	if !ok {
		return auth.ErrAccountNotFound
	}
	now := s.now()
	u.MustChangePassword = false
	u.TempPasswordExpiresAt = nil
	u.InviteStatus = "accepted"
	u.UpdatedAt = now
	s.auditLog = append(s.auditLog, memAuditEntry{
		ActorID:    &userID,
		Action:     "user.password_changed",
		TargetType: "user",
		TargetID:   userID,
		At:         now,
	})
	return nil
}

func (s *e2eStore) HasAnyPermission(_ context.Context, claims auth.Claims, perms ...auth.Permission) (bool, error) {
	s.mu.RLock()
	u, ok := s.users[claims.UserID]
	var allowed bool
	if ok && u.Active {
		allowed = auth.RoleHasAnyPermission(u.Role, perms...)
	}
	hook := s.afterPermHook
	s.mu.RUnlock()

	if allowed && hook != nil {
		hook(claims, perms...)
	}
	return allowed, nil
}

func (s *e2eStore) CheckUserAvailable(_ context.Context, _ string, email string, username *string) error {
	s.mu.RLock()
	defer s.mu.RUnlock()

	for _, u := range s.users {
		if strings.EqualFold(u.Email, email) {
			return users.ErrDuplicateAccount
		}
		if username != nil && u.Username != nil && strings.EqualFold(*u.Username, *username) {
			return users.ErrDuplicateAccount
		}
	}
	return nil
}

func (s *e2eStore) CreateUser(_ context.Context, actorID string, input users.CreateUserInput) (users.UserRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for _, u := range s.users {
		if strings.EqualFold(u.Email, input.Email) {
			return users.UserRecord{}, users.ErrDuplicateAccount
		}
		if input.Username != nil && u.Username != nil && strings.EqualFold(*u.Username, *input.Username) {
			return users.UserRecord{}, users.ErrDuplicateAccount
		}
	}

	now := s.now()
	exp := input.TempPasswordExpiresAt
	rec := users.UserRecord{
		ID:                    input.UserID,
		FullName:              input.FullName,
		Username:              input.Username,
		Email:                 input.Email,
		Role:                  input.Role,
		IsAdmin:               input.Role == "admin",
		Active:                true,
		MustChangePassword:    true,
		TempPasswordExpiresAt: &exp,
		InviteStatus:          "pending",
		InviteSeq:             1,
		CreatedAt:             now,
		UpdatedAt:             now,
	}
	s.users[rec.ID] = &rec
	s.auditLog = append(s.auditLog, memAuditEntry{
		ActorID:    &actorID,
		Action:     "user.created",
		TargetType: "user",
		TargetID:   rec.ID,
		At:         now,
	})
	return cloneUser(rec), nil
}

func (s *e2eStore) UpdateInviteStatus(_ context.Context, _ string, userID string, inviteSeq int, status string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	u, ok := s.users[userID]
	if !ok || u.InviteSeq != inviteSeq {
		return users.ErrUserNotFound
	}
	u.InviteStatus = status
	u.UpdatedAt = s.now()
	return nil
}

func (s *e2eStore) ListUsers(_ context.Context, _ string, filter users.ListUsersFilter) (users.ListUsersResponse, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	var items []users.UserRecord
	for _, u := range s.users {
		items = append(items, cloneUser(*u))
	}
	if filter.Limit > 0 && len(items) > filter.Limit {
		items = items[:filter.Limit]
	}
	return users.ListUsersResponse{Items: items}, nil
}

func (s *e2eStore) UpdateUser(_ context.Context, actorID, userID string, patch users.UpdateUserPatch) (users.UserRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	u, ok := s.users[userID]
	if !ok {
		return users.UserRecord{}, users.ErrUserNotFound
	}

	demotingOrDeactivatingAdmin := u.Role == "admin" && u.Active &&
		((patch.Role != nil && *patch.Role != "admin") || (patch.Active != nil && !*patch.Active))

	if demotingOrDeactivatingAdmin {
		remainingAdmins := 0
		for _, other := range s.users {
			if other.Role == "admin" && other.Active && other.ID != u.ID {
				remainingAdmins++
			}
		}
		if remainingAdmins == 0 {
			return users.UserRecord{}, users.ErrConflict
		}
	}

	if patch.FullName != nil {
		u.FullName = *patch.FullName
	}
	if patch.Role != nil {
		u.Role = *patch.Role
		u.IsAdmin = *patch.Role == "admin"
	}
	if patch.Active != nil {
		u.Active = *patch.Active
	}
	u.UpdatedAt = s.now()
	s.auditLog = append(s.auditLog, memAuditEntry{
		ActorID:    &actorID,
		Action:     "user.updated",
		TargetType: "user",
		TargetID:   u.ID,
		At:         u.UpdatedAt,
	})
	return cloneUser(*u), nil
}

func (s *e2eStore) GetUser(_ context.Context, _ string, userID string) (users.UserRecord, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	u, ok := s.users[userID]
	if !ok {
		return users.UserRecord{}, users.ErrUserNotFound
	}
	return cloneUser(*u), nil
}

func (s *e2eStore) PrepareResendInvite(ctx context.Context, actorID, userID string, expiresAt time.Time, onLocked func(context.Context) error) (users.UserRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	u, ok := s.users[userID]
	if !ok {
		return users.UserRecord{}, users.ErrUserNotFound
	}
	if !u.MustChangePassword || !u.Active {
		return users.UserRecord{}, users.ErrResendNotAllowed
	}
	if onLocked != nil {
		if err := onLocked(ctx); err != nil {
			return users.UserRecord{}, err
		}
	}
	exp := expiresAt
	u.InviteSeq++
	u.InviteStatus = "pending"
	u.TempPasswordExpiresAt = &exp
	u.UpdatedAt = s.now()
	s.auditLog = append(s.auditLog, memAuditEntry{
		ActorID:    &actorID,
		Action:     "user.invite_resent",
		TargetType: "user",
		TargetID:   u.ID,
		At:         u.UpdatedAt,
	})
	return cloneUser(*u), nil
}

func (s *e2eStore) GetMe(_ context.Context, userID string) (admin.MeResponse, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	u, ok := s.users[userID]
	if !ok || !u.Active {
		return admin.MeResponse{}, admin.ErrAccountInactive
	}

	authPerms := auth.PermissionsForRole(u.Role)
	perms := make([]admin.PermissionDTO, len(authPerms))
	for i, p := range authPerms {
		perms[i] = admin.PermissionDTO{Action: p.Action, Resource: p.Resource}
	}

	return admin.MeResponse{
		UserID:                u.ID,
		InstitutionName:       s.institutionName,
		FullName:              u.FullName,
		Username:              u.Username,
		Email:                 u.Email,
		Role:                  u.Role,
		IsAdmin:               u.IsAdmin,
		Active:                u.Active,
		MustChangePassword:    u.MustChangePassword,
		TempPasswordExpiresAt: u.TempPasswordExpiresAt,
		Permissions:           perms,
	}, nil
}

func (s *e2eStore) GetControlState(_ context.Context, _ string) (admin.AcadIQControlState, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	if s.controlState != nil {
		return *s.controlState, nil
	}
	return admin.DefaultControlState(), nil
}

func (s *e2eStore) UpsertControlState(_ context.Context, _ string, state admin.AcadIQControlState) (admin.AcadIQControlState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	st := state
	s.controlState = &st
	return state, nil
}

func (s *e2eStore) GetOverview(_ context.Context, _ string) (overview.Payload, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	if s.controlState != nil {
		return s.controlState.Overview, nil
	}
	return overview.DefaultOverview(), nil
}

func (s *e2eStore) List(_ context.Context, _ string, filter submissions.ListFilter) (submissions.ListResult, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	filtered := make([]submissions.SubmissionRecord, 0, len(s.submissions))
	fw := strings.ToUpper(strings.TrimSpace(filter.Framework))
	st := strings.ToLower(strings.TrimSpace(filter.Status))
	q := strings.ToLower(strings.TrimSpace(filter.Query))
	for _, rec := range s.submissions {
		if fw != "" && strings.ToUpper(rec.FrameworkCode) != fw {
			continue
		}
		if st != "" && strings.ToLower(rec.Status) != st {
			continue
		}
		if q != "" &&
			!strings.Contains(strings.ToLower(rec.ElementCode), q) &&
			!strings.Contains(strings.ToLower(rec.MetricLabel), q) &&
			!strings.Contains(strings.ToLower(rec.EvidenceNote), q) {
			continue
		}
		filtered = append(filtered, rec)
	}
	return submissions.ListResult{
		Items: filtered,
		Total: len(filtered),
	}, nil
}

func (s *e2eStore) Create(_ context.Context, userID string, input submissions.ValidatedSubmission) (submissions.SubmissionRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	u, ok := s.users[userID]
	if !ok {
		return submissions.SubmissionRecord{}, errors.New("submitter not found")
	}
	status := input.Status
	if status == "" {
		status = "submitted"
	}
	rec := submissions.SubmissionRecord{
		ID:                  newUUIDUnsafe(),
		SubmittedBy:         userID,
		SubmittedByName:     u.FullName,
		SubmittedByUsername: u.Username,
		FrameworkCode:       input.FrameworkCode,
		ElementCode:         input.ElementCode,
		MetricLabel:         input.MetricLabel,
		MetricValue:         input.MetricValue,
		Unit:                input.Unit,
		ReportingPeriod:     input.ReportingPeriod,
		EvidenceNote:        input.EvidenceNote,
		Status:              status,
		CreatedAt:           s.now(),
	}
	s.submissions = append(s.submissions, rec)
	return rec, nil
}

func (s *e2eStore) UpdateStatus(_ context.Context, _ string, input submissions.UpdateStatusInput) (submissions.SubmissionRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for i := range s.submissions {
		if s.submissions[i].ID != input.ID {
			continue
		}
		if input.Status == "verified" && input.ActorRole != "admin" && s.submissions[i].SubmittedBy == input.ActorID {
			return submissions.SubmissionRecord{}, submissions.ErrSelfVerificationForbidden
		}
		now := s.now()
		s.submissions[i].Status = input.Status
		s.submissions[i].ReviewNote = input.ReviewNote
		if input.Status == "submitted" {
			s.submissions[i].VerifiedBy = nil
			s.submissions[i].VerifiedByName = nil
			s.submissions[i].VerifiedAt = nil
		} else {
			actor := input.ActorID
			s.submissions[i].VerifiedBy = &actor
			if u, ok := s.users[actor]; ok {
				name := u.FullName
				s.submissions[i].VerifiedByName = &name
			}
			s.submissions[i].VerifiedAt = &now
		}
		s.submissions[i].UpdatedAt = &now
		return s.submissions[i], nil
	}
	return submissions.SubmissionRecord{}, submissions.ErrSubmissionNotFound
}

func (s *e2eStore) CreateObservation(_ context.Context, userID string, input admin.CreateObservationInput) (admin.ObservationRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := s.now()
	tags := append([]string(nil), input.FrameworkTags...)
	rec := admin.ObservationRecord{
		ID:            newUUIDUnsafe(),
		Severity:      input.Severity,
		Title:         input.Title,
		Description:   input.Description,
		FrameworkTags: tags,
		OwningUnit:    input.OwningUnit,
		Status:        input.Status,
		CreatedBy:     &userID,
		CreatedAt:     now,
		UpdatedAt:     now,
	}
	s.observations = append(s.observations, rec)
	return rec, nil
}

func (s *e2eStore) UpdateObservation(_ context.Context, userID, id string, patch admin.UpdateObservationPatch) (admin.ObservationRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for i := range s.observations {
		if s.observations[i].ID != id {
			continue
		}
		if patch.Severity != nil {
			s.observations[i].Severity = *patch.Severity
		}
		if patch.Title != nil {
			s.observations[i].Title = *patch.Title
		}
		if patch.Description != nil {
			s.observations[i].Description = *patch.Description
		}
		if patch.FrameworkTags != nil {
			s.observations[i].FrameworkTags = append([]string(nil), (*patch.FrameworkTags)...)
		}
		if patch.OwningUnit != nil {
			s.observations[i].OwningUnit = *patch.OwningUnit
		}
		if patch.Status != nil {
			s.observations[i].Status = *patch.Status
			if *patch.Status == "resolved" {
				now := s.now()
				actor := userID
				s.observations[i].ResolvedBy = &actor
				s.observations[i].ResolvedAt = &now
			}
		}
		s.observations[i].UpdatedAt = s.now()
		return s.observations[i], nil
	}
	return admin.ObservationRecord{}, admin.ErrObservationNotFound
}

func (s *e2eStore) DeleteObservation(_ context.Context, _, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	for i := range s.observations {
		if s.observations[i].ID == id {
			s.observations = append(s.observations[:i], s.observations[i+1:]...)
			return nil
		}
	}
	return admin.ErrObservationNotFound
}

func cloneUser(u users.UserRecord) users.UserRecord {
	c := u
	if u.Username != nil {
		v := *u.Username
		c.Username = &v
	}
	if u.TempPasswordExpiresAt != nil {
		v := *u.TempPasswordExpiresAt
		c.TempPasswordExpiresAt = &v
	}
	if u.LastLoginAt != nil {
		v := *u.LastLoginAt
		c.LastLoginAt = &v
	}
	return c
}

// -----------------------------------------------------------------------------
// Fake Supabase Auth httptest.Server (Admin API + Password Grant + HS256 JWTs)
// -----------------------------------------------------------------------------

type fakeSupaUser struct {
	ID       string
	Email    string
	Password string
}

type fakeSupabaseAuth struct {
	mu          sync.Mutex
	server      *httptest.Server
	store       *e2eStore
	jwtSecret   string
	anonKey     string
	serviceKey  string
	usersByID   map[string]*fakeSupaUser
	usersByMail map[string]*fakeSupaUser
	logoutCalls int
}

func newFakeSupabaseAuth(store *e2eStore, jwtSecret, anonKey, serviceKey string) *fakeSupabaseAuth {
	f := &fakeSupabaseAuth{
		store:       store,
		jwtSecret:   jwtSecret,
		anonKey:     anonKey,
		serviceKey:  serviceKey,
		usersByID:   make(map[string]*fakeSupaUser),
		usersByMail: make(map[string]*fakeSupaUser),
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/auth/v1/admin/users", f.handleAdminUsersCollection)
	mux.HandleFunc("/auth/v1/admin/users/", f.handleAdminUserByID)
	mux.HandleFunc("/auth/v1/token", f.handleToken)
	mux.HandleFunc("/auth/v1/logout", f.handleLogout)
	f.server = httptest.NewServer(mux)
	return f
}

func (f *fakeSupabaseAuth) URL() string {
	return f.server.URL
}

func (f *fakeSupabaseAuth) Close() {
	f.server.Close()
}

func (f *fakeSupabaseAuth) checkServiceAuth(r *http.Request) bool {
	return r.Header.Get("Authorization") == "Bearer "+f.serviceKey && r.Header.Get("apikey") == f.serviceKey
}

func (f *fakeSupabaseAuth) handleAdminUsersCollection(w http.ResponseWriter, r *http.Request) {
	if !f.checkServiceAuth(r) {
		httpx.WriteJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}

	switch r.Method {
	case http.MethodPost:
		var body struct {
			Email       string         `json:"email"`
			Password    string         `json:"password"`
			AppMetadata map[string]any `json:"app_metadata"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			httpx.WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_request"})
			return
		}
		email := strings.ToLower(strings.TrimSpace(body.Email))

		f.mu.Lock()
		defer f.mu.Unlock()
		if _, exists := f.usersByMail[email]; exists {
			httpx.WriteJSON(w, http.StatusUnprocessableEntity, map[string]string{
				"code": "email_exists",
				"msg":  "A user with this email address has already been registered",
			})
			return
		}
		id := newUUIDUnsafe()
		u := &fakeSupaUser{
			ID:       id,
			Email:    email,
			Password: body.Password,
		}
		f.usersByID[id] = u
		f.usersByMail[email] = u
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"id": id, "email": email})

	case http.MethodGet:
		f.mu.Lock()
		defer f.mu.Unlock()
		list := make([]map[string]string, 0, len(f.usersByID))
		for _, u := range f.usersByID {
			list = append(list, map[string]string{"id": u.ID, "email": u.Email})
		}
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"users": list})

	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

func (f *fakeSupabaseAuth) handleAdminUserByID(w http.ResponseWriter, r *http.Request) {
	if !f.checkServiceAuth(r) {
		httpx.WriteJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	trimmed := strings.TrimPrefix(r.URL.Path, "/auth/v1/admin/users/")
	if strings.HasSuffix(trimmed, "/logout") && r.Method == http.MethodPost {
		f.mu.Lock()
		f.logoutCalls++
		f.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
		return
	}

	userID := strings.Trim(trimmed, "/")
	switch r.Method {
	case http.MethodPut:
		var body struct {
			Password string `json:"password"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			httpx.WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "bad_request"})
			return
		}
		f.mu.Lock()
		defer f.mu.Unlock()
		u, ok := f.usersByID[userID]
		if !ok {
			httpx.WriteJSON(w, http.StatusNotFound, map[string]string{"error": "not_found"})
			return
		}
		u.Password = body.Password
		httpx.WriteJSON(w, http.StatusOK, map[string]string{"id": u.ID})

	case http.MethodDelete:
		f.mu.Lock()
		defer f.mu.Unlock()
		if u, ok := f.usersByID[userID]; ok {
			delete(f.usersByMail, u.Email)
			delete(f.usersByID, userID)
		}
		httpx.WriteJSON(w, http.StatusOK, map[string]string{})

	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

func (f *fakeSupabaseAuth) handleToken(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || r.URL.Query().Get("grant_type") != "password" {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if r.Header.Get("apikey") != f.anonKey {
		httpx.WriteJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}

	var req struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_request"})
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))

	f.mu.Lock()
	u, ok := f.usersByMail[email]
	var passMatch bool
	var userID, userEmail string
	if ok {
		passMatch = u.Password == req.Password
		userID = u.ID
		userEmail = u.Email
	}
	f.mu.Unlock()

	if !ok || !passMatch {
		httpx.WriteJSON(w, http.StatusBadRequest, map[string]string{
			"error":             "invalid_grant",
			"error_description": "Invalid login credentials",
		})
		return
	}

	// Simulate public.custom_access_token_hook(jsonb)
	role, active, exists := f.store.hookLookup(userID)
	if !exists || !active {
		httpx.WriteJSON(w, http.StatusForbidden, map[string]string{
			"error": "access_denied",
			"msg":   "Account is not active",
		})
		return
	}

	now := time.Now().UTC()
	claims := jwt.MapClaims{
		"sub":   userID,
		"email": userEmail,
		"iss":   f.server.URL + "/auth/v1",
		"iat":   now.Unix(),
		"exp":   now.Add(2 * time.Hour).Unix(),
		"app_metadata": map[string]any{
			"role": role,
		},
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := tok.SignedString([]byte(f.jwtSecret))
	if err != nil {
		httpx.WriteJSON(w, http.StatusInternalServerError, map[string]string{"error": "token_sign_error"})
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"access_token":  signed,
		"refresh_token": "refresh-" + newUUIDUnsafe(),
		"expires_in":    3600,
		"token_type":    "bearer",
	})
}

func (f *fakeSupabaseAuth) handleLogout(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") || r.Header.Get("apikey") != f.anonKey {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	f.mu.Lock()
	f.logoutCalls++
	f.mu.Unlock()
	w.WriteHeader(http.StatusNoContent)
}

// -----------------------------------------------------------------------------
// Router Wiring (mirrors backend/cmd/server/main.go NewRouter)
// -----------------------------------------------------------------------------

type e2eAuthAdminAdapter struct {
	provisioner auth.AuthProvisioner
}

func (a e2eAuthAdminAdapter) CreateUser(ctx context.Context, email, password, fullName, username string) (string, error) {
	id, err := a.provisioner.CreateUser(ctx, auth.CreateAuthUserInput{
		Email:    email,
		Password: password,
		FullName: fullName,
		Username: username,
	})
	if err != nil {
		switch {
		case errors.Is(err, auth.ErrDuplicateAccount):
			return "", users.ErrDuplicateAccount
		case errors.Is(err, auth.ErrAuthProvisionerUnavailable):
			return "", users.ErrAuthUnavailable
		default:
			return "", fmt.Errorf("%w: %v", users.ErrAuthUpstream, err)
		}
	}
	return id, nil
}

func (a e2eAuthAdminAdapter) DeleteUser(ctx context.Context, userID string) error {
	return a.provisioner.DeleteUser(ctx, userID)
}

func (a e2eAuthAdminAdapter) UpdateUserPassword(ctx context.Context, userID, newPassword string) error {
	if err := a.provisioner.UpdateUserPassword(ctx, userID, newPassword); err != nil {
		if errors.Is(err, auth.ErrAuthProvisionerUnavailable) {
			return users.ErrAuthUnavailable
		}
		return fmt.Errorf("%w: %v", users.ErrAuthUpstream, err)
	}
	return nil
}

type e2eMailerAdapter struct {
	client mailer.Mailer
}

func (a e2eMailerAdapter) SendInvite(ctx context.Context, msg users.InviteMessage) error {
	return a.client.SendInvite(ctx, mailer.InviteEmail{
		UserID:          msg.UserID,
		InviteSeq:       msg.InviteSeq,
		ToEmail:         msg.ToEmail,
		FullName:        msg.FullName,
		InstitutionName: msg.InstitutionName,
		LoginURL:        msg.LoginURL,
		TempPassword:    msg.TempPassword,
		ExpiresAt:       msg.ExpiresAt,
	})
}

func newE2ERouter(
	logger *slog.Logger,
	trustedCIDRs []*net.IPNet,
	verifier auth.TokenVerifier,
	store *e2eStore,
	authHandler *auth.Handler,
	overviewHandler *overview.Handler,
	adminHandler *admin.Handler,
	usersHandler *users.Handler,
	submissionsHandler *submissions.Handler,
) http.Handler {
	r := chi.NewRouter()

	r.Use(middleware.RequestID)
	r.Use(auth.ClientIPMiddleware(trustedCIDRs))
	r.Use(auth.SecurityHeaders())
	r.Use(e2eRequestLogger(logger))
	r.Use(middleware.Recoverer)
	r.Use(e2eCORSMiddleware([]string{"http://localhost:3000"}))

	r.Route("/api/v1", func(api chi.Router) {
		api.Post("/auth/login", authHandler.Login)

		api.Group(func(authed chi.Router) {
			authed.Use(auth.Authenticate(verifier))
			authed.Use(auth.RequirePasswordChanged(store))

			authed.Get("/auth/me", adminHandler.GetMe)
			authed.Post("/auth/change-password", authHandler.ChangePassword)

			authed.With(
				auth.RequireAnyPermission(
					store,
					auth.Permission{Action: "read", Resource: "record"},
					auth.Permission{Action: "read", Resource: "report"},
					auth.Permission{Action: "read", Resource: "snapshot"},
				),
			).Get("/institutional/overview", overviewHandler.GetOverview)

			authed.With(
				auth.RequireAnyPermission(
					store,
					auth.Permission{Action: "read", Resource: "report"},
					auth.Permission{Action: "manage", Resource: "user"},
				),
			).Get("/admin/control-state", adminHandler.GetControlState)

			authed.With(
				auth.RequirePermission(store, "manage", "user"),
			).Put("/admin/control-state", adminHandler.PutControlState)

			authed.With(
				auth.RequirePermission(store, "manage", "user"),
			).Post("/admin/observations", adminHandler.CreateObservation)

			authed.With(
				auth.RequirePermission(store, "manage", "user"),
			).Patch("/admin/observations/{id}", adminHandler.UpdateObservation)

			authed.With(
				auth.RequirePermission(store, "manage", "user"),
			).Delete("/admin/observations/{id}", adminHandler.DeleteObservation)

			authed.With(
				auth.RequirePermission(store, "manage", "user"),
			).Get("/admin/users", usersHandler.ListUsers)

			authed.With(
				auth.RequirePermission(store, "manage", "user"),
			).Post("/admin/users", usersHandler.CreateUser)

			authed.With(
				auth.RequirePermission(store, "manage", "user"),
			).Patch("/admin/users/{id}", usersHandler.UpdateUser)

			authed.With(
				auth.RequirePermission(store, "manage", "user"),
			).Post("/admin/users/{id}/resend-invite", usersHandler.ResendInvite)

			authed.With(
				auth.RequirePermission(store, "read", "record"),
			).Get("/submissions", submissionsHandler.ListSubmissions)

			authed.With(
				auth.RequirePermission(store, "write", "record"),
			).Post("/submissions", submissionsHandler.CreateSubmission)

			authed.With(
				auth.RequirePermission(store, "verify", "record"),
			).Patch("/submissions/{id}/status", submissionsHandler.UpdateSubmissionStatus)
		})
	})

	return r
}

func e2eCORSMiddleware(allowedOrigins []string) func(http.Handler) http.Handler {
	allowed := make(map[string]struct{}, len(allowedOrigins))
	for _, origin := range allowedOrigins {
		allowed[strings.TrimRight(strings.TrimSpace(origin), "/")] = struct{}{}
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Add("Vary", "Origin")
			origin := strings.TrimRight(strings.TrimSpace(r.Header.Get("Origin")), "/")
			if _, ok := allowed[origin]; ok {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Access-Control-Allow-Methods", "GET, PUT, POST, PATCH, DELETE, OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			}
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func e2eRequestLogger(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
			next.ServeHTTP(ww, r)
			status := ww.Status()
			if status == 0 {
				status = http.StatusOK
			}
			logger.Info("http_request",
				"method", r.Method,
				"path", r.URL.Path,
				"status", status,
				"request_id", middleware.GetReqID(r.Context()),
			)
		})
	}
}

// -----------------------------------------------------------------------------
// HTTP Test Helpers
// -----------------------------------------------------------------------------

type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func doJSON(t *testing.T, client *http.Client, method, url, bearer, xff string, body any) (int, []byte, http.Header) {
	t.Helper()
	var r io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal request body: %v", err)
		}
		r = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, url, r)
	if err != nil {
		t.Fatalf("NewRequest: %v", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	if xff != "" {
		req.Header.Set("X-Forwarded-For", xff)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("%s %s failed: %v", method, url, err)
	}
	defer resp.Body.Close()
	rawResp, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read response body: %v", err)
	}
	return resp.StatusCode, rawResp, resp.Header
}

func decodeErrorCode(t *testing.T, raw []byte) string {
	t.Helper()
	var errBody struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal(raw, &errBody); err != nil {
		t.Fatalf("decode error body %q: %v", string(raw), err)
	}
	return errBody.Error
}

// -----------------------------------------------------------------------------
// Single-University 13-Step End-to-End Acceptance Scenario
// -----------------------------------------------------------------------------

func TestEndToEndProvisioningAndResetFlow(t *testing.T) {
	var logBuf syncBuffer
	logger := slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	origDefault := slog.Default()
	slog.SetDefault(logger)
	t.Cleanup(func() { slog.SetDefault(origDefault) })

	var clockMu sync.Mutex
	curTime := time.Now().UTC()
	nowFn := func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return curTime
	}
	advanceClock := func(d time.Duration) {
		clockMu.Lock()
		curTime = curTime.Add(d)
		clockMu.Unlock()
	}

	store := newE2EStore(nowFn)
	fakeSupa := newFakeSupabaseAuth(store, testJWTSecret, testAnonKey, testServiceKey)
	defer fakeSupa.Close()

	fakeMailer := mailer.NewFakeMailer()
	trustedCIDRs, err := auth.ParseTrustedProxyCIDRs("127.0.0.1/32,::1/128")
	if err != nil {
		t.Fatalf("ParseTrustedProxyCIDRs: %v", err)
	}

	provisioner := auth.NewSupabaseAuthProvisioner(fakeSupa.URL(), testServiceKey, testAnonKey, nil)
	verifier := auth.NewVerifier(auth.VerifierOptions{
		JWTSecret:   testJWTSecret,
		SupabaseURL: fakeSupa.URL(),
	})
	turnstileSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			httpx.WriteJSON(w, http.StatusBadRequest, map[string]any{"success": false})
			return
		}
		ok := r.FormValue("secret") == "fake-turnstile-secret-0000" && r.FormValue("response") == "fake-turnstile-token"
		httpx.WriteJSON(w, http.StatusOK, map[string]any{"success": ok})
	}))
	defer turnstileSrv.Close()

	turnstile := auth.NewTurnstileVerifierWithOptions(auth.TurnstileOptions{
		SecretKey: "fake-turnstile-secret-0000",
		Env:       "production",
		VerifyURL: turnstileSrv.URL,
		Logger:    logger,
	})

	authHandler := auth.NewHandler(auth.HandlerOptions{
		Repo:          store,
		Turnstile:     turnstile,
		Provisioner:   provisioner,
		TrustedCIDRs:  trustedCIDRs,
		MaxFailures:   5,
		LockoutWindow: 15 * time.Minute,
		DummyWork:     func(context.Context) {},
	})
	overviewHandler := overview.NewHandler(store)
	adminHandler := admin.NewHandler(store)
	usersHandler := users.NewHandler(users.HandlerOptions{
		Repo:            store,
		AuthAdmin:       e2eAuthAdminAdapter{provisioner: provisioner},
		Mailer:          e2eMailerAdapter{client: fakeMailer},
		InstitutionName: testInstitutionName,
		LoginURL:        testLoginURL,
		TempPasswordTTL: 24 * time.Hour,
		Logger:          logger,
	})
	submissionsHandler := submissions.NewHandler(store)

	router := newE2ERouter(
		logger,
		trustedCIDRs,
		verifier,
		store,
		authHandler,
		overviewHandler,
		adminHandler,
		usersHandler,
		submissionsHandler,
	)
	apiSrv := httptest.NewServer(router)
	defer apiSrv.Close()

	client := &http.Client{Timeout: 5 * time.Second}
	var allSecrets []string

	// -------------------------------------------------------------------------
	// Step 1: Bootstrap-admin creates single-university Apex Admin (must_change_password=false)
	// -------------------------------------------------------------------------
	adminPass := "Fake-Bootstrap-Pass-0001!"
	allSecrets = append(allSecrets, adminPass)
	adminUserID, err := provisioner.CreateUser(context.Background(), auth.CreateAuthUserInput{
		Email:    "admin@x.edu",
		Password: adminPass,
		FullName: "Apex Admin",
		Username: "admin.a",
	})
	if err != nil {
		t.Fatalf("Step 1 CreateUser: %v", err)
	}
	adminUsername := "admin.a"
	if err := store.BootstrapFirstAdmin(context.Background(), adminUserID, "Apex Admin", "admin@x.edu", &adminUsername); err != nil {
		t.Fatalf("Step 1 BootstrapFirstAdmin: %v", err)
	}
	gate, err := store.GetGateState(context.Background(), adminUserID)
	if err != nil || !gate.Exists || !gate.Active || gate.MustChangePassword {
		t.Fatalf("Step 1 unexpected gate state for admin: %+v err=%v", gate, err)
	}

	// -------------------------------------------------------------------------
	// Step 2: Admin logs in -> 200, must_change_password=false -> GET /auth/me & GET /admin/users -> 200
	// -------------------------------------------------------------------------
	status, raw, hdr := doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.1", map[string]any{
		"identifier":      "admin@x.edu",
		"password":        adminPass,
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusOK {
		t.Fatalf("Step 2 login status = %d, want 200; body=%s", status, string(raw))
	}
	if hdr.Get("X-Content-Type-Options") != "nosniff" || hdr.Get("Cache-Control") != "no-store" {
		t.Fatalf("Step 2 missing defensive headers: %v", hdr)
	}
	var adminLogin auth.LoginResponse
	if err := json.Unmarshal(raw, &adminLogin); err != nil {
		t.Fatalf("Step 2 unmarshal: %v", err)
	}
	if adminLogin.MustChangePassword {
		t.Fatalf("Step 2 expected must_change_password=false")
	}

	status, raw, _ = doJSON(t, client, http.MethodGet, apiSrv.URL+"/api/v1/auth/me", adminLogin.AccessToken, "198.51.100.1", nil)
	if status != http.StatusOK {
		t.Fatalf("Step 2 GET /auth/me status = %d, want 200; body=%s", status, string(raw))
	}
	var meResp admin.MeResponse
	if err := json.Unmarshal(raw, &meResp); err != nil {
		t.Fatalf("Step 2 unmarshal /auth/me: %v", err)
	}
	if meResp.InstitutionName != testInstitutionName || !meResp.IsAdmin || len(meResp.Permissions) == 0 {
		t.Fatalf("Step 2 unexpected /auth/me response: %+v", meResp)
	}

	status, raw, _ = doJSON(t, client, http.MethodGet, apiSrv.URL+"/api/v1/admin/users", adminLogin.AccessToken, "198.51.100.1", nil)
	if status != http.StatusOK {
		t.Fatalf("Step 2 GET /admin/users status = %d, want 200; body=%s", status, string(raw))
	}

	// -------------------------------------------------------------------------
	// Step 3: Admin POST /api/v1/admin/users (Alice, alice@x.edu, owner) -> 201
	// -------------------------------------------------------------------------
	status, createAliceRaw, _ := doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/admin/users", adminLogin.AccessToken, "198.51.100.1", map[string]any{
		"full_name": "Alice",
		"email":     "alice@x.edu",
		"role":      "owner",
		"is_admin":  false,
	})
	if status != http.StatusCreated {
		t.Fatalf("Step 3 CreateUser Alice status = %d, want 201; body=%s", status, string(createAliceRaw))
	}
	var aliceCreated users.CreateUserResponse
	if err := json.Unmarshal(createAliceRaw, &aliceCreated); err != nil {
		t.Fatalf("Step 3 unmarshal: %v", err)
	}
	aliceID := aliceCreated.User.ID

	sent := fakeMailer.SentMessages()
	if len(sent) != 1 {
		t.Fatalf("Step 3 FakeMailer sent = %d, want 1", len(sent))
	}
	if sent[0].InstitutionName != testInstitutionName {
		t.Fatalf("Step 3 InstitutionName = %q, want %q", sent[0].InstitutionName, testInstitutionName)
	}
	aliceTemp := sent[0].TempPassword
	allSecrets = append(allSecrets, aliceTemp)
	if len([]rune(aliceTemp)) != 16 {
		t.Fatalf("Step 3 expected 16-char temp password, got len=%d", len([]rune(aliceTemp)))
	}
	if strings.Contains(string(createAliceRaw), aliceTemp) {
		t.Fatalf("Step 3 response body leaked temp password")
	}
	if strings.Contains(logBuf.String(), aliceTemp) {
		t.Fatalf("Step 3 logs leaked temp password")
	}

	// -------------------------------------------------------------------------
	// Step 4: Alice POST /api/v1/auth/login with email + temp -> 200, must_change_password=true
	// -------------------------------------------------------------------------
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.2", map[string]any{
		"identifier":      "alice@x.edu",
		"password":        aliceTemp,
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusOK {
		t.Fatalf("Step 4 Alice login status = %d, want 200; body=%s", status, string(raw))
	}
	var aliceGatedLogin auth.LoginResponse
	if err := json.Unmarshal(raw, &aliceGatedLogin); err != nil {
		t.Fatalf("Step 4 unmarshal: %v", err)
	}
	if !aliceGatedLogin.MustChangePassword {
		t.Fatalf("Step 4 expected must_change_password=true")
	}

	// -------------------------------------------------------------------------
	// Step 5: Gated Alice blocked on overview/submissions/admin/users, allowed on /auth/me
	// -------------------------------------------------------------------------
	for _, path := range []string{"/api/v1/institutional/overview", "/api/v1/submissions", "/api/v1/admin/users"} {
		status, raw, _ = doJSON(t, client, http.MethodGet, apiSrv.URL+path, aliceGatedLogin.AccessToken, "198.51.100.2", nil)
		if status != http.StatusForbidden || decodeErrorCode(t, raw) != "password_change_required" {
			t.Fatalf("Step 5 GET %s = (%d, %s), want (403, password_change_required)", path, status, string(raw))
		}
	}
	status, raw, _ = doJSON(t, client, http.MethodGet, apiSrv.URL+"/api/v1/auth/me", aliceGatedLogin.AccessToken, "198.51.100.2", nil)
	if status != http.StatusOK {
		t.Fatalf("Step 5 GET /auth/me status = %d, want 200; body=%s", status, string(raw))
	}

	// -------------------------------------------------------------------------
	// Step 6: Alice POST /api/v1/auth/change-password (weak, equal-to-temp, valid)
	// -------------------------------------------------------------------------
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/change-password", aliceGatedLogin.AccessToken, "198.51.100.2", map[string]any{
		"new_password": "short",
	})
	if status != http.StatusBadRequest || decodeErrorCode(t, raw) != "weak_password" {
		t.Fatalf("Step 6 weak password = (%d, %s), want (400, weak_password)", status, string(raw))
	}

	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/change-password", aliceGatedLogin.AccessToken, "198.51.100.2", map[string]any{
		"new_password": aliceTemp,
	})
	if status != http.StatusBadRequest || decodeErrorCode(t, raw) != "weak_password" {
		t.Fatalf("Step 6 equal-to-temp = (%d, %s), want (400, weak_password)", status, string(raw))
	}

	aliceNewPass := "Fake-Quantum-Harbor-99!"
	allSecrets = append(allSecrets, aliceNewPass)
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/change-password", aliceGatedLogin.AccessToken, "198.51.100.2", map[string]any{
		"new_password": aliceNewPass,
	})
	if status != http.StatusNoContent {
		t.Fatalf("Step 6 valid change-password = %d, want 204; body=%s", status, string(raw))
	}

	// -------------------------------------------------------------------------
	// Step 7: Old temp -> 401; new password -> 200 (must_change_password=false);
	//         overview -> 200; POST /admin/users -> 403
	// -------------------------------------------------------------------------
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.2", map[string]any{
		"identifier":      "alice@x.edu",
		"password":        aliceTemp,
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusUnauthorized {
		t.Fatalf("Step 7 old temp login = %d, want 401; body=%s", status, string(raw))
	}

	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.2", map[string]any{
		"identifier":      "alice@x.edu",
		"password":        aliceNewPass,
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusOK {
		t.Fatalf("Step 7 new password login = %d, want 200; body=%s", status, string(raw))
	}
	var aliceActiveLogin auth.LoginResponse
	if err := json.Unmarshal(raw, &aliceActiveLogin); err != nil {
		t.Fatalf("Step 7 unmarshal: %v", err)
	}
	if aliceActiveLogin.MustChangePassword {
		t.Fatalf("Step 7 expected must_change_password=false")
	}

	status, raw, _ = doJSON(t, client, http.MethodGet, apiSrv.URL+"/api/v1/institutional/overview", aliceActiveLogin.AccessToken, "198.51.100.2", nil)
	if status != http.StatusOK {
		t.Fatalf("Step 7 GET /overview = %d, want 200; body=%s", status, string(raw))
	}

	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/admin/users", aliceActiveLogin.AccessToken, "198.51.100.2", map[string]any{
		"full_name": "Unauthorized Attempt",
		"email":     "nope@x.edu",
		"role":      "owner",
	})
	if status != http.StatusForbidden {
		t.Fatalf("Step 7 owner POST /admin/users = %d, want 403; body=%s", status, string(raw))
	}

	// -------------------------------------------------------------------------
	// Step 8: Resend-invite for accepted user -> 409; pending user -> invite_seq=2 & old temp invalidated
	// -------------------------------------------------------------------------
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/admin/users/"+aliceID+"/resend-invite", adminLogin.AccessToken, "198.51.100.1", nil)
	if status != http.StatusConflict {
		t.Fatalf("Step 8 resend for accepted Alice = %d, want 409; body=%s", status, string(raw))
	}

	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/admin/users", adminLogin.AccessToken, "198.51.100.1", map[string]any{
		"full_name": "Bob Pending",
		"email":     "bob@x.edu",
		"role":      "owner",
		"is_admin":  false,
	})
	if status != http.StatusCreated {
		t.Fatalf("Step 8 CreateUser Bob = %d, want 201; body=%s", status, string(raw))
	}
	var bobCreated users.CreateUserResponse
	if err := json.Unmarshal(raw, &bobCreated); err != nil {
		t.Fatalf("Step 8 unmarshal Bob: %v", err)
	}
	bobID := bobCreated.User.ID
	sent = fakeMailer.SentMessages()
	if len(sent) != 2 {
		t.Fatalf("Step 8 FakeMailer sent = %d, want 2", len(sent))
	}
	bobTemp1 := sent[1].TempPassword
	allSecrets = append(allSecrets, bobTemp1)

	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/admin/users/"+bobID+"/resend-invite", adminLogin.AccessToken, "198.51.100.1", nil)
	if status != http.StatusOK {
		t.Fatalf("Step 8 resend for pending Bob = %d, want 200; body=%s", status, string(raw))
	}
	sent = fakeMailer.SentMessages()
	if len(sent) != 3 || sent[2].InviteSeq != 2 || sent[2].IdempotencyKey() != "invite-"+bobID+"-2" {
		t.Fatalf("Step 8 expected invite_seq=2 email, got %+v", sent)
	}
	bobTemp2 := sent[2].TempPassword
	allSecrets = append(allSecrets, bobTemp2)
	if bobTemp2 == bobTemp1 {
		t.Fatalf("Step 8 expected new temp password on resend")
	}

	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.3", map[string]any{
		"identifier":      "bob@x.edu",
		"password":        bobTemp1,
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusUnauthorized {
		t.Fatalf("Step 8 old Bob temp1 login = %d, want 401; body=%s", status, string(raw))
	}

	// -------------------------------------------------------------------------
	// Step 9: Advance clock 25h -> correct temp => 403 temp_password_expired; wrong password => 401
	// -------------------------------------------------------------------------
	advanceClock(25 * time.Hour)

	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.3", map[string]any{
		"identifier":      "bob@x.edu",
		"password":        bobTemp2,
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusForbidden || decodeErrorCode(t, raw) != "temp_password_expired" {
		t.Fatalf("Step 9 expired temp login = (%d, %s), want (403, temp_password_expired)", status, string(raw))
	}

	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.3", map[string]any{
		"identifier":      "bob@x.edu",
		"password":        "Fake-Wrong-Pass-0000!",
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusUnauthorized || decodeErrorCode(t, raw) != "invalid_credentials" {
		t.Fatalf("Step 9 wrong password after expiry = (%d, %s), want (401, invalid_credentials)", status, string(raw))
	}

	// Restore simulated clock to real wall clock for subsequent provisioning steps
	// (since users.Handler computes TempPasswordExpiresAt using time.Now().UTC()).
	clockMu.Lock()
	curTime = time.Now().UTC()
	clockMu.Unlock()

	// -------------------------------------------------------------------------
	// Step 10: Admin deactivates Alice -> login 403 account_inactive & existing token fails gate (403 account_inactive)
	// -------------------------------------------------------------------------
	status, raw, _ = doJSON(t, client, http.MethodPatch, apiSrv.URL+"/api/v1/admin/users/"+aliceID, adminLogin.AccessToken, "198.51.100.1", map[string]any{
		"active": false,
	})
	if status != http.StatusOK {
		t.Fatalf("Step 10 deactivate Alice = %d, want 200; body=%s", status, string(raw))
	}

	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.2", map[string]any{
		"identifier":      "alice@x.edu",
		"password":        aliceNewPass,
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusForbidden || decodeErrorCode(t, raw) != "account_inactive" {
		t.Fatalf("Step 10 deactivated Alice login = (%d, %s), want (403, account_inactive)", status, string(raw))
	}

	status, raw, _ = doJSON(t, client, http.MethodGet, apiSrv.URL+"/api/v1/institutional/overview", aliceActiveLogin.AccessToken, "198.51.100.2", nil)
	if status != http.StatusForbidden || decodeErrorCode(t, raw) != "account_inactive" {
		t.Fatalf("Step 10 deactivated Alice existing token = (%d, %s), want (403, account_inactive)", status, string(raw))
	}

	// -------------------------------------------------------------------------
	// Step 11: 5 wrong passwords -> 429 with retry_after_seconds; correct password during lockout is still 429
	// -------------------------------------------------------------------------
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/admin/users", adminLogin.AccessToken, "198.51.100.1", map[string]any{
		"full_name": "Charlie Lockout",
		"email":     "charlie@x.edu",
		"role":      "owner",
		"is_admin":  false,
	})
	if status != http.StatusCreated {
		t.Fatalf("Step 11 CreateUser Charlie = %d, want 201; body=%s", status, string(raw))
	}
	sent = fakeMailer.SentMessages()
	charlieTemp := sent[len(sent)-1].TempPassword
	allSecrets = append(allSecrets, charlieTemp)

	for i := 0; i < 5; i++ {
		status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.4", map[string]any{
			"identifier":      "charlie@x.edu",
			"password":        "Fake-Wrong-Attempt-0000!",
			"turnstile_token": "fake-turnstile-token",
		})
		if status != http.StatusUnauthorized {
			t.Fatalf("Step 11 failure #%d = %d, want 401; body=%s", i+1, status, string(raw))
		}
	}

	for _, attemptPass := range []string{"Fake-Wrong-Attempt-0000!", charlieTemp} {
		status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.4", map[string]any{
			"identifier":      "charlie@x.edu",
			"password":        attemptPass,
			"turnstile_token": "fake-turnstile-token",
		})
		if status != http.StatusTooManyRequests {
			t.Fatalf("Step 11 locked attempt = %d, want 429; body=%s", status, string(raw))
		}
		var lockedBody struct {
			Error             string `json:"error"`
			RetryAfterSeconds int    `json:"retry_after_seconds"`
		}
		if err := json.Unmarshal(raw, &lockedBody); err != nil {
			t.Fatalf("Step 11 unmarshal 429: %v", err)
		}
		if lockedBody.Error != "too_many_attempts" || lockedBody.RetryAfterSeconds <= 0 {
			t.Fatalf("Step 11 unexpected 429 body: %+v", lockedBody)
		}
	}

	// -------------------------------------------------------------------------
	// Step 12: Non-admin RBAC + self-guard + last-active-admin guard (409)
	// -------------------------------------------------------------------------
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/admin/users", adminLogin.AccessToken, "198.51.100.1", map[string]any{
		"full_name": "Eve Owner",
		"email":     "eve@x.edu",
		"role":      "owner",
		"is_admin":  false,
	})
	if status != http.StatusCreated {
		t.Fatalf("Step 12 CreateUser Eve = %d, want 201; body=%s", status, string(raw))
	}
	sent = fakeMailer.SentMessages()
	eveTemp := sent[len(sent)-1].TempPassword
	allSecrets = append(allSecrets, eveTemp)

	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.5", map[string]any{
		"identifier":      "eve@x.edu",
		"password":        eveTemp,
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusOK {
		t.Fatalf("Step 12 Eve login = %d, want 200; body=%s", status, string(raw))
	}
	var eveGated auth.LoginResponse
	_ = json.Unmarshal(raw, &eveGated)

	eveNewPass := "Fake-Quantum-Owner-77!"
	allSecrets = append(allSecrets, eveNewPass)
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/change-password", eveGated.AccessToken, "198.51.100.5", map[string]any{
		"new_password": eveNewPass,
	})
	if status != http.StatusNoContent {
		t.Fatalf("Step 12 Eve change-password = %d, want 204; body=%s", status, string(raw))
	}
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.5", map[string]any{
		"identifier":      "eve@x.edu",
		"password":        eveNewPass,
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusOK {
		t.Fatalf("Step 12 Eve active login = %d, want 200; body=%s", status, string(raw))
	}
	var eveLogin auth.LoginResponse
	_ = json.Unmarshal(raw, &eveLogin)

	// Non-admin RBAC: owner can create/read submissions, cannot call admin endpoints.
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/submissions", eveLogin.AccessToken, "198.51.100.5", map[string]any{
		"framework_code":   "NAAC",
		"element_code":     "2.2.2",
		"metric_label":     "Student Teacher Ratio",
		"metric_value":     "14.5",
		"reporting_period": "2025-26",
	})
	if status != http.StatusCreated {
		t.Fatalf("Step 12 owner POST /submissions = %d, want 201; body=%s", status, string(raw))
	}
	status, raw, _ = doJSON(t, client, http.MethodGet, apiSrv.URL+"/api/v1/submissions", eveLogin.AccessToken, "198.51.100.5", nil)
	if status != http.StatusOK {
		t.Fatalf("Step 12 owner GET /submissions = %d, want 200; body=%s", status, string(raw))
	}
	for _, tc := range []struct {
		method string
		path   string
		body   any
	}{
		{http.MethodGet, "/api/v1/admin/users", nil},
		{http.MethodPatch, "/api/v1/admin/users/" + aliceID, map[string]any{"active": true}},
		{http.MethodPut, "/api/v1/admin/control-state", admin.DefaultControlState()},
	} {
		status, raw, _ = doJSON(t, client, tc.method, apiSrv.URL+tc.path, eveLogin.AccessToken, "198.51.100.5", tc.body)
		if status != http.StatusForbidden {
			t.Fatalf("Step 12 non-admin %s %s = %d, want 403; body=%s", tc.method, tc.path, status, string(raw))
		}
	}

	// Self-guard: admin cannot change own role or active status.
	for _, selfPatch := range []map[string]any{{"role": "owner"}, {"active": false}} {
		status, raw, _ = doJSON(t, client, http.MethodPatch, apiSrv.URL+"/api/v1/admin/users/"+adminUserID, adminLogin.AccessToken, "198.51.100.1", selfPatch)
		if status != http.StatusBadRequest || decodeErrorCode(t, raw) != "bad_request" {
			t.Fatalf("Step 12 self-guard PATCH = (%d, %s), want (400, bad_request)", status, string(raw))
		}
	}

	// Last-active-admin guard: provision second admin, then race demote vs deactivate -> one 200, one 409.
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/admin/users", adminLogin.AccessToken, "198.51.100.1", map[string]any{
		"full_name": "Second Admin",
		"email":     "admin2@x.edu",
		"role":      "admin",
		"is_admin":  true,
	})
	if status != http.StatusCreated {
		t.Fatalf("Step 12 create Admin 2 = %d, want 201; body=%s", status, string(raw))
	}
	var admin2Created users.CreateUserResponse
	if err := json.Unmarshal(raw, &admin2Created); err != nil {
		t.Fatalf("Step 12 unmarshal Admin 2: %v", err)
	}
	admin2ID := admin2Created.User.ID
	sent = fakeMailer.SentMessages()
	admin2Temp := sent[len(sent)-1].TempPassword
	allSecrets = append(allSecrets, admin2Temp)

	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.6", map[string]any{
		"identifier":      "admin2@x.edu",
		"password":        admin2Temp,
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusOK {
		t.Fatalf("Step 12 Admin 2 login = %d, want 200; body=%s", status, string(raw))
	}
	var admin2Gated auth.LoginResponse
	_ = json.Unmarshal(raw, &admin2Gated)
	admin2NewPass := "Fake-Quantum-Harbor-88!"
	allSecrets = append(allSecrets, admin2NewPass)
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/change-password", admin2Gated.AccessToken, "198.51.100.6", map[string]any{
		"new_password": admin2NewPass,
	})
	if status != http.StatusNoContent {
		t.Fatalf("Step 12 Admin 2 change-password = %d, want 204; body=%s", status, string(raw))
	}
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.6", map[string]any{
		"identifier":      "admin2@x.edu",
		"password":        admin2NewPass,
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusOK {
		t.Fatalf("Step 12 Admin 2 active login = %d, want 200; body=%s", status, string(raw))
	}
	var admin2Login auth.LoginResponse
	_ = json.Unmarshal(raw, &admin2Login)

	var permBarrier sync.WaitGroup
	permBarrier.Add(2)
	store.mu.Lock()
	store.afterPermHook = func(_ auth.Claims, _ ...auth.Permission) {
		permBarrier.Done()
		permBarrier.Wait()
	}
	store.mu.Unlock()

	type patchResult struct {
		status int
		body   []byte
	}
	resCh := make(chan patchResult, 2)
	go func() {
		st, b, _ := doJSON(t, client, http.MethodPatch, apiSrv.URL+"/api/v1/admin/users/"+admin2ID, adminLogin.AccessToken, "198.51.100.1", map[string]any{
			"role": "owner",
		})
		resCh <- patchResult{status: st, body: b}
	}()
	go func() {
		st, b, _ := doJSON(t, client, http.MethodPatch, apiSrv.URL+"/api/v1/admin/users/"+adminUserID, admin2Login.AccessToken, "198.51.100.6", map[string]any{
			"active": false,
		})
		resCh <- patchResult{status: st, body: b}
	}()
	r1 := <-resCh
	r2 := <-resCh

	store.mu.Lock()
	store.afterPermHook = nil
	store.mu.Unlock()

	got200 := 0
	got409 := 0
	for _, r := range []patchResult{r1, r2} {
		if r.status == http.StatusOK {
			got200++
		} else if r.status == http.StatusConflict && decodeErrorCode(t, r.body) == "conflict" {
			got409++
		} else {
			t.Fatalf("Step 12 unexpected concurrent PATCH result: status=%d body=%s", r.status, string(r.body))
		}
	}
	if got200 != 1 || got409 != 1 {
		t.Fatalf("Step 12 expected one 200 and one 409, got r1=(%d,%s) r2=(%d,%s)", r1.status, string(r1.body), r2.status, string(r2.body))
	}

	// Ensure adminUserID remains active admin for Step 13 (if adminUserID was the one deactivated, re-find or re-activate via store).
	var soleAdminID string
	var soleAdminTok string
	store.mu.RLock()
	if u := store.users[adminUserID]; u != nil && u.Role == "admin" && u.Active {
		soleAdminID = adminUserID
		soleAdminTok = adminLogin.AccessToken
	} else {
		soleAdminID = admin2ID
		soleAdminTok = admin2Login.AccessToken
	}
	store.mu.RUnlock()

	ownerRole := "owner"
	if _, err := store.UpdateUser(context.Background(), soleAdminID, soleAdminID, users.UpdateUserPatch{Role: &ownerRole}); !errors.Is(err, users.ErrConflict) {
		t.Fatalf("Step 12 expected ErrConflict demoting sole active admin, got %v", err)
	}
	inactiveFlag := false
	if _, err := store.UpdateUser(context.Background(), soleAdminID, soleAdminID, users.UpdateUserPatch{Active: &inactiveFlag}); !errors.Is(err, users.ErrConflict) {
		t.Fatalf("Step 12 expected ErrConflict deactivating sole active admin, got %v", err)
	}

	// -------------------------------------------------------------------------
	// Step 13: Mailer returns 500 -> 201 with warning email_delivery_failed and invite_status=="failed";
	//          resend-invite succeeds later.
	// -------------------------------------------------------------------------
	fakeMailer.FailNext = fmt.Errorf("%w: resend returned status 500", mailer.ErrEmailDeliveryFailed)
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/admin/users", soleAdminTok, "198.51.100.1", map[string]any{
		"full_name": "Diana MailFail",
		"email":     "diana@x.edu",
		"role":      "owner",
		"is_admin":  false,
	})
	if status != http.StatusCreated {
		t.Fatalf("Step 13 CreateUser Diana = %d, want 201; body=%s", status, string(raw))
	}
	var dianaCreated users.CreateUserResponse
	if err := json.Unmarshal(raw, &dianaCreated); err != nil {
		t.Fatalf("Step 13 unmarshal Diana: %v", err)
	}
	if dianaCreated.Invite.Status != "failed" || dianaCreated.User.InviteStatus != "failed" {
		t.Fatalf("Step 13 expected failed invite_status, got invite=%s user=%s", dianaCreated.Invite.Status, dianaCreated.User.InviteStatus)
	}
	if len(dianaCreated.Warnings) != 1 || dianaCreated.Warnings[0] != "email_delivery_failed" {
		t.Fatalf("Step 13 warnings = %v, want [email_delivery_failed]", dianaCreated.Warnings)
	}

	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/admin/users/"+dianaCreated.User.ID+"/resend-invite", soleAdminTok, "198.51.100.1", nil)
	if status != http.StatusOK {
		t.Fatalf("Step 13 resend-invite Diana = %d, want 200; body=%s", status, string(raw))
	}
	var dianaResend users.ResendInviteResponse
	if err := json.Unmarshal(raw, &dianaResend); err != nil {
		t.Fatalf("Step 13 unmarshal Diana resend: %v", err)
	}
	if dianaResend.Invite.Status != "sent" || len(dianaResend.Warnings) != 0 {
		t.Fatalf("Step 13 expected sent with no warnings, got %+v", dianaResend)
	}
	sent = fakeMailer.SentMessages()
	dianaTemp := sent[len(sent)-1].TempPassword
	allSecrets = append(allSecrets, dianaTemp)
	if sent[len(sent)-1].ToEmail != "diana@x.edu" || sent[len(sent)-1].InviteSeq != 2 {
		t.Fatalf("Step 13 unexpected last email: %+v", sent[len(sent)-1])
	}

	// Verify Diana can log in with the resent temp password.
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.7", map[string]any{
		"identifier":      "diana@x.edu",
		"password":        dianaTemp,
		"turnstile_token": "fake-turnstile-token",
	})
	if status != http.StatusOK {
		t.Fatalf("Step 13 Diana login with resent temp = %d, want 200; body=%s", status, string(raw))
	}

	// Zero-leak assertion across all captured logs.
	capturedLogs := logBuf.String()
	for _, secret := range allSecrets {
		if secret != "" && strings.Contains(capturedLogs, secret) {
			t.Fatalf("zero-leak violation: secret leaked into captured logs")
		}
	}
}

func TestModule1OverviewSubmissionsAndObservationsE2E(t *testing.T) {
	now := time.Date(2026, 12, 14, 9, 0, 0, 0, time.UTC)
	store := newE2EStore(func() time.Time { return now })
	fakeSupa := newFakeSupabaseAuth(store, testJWTSecret, testAnonKey, testServiceKey)
	defer fakeSupa.Close()

	fakeMailer := mailer.NewFakeMailer()
	var logBuf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	trustedCIDRs, err := auth.ParseTrustedProxyCIDRs("127.0.0.1/32,::1/128")
	if err != nil {
		t.Fatalf("ParseTrustedProxyCIDRs: %v", err)
	}
	provisioner := auth.NewSupabaseAuthProvisioner(fakeSupa.URL(), testServiceKey, testAnonKey, nil)
	verifier := auth.NewVerifier(auth.VerifierOptions{
		JWTSecret:   testJWTSecret,
		SupabaseURL: fakeSupa.URL(),
	})
	turnstile := auth.NewTurnstileVerifierWithOptions(auth.TurnstileOptions{
		SecretKey: "",
		Env:       "development",
		Logger:    logger,
	})
	authHandler := auth.NewHandler(auth.HandlerOptions{
		Repo:          store,
		Turnstile:     turnstile,
		Provisioner:   provisioner,
		TrustedCIDRs:  trustedCIDRs,
		MaxFailures:   5,
		LockoutWindow: 15 * time.Minute,
		DummyWork:     func(context.Context) {},
	})
	overviewHandler := overview.NewHandler(store)
	adminHandler := admin.NewHandler(store)
	usersHandler := users.NewHandler(users.HandlerOptions{
		Repo:            store,
		AuthAdmin:       e2eAuthAdminAdapter{provisioner: provisioner},
		Mailer:          e2eMailerAdapter{client: fakeMailer},
		InstitutionName: testInstitutionName,
		LoginURL:        testLoginURL,
		TempPasswordTTL: 24 * time.Hour,
		Logger:          logger,
	})
	submissionsHandler := submissions.NewHandler(store)
	apiSrv := httptest.NewServer(newE2ERouter(
		logger,
		trustedCIDRs,
		verifier,
		store,
		authHandler,
		overviewHandler,
		adminHandler,
		usersHandler,
		submissionsHandler,
	))
	defer apiSrv.Close()
	client := &http.Client{Timeout: 5 * time.Second}

	seedUser := func(email, fullName, role, password string) string {
		uid, err := provisioner.CreateUser(context.Background(), auth.CreateAuthUserInput{
			Email:    email,
			Password: password,
			FullName: fullName,
		})
		if err != nil {
			t.Fatalf("CreateUser %s: %v", email, err)
		}
		store.mu.Lock()
		store.users[uid] = &users.UserRecord{
			ID:        uid,
			FullName:  fullName,
			Email:     email,
			Role:      role,
			IsAdmin:   role == "admin",
			Active:    true,
			CreatedAt: now,
			UpdatedAt: now,
		}
		store.mu.Unlock()
		status, raw, _ := doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/auth/login", "", "198.51.100.1", map[string]any{
			"identifier":      email,
			"password":        password,
			"turnstile_token": "fake-turnstile-token",
		})
		if status != http.StatusOK {
			t.Fatalf("login %s = %d; body=%s", email, status, string(raw))
		}
		var res struct {
			AccessToken string `json:"access_token"`
		}
		if err := json.Unmarshal(raw, &res); err != nil {
			t.Fatalf("unmarshal login %s: %v", email, err)
		}
		return res.AccessToken
	}

	adminTok := seedUser("m1admin@x.edu", "Module1 Admin", "admin", "Fake-Admin-Pass-1111!")
	ownerTok := seedUser("m1owner@x.edu", "Module1 Owner", "owner", "Fake-Owner-Pass-1111!")
	reviewerTok := seedUser("m1rev@x.edu", "Module1 Reviewer", "reviewer", "Fake-Rev-Pass-1111!")
	viewerTok := seedUser("m1viewer@x.edu", "Module1 Viewer", "viewer", "Fake-View-Pass-1111!")

	// Viewer cannot create or verify submissions.
	status, _, _ := doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/submissions", viewerTok, "198.51.100.1", map[string]any{
		"framework_code":   "NAAC",
		"element_code":     "2.2.2",
		"metric_label":     "Ratio",
		"metric_value":     "14.5",
		"reporting_period": "2025-26",
	})
	if status != http.StatusForbidden {
		t.Fatalf("viewer create submission = %d, want 403", status)
	}

	// Owner creates a submitted record; reviewer verifies it.
	status, raw, _ := doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/submissions", ownerTok, "198.51.100.1", map[string]any{
		"framework_code":   "NAAC",
		"element_code":     "2.2.2",
		"metric_label":     "Student Full-Time Teacher Ratio",
		"metric_value":     "14.5",
		"unit":             "ratio",
		"reporting_period": "2025-26",
		"evidence_note":    "Verified IQAC payroll extract",
	})
	if status != http.StatusCreated {
		t.Fatalf("owner create submission = %d, want 201; body=%s", status, string(raw))
	}
	var createdSub submissions.SubmissionRecord
	if err := json.Unmarshal(raw, &createdSub); err != nil {
		t.Fatalf("unmarshal submission: %v", err)
	}

	// Owner lacks verify:record permission.
	status, _, _ = doJSON(t, client, http.MethodPatch, apiSrv.URL+"/api/v1/submissions/"+createdSub.ID+"/status", ownerTok, "198.51.100.1", map[string]any{
		"status":  "verified",
		"seen_at": createdSub.CreatedAt,
	})
	if status != http.StatusForbidden {
		t.Fatalf("owner verify submission = %d, want 403", status)
	}

	// Reviewer transitions to needs_review requires review_note (400 if blank), then verifies.
	status, _, _ = doJSON(t, client, http.MethodPatch, apiSrv.URL+"/api/v1/submissions/"+createdSub.ID+"/status", reviewerTok, "198.51.100.1", map[string]any{
		"status": "needs_review",
	})
	if status != http.StatusBadRequest {
		t.Fatalf("needs_review without note = %d, want 400", status)
	}
	status, raw, _ = doJSON(t, client, http.MethodPatch, apiSrv.URL+"/api/v1/submissions/"+createdSub.ID+"/status", reviewerTok, "198.51.100.1", map[string]any{
		"status":      "verified",
		"seen_at":     createdSub.CreatedAt,
		"review_note": "Matches registrar ledger",
	})
	if status != http.StatusOK {
		t.Fatalf("reviewer verify submission = %d, want 200; body=%s", status, string(raw))
	}

	// Filtered list by framework & status returns the verified record.
	status, raw, _ = doJSON(t, client, http.MethodGet, apiSrv.URL+"/api/v1/submissions?framework=NAAC&status=verified", viewerTok, "198.51.100.1", nil)
	if status != http.StatusOK {
		t.Fatalf("filtered list submissions = %d, want 200; body=%s", status, string(raw))
	}
	var listResp submissions.ListResponse
	if err := json.Unmarshal(raw, &listResp); err != nil {
		t.Fatalf("unmarshal listResp: %v", err)
	}
	if listResp.Total != 1 || len(listResp.Items) != 1 || listResp.Items[0].Status != "verified" {
		t.Fatalf("unexpected filtered listResp: %+v", listResp)
	}

	// Admin observation CRUD lifecycle.
	status, raw, _ = doJSON(t, client, http.MethodPost, apiSrv.URL+"/api/v1/admin/observations", adminTok, "198.51.100.1", map[string]any{
		"severity":       "warning",
		"title":          "NIRF patent evidence pending",
		"description":    "Upload signed R&D ledger",
		"framework_tags": []string{"NIRF"},
		"owning_unit":    "Research Cell",
	})
	if status != http.StatusCreated {
		t.Fatalf("create observation = %d, want 201; body=%s", status, string(raw))
	}
	var obs admin.ObservationRecord
	if err := json.Unmarshal(raw, &obs); err != nil {
		t.Fatalf("unmarshal observation: %v", err)
	}

	status, raw, _ = doJSON(t, client, http.MethodPatch, apiSrv.URL+"/api/v1/admin/observations/"+obs.ID, adminTok, "198.51.100.1", map[string]any{
		"status": "resolved",
	})
	if status != http.StatusOK {
		t.Fatalf("resolve observation = %d, want 200; body=%s", status, string(raw))
	}

	status, _, _ = doJSON(t, client, http.MethodDelete, apiSrv.URL+"/api/v1/admin/observations/"+obs.ID, adminTok, "198.51.100.1", nil)
	if status != http.StatusNoContent {
		t.Fatalf("delete observation = %d, want 204", status)
	}
}

func (*e2eStore) BulkUpdateUsers(context.Context, string, []string, users.UpdateUserPatch) ([]users.UserRecord, error) {
	return nil, errors.New("not faked: see TestFullStackModule1")
}

func (*e2eStore) ListRecentSignIns(context.Context, string, string, int) ([]users.SignInEvent, error) {
	return nil, errors.New("not faked: see TestFullStackModule1")
}

func (*e2eStore) CreatePasswordReset(context.Context, auth.PasswordResetRequest) (auth.PasswordResetAccount, bool, error) {
	return auth.PasswordResetAccount{}, false, errors.New("not faked: see TestFullStackModule1")
}

func (*e2eStore) ResetPassword(context.Context, string, func(context.Context, auth.PasswordResetClaim) error) error {
	return errors.New("not faked: see TestFullStackModule1")
}
