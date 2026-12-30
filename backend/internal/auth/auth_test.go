package auth

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

const (
	testUserID = "22222222-2222-2222-2222-222222222222"
	testSecret = "unit-test-super-secret-hs256-key-32bytes"
)

func makeClaims(sub, role, iss string, exp time.Time) supabaseJWTClaims {
	appMeta := map[string]any{}
	if role != "" {
		appMeta["role"] = role
	}
	return supabaseJWTClaims{
		Email:       "alice@christuniversity.in",
		AppMetadata: appMeta,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   sub,
			Issuer:    iss,
			ExpiresAt: jwt.NewNumericDate(exp),
			IssuedAt:  jwt.NewNumericDate(time.Now().Add(-1 * time.Minute)),
		},
	}
}

func signHS256(t *testing.T, secret string, claims supabaseJWTClaims) string {
	t.Helper()
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := tok.SignedString([]byte(secret))
	if err != nil {
		t.Fatalf("SignedString(HS256) failed: %v", err)
	}
	return signed
}

func TestVerifierFailClosedWhenUnconfigured(t *testing.T) {
	v := NewVerifier(VerifierOptions{})
	token := signHS256(t, testSecret, makeClaims(testUserID, "admin", "", time.Now().Add(time.Hour)))

	_, err := v.Verify(context.Background(), token)
	if !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized, got %v", err)
	}
	if !strings.Contains(err.Error(), ErrVerifierNotConfigured.Error()) {
		t.Fatalf("expected error message containing %q, got %v", ErrVerifierNotConfigured.Error(), err)
	}

	var nilVerifier *Verifier
	if _, err := nilVerifier.Verify(context.Background(), token); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized on nil verifier, got %v", err)
	}
}

func TestVerifierHS256(t *testing.T) {
	ctx := context.Background()
	v := NewVerifier(VerifierOptions{
		JWTSecret:   testSecret,
		SupabaseURL: "https://acadiq-test.supabase.co/",
	})

	t.Run("valid tokens across all canonical app_role values", func(t *testing.T) {
		for _, role := range []string{"admin", "owner", "reviewer", "viewer", "guest"} {
			tok := signHS256(t, testSecret, makeClaims(
				testUserID,
				role,
				"https://acadiq-test.supabase.co/auth/v1",
				time.Now().Add(10*time.Minute),
			))
			got, err := v.Verify(ctx, tok)
			if err != nil {
				t.Fatalf("role %q Verify failed: %v", role, err)
			}
			if got.UserID != testUserID || got.Role != role || got.Email != "alice@christuniversity.in" {
				t.Errorf("role %q claims mismatch: %+v", role, got)
			}
		}
	})

	cases := []struct {
		name   string
		token  string
		secret string
	}{
		{
			name:  "empty token",
			token: "   ",
		},
		{
			name:  "expired token",
			token: signHS256(t, testSecret, makeClaims(testUserID, "admin", "https://acadiq-test.supabase.co/auth/v1", time.Now().Add(-5*time.Minute))),
		},
		{
			name:  "wrong secret",
			token: signHS256(t, "wrong-secret", makeClaims(testUserID, "admin", "https://acadiq-test.supabase.co/auth/v1", time.Now().Add(10*time.Minute))),
		},
		{
			name:  "invalid role",
			token: signHS256(t, testSecret, makeClaims(testUserID, "superadmin", "https://acadiq-test.supabase.co/auth/v1", time.Now().Add(10*time.Minute))),
		},
		{
			name:  "missing role",
			token: signHS256(t, testSecret, makeClaims(testUserID, "", "https://acadiq-test.supabase.co/auth/v1", time.Now().Add(10*time.Minute))),
		},
		{
			name:  "missing sub uuid",
			token: signHS256(t, testSecret, makeClaims("", "admin", "https://acadiq-test.supabase.co/auth/v1", time.Now().Add(10*time.Minute))),
		},
		{
			name:  "invalid sub uuid",
			token: signHS256(t, testSecret, makeClaims("not-a-uuid", "admin", "https://acadiq-test.supabase.co/auth/v1", time.Now().Add(10*time.Minute))),
		},
		{
			name:  "issuer mismatch when SUPABASE_URL is configured",
			token: signHS256(t, testSecret, makeClaims(testUserID, "admin", "https://other.supabase.co/auth/v1", time.Now().Add(10*time.Minute))),
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := v.Verify(ctx, tc.token)
			if !errors.Is(err, ErrUnauthorized) {
				t.Fatalf("expected ErrUnauthorized, got %v", err)
			}
		})
	}
}

func TestVerifierJWKSES256RS256CachingAndAlgRejection(t *testing.T) {
	ctx := context.Background()

	ecKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("ecdsa.GenerateKey failed: %v", err)
	}
	rsaKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("rsa.GenerateKey failed: %v", err)
	}

	ecX := make([]byte, 32)
	ecY := make([]byte, 32)
	ecKey.PublicKey.X.FillBytes(ecX)
	ecKey.PublicKey.Y.FillBytes(ecY)

	jwksPayload, err := json.Marshal(jwksDocument{
		Keys: []jwkRaw{
			{
				Kty: "EC",
				Kid: "ec-kid-1",
				Use: "sig",
				Alg: "ES256",
				Crv: "P-256",
				X:   base64.RawURLEncoding.EncodeToString(ecX),
				Y:   base64.RawURLEncoding.EncodeToString(ecY),
			},
			{
				Kty: "RSA",
				Kid: "rsa-kid-1",
				Use: "sig",
				Alg: "RS256",
				N:   base64.RawURLEncoding.EncodeToString(rsaKey.PublicKey.N.Bytes()),
				E:   base64.RawURLEncoding.EncodeToString(big.NewInt(int64(rsaKey.PublicKey.E)).Bytes()),
			},
		},
	})
	if err != nil {
		t.Fatalf("json.Marshal(jwks) failed: %v", err)
	}

	var fetchCount atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fetchCount.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(jwksPayload)
	}))
	defer srv.Close()

	v := NewVerifier(VerifierOptions{
		JWKSURL:    srv.URL,
		JWKSTTL:    5 * time.Minute,
		HTTPClient: srv.Client(),
	})

	// 1. ES256 valid token triggers initial JWKS fetch.
	ecTok := jwt.NewWithClaims(jwt.SigningMethodES256, makeClaims(testUserID, "admin", "", time.Now().Add(10*time.Minute)))
	ecTok.Header["kid"] = "ec-kid-1"
	ecSigned, err := ecTok.SignedString(ecKey)
	if err != nil {
		t.Fatalf("SignedString(ES256) failed: %v", err)
	}

	claims, err := v.Verify(ctx, ecSigned)
	if err != nil {
		t.Fatalf("Verify(ES256 #1) failed: %v", err)
	}
	if claims.Role != "admin" || claims.UserID != testUserID {
		t.Errorf("unexpected claims: %+v", claims)
	}
	if got := fetchCount.Load(); got != 1 {
		t.Fatalf("JWKS fetch count after first verify = %d, want 1", got)
	}

	// 2. Second ES256 verification hits cache without hitting JWKS endpoint.
	if _, err := v.Verify(ctx, ecSigned); err != nil {
		t.Fatalf("Verify(ES256 #2) failed: %v", err)
	}
	if got := fetchCount.Load(); got != 1 {
		t.Fatalf("JWKS fetch count after cached verify = %d, want 1", got)
	}

	// 3. RS256 valid token also uses cached JWKS.
	rsaTok := jwt.NewWithClaims(jwt.SigningMethodRS256, makeClaims(testUserID, "reviewer", "", time.Now().Add(10*time.Minute)))
	rsaTok.Header["kid"] = "rsa-kid-1"
	rsaSigned, err := rsaTok.SignedString(rsaKey)
	if err != nil {
		t.Fatalf("SignedString(RS256) failed: %v", err)
	}

	rsaClaims, err := v.Verify(ctx, rsaSigned)
	if err != nil {
		t.Fatalf("Verify(RS256) failed: %v", err)
	}
	if rsaClaims.Role != "reviewer" {
		t.Errorf("Role = %q, want reviewer", rsaClaims.Role)
	}
	if got := fetchCount.Load(); got != 1 {
		t.Fatalf("JWKS fetch count after RS256 verify = %d, want 1", got)
	}

	// 4. Reject alg=none.
	noneTok := jwt.NewWithClaims(jwt.SigningMethodNone, makeClaims(testUserID, "admin", "", time.Now().Add(10*time.Minute)))
	noneSigned, err := noneTok.SignedString(jwt.UnsafeAllowNoneSignatureType)
	if err != nil {
		t.Fatalf("SignedString(none) failed: %v", err)
	}
	if _, err := v.Verify(ctx, noneSigned); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for alg=none, got %v", err)
	}

	// 5. Reject algorithm confusion: HS256 token sent to JWKS-only verifier.
	hsConfusion := signHS256(t, string(jwksPayload), makeClaims(testUserID, "admin", "", time.Now().Add(10*time.Minute)))
	if _, err := v.Verify(ctx, hsConfusion); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for HS256 algorithm confusion, got %v", err)
	}

	// 6. Reject algorithm mismatch between token alg (RS256) and JWK kid (ec-kid-1 / ES256).
	mismatchedTok := jwt.NewWithClaims(jwt.SigningMethodRS256, makeClaims(testUserID, "admin", "", time.Now().Add(10*time.Minute)))
	mismatchedTok.Header["kid"] = "ec-kid-1"
	mismatchedSigned, err := mismatchedTok.SignedString(rsaKey)
	if err != nil {
		t.Fatalf("SignedString(mismatch) failed: %v", err)
	}
	if _, err := v.Verify(ctx, mismatchedSigned); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for kid/alg mismatch, got %v", err)
	}
}

type mockPermChecker struct {
	allowed bool
	err     error
	calls   int
	got     []Permission
}

func (m *mockPermChecker) HasAnyPermission(_ context.Context, _ Claims, perms ...Permission) (bool, error) {
	m.calls++
	m.got = append([]Permission(nil), perms...)
	return m.allowed, m.err
}

func TestAuthMiddlewares(t *testing.T) {
	verifier := NewVerifier(VerifierOptions{JWTSecret: testSecret})
	validViewerToken := signHS256(t, testSecret, makeClaims(testUserID, "viewer", "", time.Now().Add(10*time.Minute)))
	validAdminToken := signHS256(t, testSecret, makeClaims(testUserID, "admin", "", time.Now().Add(10*time.Minute)))
	expiredToken := signHS256(t, testSecret, makeClaims(testUserID, "admin", "", time.Now().Add(-10*time.Minute)))

	okHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})

	t.Run("Authenticate rejects missing/malformed/invalid bearer tokens with 401", func(t *testing.T) {
		h := Authenticate(verifier)(okHandler)
		cases := []struct {
			name   string
			authz  string
			status int
		}{
			{"missing header", "", http.StatusUnauthorized},
			{"wrong scheme", "Basic abc123", http.StatusUnauthorized},
			{"empty bearer", "Bearer   ", http.StatusUnauthorized},
			{"invalid token", "Bearer not.a.jwt", http.StatusUnauthorized},
			{"expired token", "Bearer " + expiredToken, http.StatusUnauthorized},
			{"valid token", "bearer " + validViewerToken, http.StatusOK},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				req := httptest.NewRequest(http.MethodGet, "/test", nil)
				if tc.authz != "" {
					req.Header.Set("Authorization", tc.authz)
				}
				rec := httptest.NewRecorder()
				h.ServeHTTP(rec, req)
				if rec.Code != tc.status {
					t.Fatalf("status = %d, want %d; body=%s", rec.Code, tc.status, rec.Body.String())
				}
			})
		}
	})

	t.Run("Authenticate with nil verifier returns 401", func(t *testing.T) {
		h := Authenticate(nil)(okHandler)
		req := httptest.NewRequest(http.MethodGet, "/test", nil)
		req.Header.Set("Authorization", "Bearer "+validAdminToken)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
	})

	t.Run("RequireRole enforces JWT role", func(t *testing.T) {
		h := Authenticate(verifier)(RequireRole("admin")(okHandler))

		reqViewer := httptest.NewRequest(http.MethodPut, "/admin", nil)
		reqViewer.Header.Set("Authorization", "Bearer "+validViewerToken)
		recViewer := httptest.NewRecorder()
		h.ServeHTTP(recViewer, reqViewer)
		if recViewer.Code != http.StatusForbidden {
			t.Fatalf("viewer status = %d, want 403", recViewer.Code)
		}

		reqAdmin := httptest.NewRequest(http.MethodPut, "/admin", nil)
		reqAdmin.Header.Set("Authorization", "Bearer "+validAdminToken)
		recAdmin := httptest.NewRecorder()
		h.ServeHTTP(recAdmin, reqAdmin)
		if recAdmin.Code != http.StatusOK {
			t.Fatalf("admin status = %d, want 200", recAdmin.Code)
		}
	})

	t.Run("RequirePermission and RequireAnyPermission enforce DB permissions", func(t *testing.T) {
		// Missing DB permission -> 403
		deniedChecker := &mockPermChecker{allowed: false}
		hDenied := Authenticate(verifier)(RequirePermission(deniedChecker, "manage", "user")(okHandler))
		req := httptest.NewRequest(http.MethodPut, "/admin", nil)
		req.Header.Set("Authorization", "Bearer "+validAdminToken)
		rec := httptest.NewRecorder()
		hDenied.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("denied permission status = %d, want 403", rec.Code)
		}

		// Valid permission -> 200 and passes expected Permission tuples
		allowedChecker := &mockPermChecker{allowed: true}
		hAllowed := Authenticate(verifier)(
			RequireRole("admin")(
				RequireAnyPermission(
					allowedChecker,
					Permission{Action: "read", Resource: "report"},
					Permission{Action: "manage", Resource: "user"},
				)(okHandler),
			),
		)
		reqOK := httptest.NewRequest(http.MethodPut, "/admin", nil)
		reqOK.Header.Set("Authorization", "Bearer "+validAdminToken)
		recOK := httptest.NewRecorder()
		hAllowed.ServeHTTP(recOK, reqOK)
		if recOK.Code != http.StatusOK {
			t.Fatalf("allowed status = %d, want 200; body=%s", recOK.Code, recOK.Body.String())
		}
		if allowedChecker.calls != 1 || len(allowedChecker.got) != 2 {
			t.Fatalf("unexpected checker calls/perms: calls=%d got=%+v", allowedChecker.calls, allowedChecker.got)
		}

		// DB errors map safely via WriteRepoError
		errChecker := &mockPermChecker{err: &pgconn.PgError{Code: "42501"}}
		hErr := Authenticate(verifier)(RequirePermission(errChecker, "read", "report")(okHandler))
		reqErr := httptest.NewRequest(http.MethodGet, "/overview", nil)
		reqErr.Header.Set("Authorization", "Bearer "+validViewerToken)
		recErr := httptest.NewRecorder()
		hErr.ServeHTTP(recErr, reqErr)
		if recErr.Code != http.StatusForbidden {
			t.Fatalf("42501 error status = %d, want 403", recErr.Code)
		}

		poolErrChecker := &mockPermChecker{err: db.ErrPoolUnavailable}
		hPoolErr := Authenticate(verifier)(RequirePermission(poolErrChecker, "read", "report")(okHandler))
		recPoolErr := httptest.NewRecorder()
		hPoolErr.ServeHTTP(recPoolErr, reqErr)
		if recPoolErr.Code != http.StatusServiceUnavailable {
			t.Fatalf("ErrPoolUnavailable status = %d, want 503", recPoolErr.Code)
		}
	})

	t.Run("RequireRole and RequireAnyPermission without claims return 401", func(t *testing.T) {
		rec1 := httptest.NewRecorder()
		RequireRole("admin")(okHandler).ServeHTTP(rec1, httptest.NewRequest(http.MethodGet, "/", nil))
		if rec1.Code != http.StatusUnauthorized {
			t.Fatalf("RequireRole without claims status = %d, want 401", rec1.Code)
		}

		rec2 := httptest.NewRecorder()
		RequireAnyPermission(&mockPermChecker{allowed: true}, Permission{Action: "read", Resource: "report"})(okHandler).ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, "/", nil))
		if rec2.Code != http.StatusUnauthorized {
			t.Fatalf("RequireAnyPermission without claims status = %d, want 401", rec2.Code)
		}
	})
}

func TestCanonicalRBACMatrix(t *testing.T) {
	if len(PermissionsForRole("admin")) != 41 {
		t.Fatalf("admin permission count = %d, want 41", len(PermissionsForRole("admin")))
	}
	if len(PermissionsForRole("owner")) != 5 {
		t.Fatalf("owner permission count = %d, want 5", len(PermissionsForRole("owner")))
	}
	if len(PermissionsForRole("reviewer")) != 11 {
		t.Fatalf("reviewer permission count = %d, want 11", len(PermissionsForRole("reviewer")))
	}
	if len(PermissionsForRole("viewer")) != 4 {
		t.Fatalf("viewer permission count = %d, want 4", len(PermissionsForRole("viewer")))
	}
	if len(PermissionsForRole("guest")) != 1 {
		t.Fatalf("guest permission count = %d, want 1", len(PermissionsForRole("guest")))
	}
	if len(PermissionsForRole("unknown")) != 0 {
		t.Fatalf("unknown role permission count = %d, want 0", len(PermissionsForRole("unknown")))
	}

	if !RoleHasAnyPermission("admin", Permission{Action: "manage", Resource: "user"}) {
		t.Fatal("admin must have manage:user")
	}
	if RoleHasAnyPermission("viewer", Permission{Action: "write", Resource: "record"}) {
		t.Fatal("viewer must not have write:record")
	}
	if !RoleHasAnyPermission("owner", Permission{Action: "write", Resource: "record"}) {
		t.Fatal("owner must have write:record")
	}
	if !RoleHasAnyPermission("owner", Permission{Action: "read", Resource: "element"}) {
		t.Fatal("owner must have read:element")
	}
	if RoleHasAnyPermission("owner", Permission{Action: "manage", Resource: "element"},
		Permission{Action: "write", Resource: "element"}) {
		t.Fatal("owner must not change the dictionary")
	}
	if !RoleHasAnyPermission("guest", Permission{Action: "read", Resource: "snapshot"}) {
		t.Fatal("guest must have read:snapshot")
	}
}
