package auth

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

const (
	defaultJWKSTTL         = 5 * time.Minute
	defaultHTTPTimeout     = 5 * time.Second
	jwksMissRefreshBackoff = 5 * time.Second
	maxJWKSBodyBytes       = 512 * 1024
)

var (
	// ErrUnauthorized is returned when a bearer token is missing, invalid, or expired.
	ErrUnauthorized = errors.New("unauthorized")
	// ErrVerifierNotConfigured indicates neither JWT secret nor JWKS URL was provided.
	ErrVerifierNotConfigured = errors.New("jwt verifier not configured")
)

// Claims holds the verified tenant, user, and role identity extracted from a Supabase JWT.
type Claims struct {
	UserID   string `json:"user_id"`
	TenantID string `json:"tenant_id"`
	Role     string `json:"role"`
	Email    string `json:"email,omitempty"`
}

// TokenVerifier validates a raw JWT string and returns verified Claims.
type TokenVerifier interface {
	Verify(ctx context.Context, tokenString string) (Claims, error)
}

// VerifierOptions configures HS256 and/or JWKS-based JWT verification.
type VerifierOptions struct {
	JWTSecret   string
	JWKSURL     string
	SupabaseURL string
	JWKSTTL     time.Duration
	HTTPClient  *http.Client
}

type jwkKey struct {
	Key any
	Alg string
}

// Verifier verifies Supabase JWTs via HS256 secret and/or cached JWKS keys.
type Verifier struct {
	jwtSecret      []byte
	jwksURL        string
	expectedIssuer string
	validMethods   []string
	ttl            time.Duration
	httpClient     *http.Client

	mu              sync.RWMutex
	keys            map[string]jwkKey
	fetchedAt       time.Time
	lastMissRefresh time.Time
	refreshMu       sync.Mutex
}

// NewVerifier constructs a fail-closed JWT verifier.
func NewVerifier(opts VerifierOptions) *Verifier {
	ttl := opts.JWKSTTL
	if ttl <= 0 {
		ttl = defaultJWKSTTL
	}

	client := opts.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: defaultHTTPTimeout}
	}

	var methods []string
	if opts.JWTSecret != "" {
		methods = append(methods, jwt.SigningMethodHS256.Alg())
	}
	if opts.JWKSURL != "" {
		methods = append(methods,
			jwt.SigningMethodES256.Alg(),
			jwt.SigningMethodES384.Alg(),
			jwt.SigningMethodES512.Alg(),
			jwt.SigningMethodRS256.Alg(),
			jwt.SigningMethodRS384.Alg(),
			jwt.SigningMethodRS512.Alg(),
		)
	}

	var expectedIssuer string
	if trimmed := strings.TrimRight(strings.TrimSpace(opts.SupabaseURL), "/"); trimmed != "" {
		expectedIssuer = trimmed + "/auth/v1"
	}

	return &Verifier{
		jwtSecret:      []byte(opts.JWTSecret),
		jwksURL:        strings.TrimSpace(opts.JWKSURL),
		expectedIssuer: expectedIssuer,
		validMethods:   methods,
		ttl:            ttl,
		httpClient:     client,
		keys:           make(map[string]jwkKey),
	}
}

type supabaseJWTClaims struct {
	Email       string         `json:"email"`
	AppMetadata map[string]any `json:"app_metadata"`
	jwt.RegisteredClaims
}

// Verify parses, validates signature/expiry/issuer, and extracts AcadIQ Claims.
func (v *Verifier) Verify(ctx context.Context, tokenString string) (Claims, error) {
	if v == nil || len(v.validMethods) == 0 {
		return Claims{}, fmt.Errorf("%w: %w", ErrUnauthorized, ErrVerifierNotConfigured)
	}
	if strings.TrimSpace(tokenString) == "" {
		return Claims{}, fmt.Errorf("%w: empty token", ErrUnauthorized)
	}

	parserOpts := []jwt.ParserOption{
		jwt.WithValidMethods(v.validMethods),
		jwt.WithExpirationRequired(),
		jwt.WithLeeway(5 * time.Second),
	}
	if v.expectedIssuer != "" {
		parserOpts = append(parserOpts, jwt.WithIssuer(v.expectedIssuer))
	}

	var rawClaims supabaseJWTClaims
	token, err := jwt.ParseWithClaims(tokenString, &rawClaims, func(tok *jwt.Token) (any, error) {
		switch tok.Method.(type) {
		case *jwt.SigningMethodHMAC:
			if len(v.jwtSecret) == 0 {
				return nil, fmt.Errorf("%w: hmac verification disabled", ErrUnauthorized)
			}
			return v.jwtSecret, nil

		case *jwt.SigningMethodECDSA, *jwt.SigningMethodRSA:
			if v.jwksURL == "" {
				return nil, fmt.Errorf("%w: jwks verification disabled", ErrUnauthorized)
			}
			kid, _ := tok.Header["kid"].(string)
			return v.lookupJWK(ctx, kid, tok.Method.Alg())

		default:
			return nil, fmt.Errorf("%w: unsupported signing method %v", ErrUnauthorized, tok.Header["alg"])
		}
	}, parserOpts...)
	if err != nil || token == nil || !token.Valid {
		return Claims{}, fmt.Errorf("%w: invalid or expired token", ErrUnauthorized)
	}

	if !db.IsValidUUID(rawClaims.Subject) {
		return Claims{}, fmt.Errorf("%w: missing or invalid subject uuid", ErrUnauthorized)
	}

	tenantID, _ := rawClaims.AppMetadata["tenant_id"].(string)
	if !db.IsValidUUID(tenantID) {
		return Claims{}, fmt.Errorf("%w: missing or invalid app_metadata.tenant_id", ErrUnauthorized)
	}

	role, _ := rawClaims.AppMetadata["role"].(string)
	if !IsValidRole(role) {
		return Claims{}, fmt.Errorf("%w: missing or invalid app_metadata.role", ErrUnauthorized)
	}

	return Claims{
		UserID:   rawClaims.Subject,
		TenantID: tenantID,
		Role:     role,
		Email:    rawClaims.Email,
	}, nil
}

// IsValidRole checks whether role belongs to public.app_role.
func IsValidRole(role string) bool {
	switch role {
	case "admin", "owner", "reviewer", "viewer", "guest":
		return true
	default:
		return false
	}
}

func (v *Verifier) lookupJWK(ctx context.Context, kid, alg string) (any, error) {
	now := time.Now()

	v.mu.RLock()
	cacheFresh := !v.fetchedAt.IsZero() && now.Sub(v.fetchedAt) < v.ttl
	key, found := v.selectKeyLocked(kid, alg)
	lastMiss := v.lastMissRefresh
	v.mu.RUnlock()

	if cacheFresh && found {
		return key, nil
	}

	// Rate-limit forced refreshes on unknown kid to avoid JWKS amplification DoS.
	if cacheFresh && !found && !lastMiss.IsZero() && now.Sub(lastMiss) < jwksMissRefreshBackoff {
		return nil, fmt.Errorf("%w: unknown signing key id", ErrUnauthorized)
	}

	if err := v.refreshJWKS(ctx, !cacheFresh); err != nil {
		return nil, fmt.Errorf("%w: jwks refresh failed: %v", ErrUnauthorized, err)
	}

	v.mu.RLock()
	key, found = v.selectKeyLocked(kid, alg)
	v.mu.RUnlock()
	if !found {
		return nil, fmt.Errorf("%w: signing key not found", ErrUnauthorized)
	}
	return key, nil
}

func (v *Verifier) selectKeyLocked(kid, alg string) (any, bool) {
	if kid != "" {
		entry, ok := v.keys[kid]
		if !ok {
			return nil, false
		}
		if entry.Alg != "" && entry.Alg != alg {
			return nil, false
		}
		return entry.Key, true
	}
	if len(v.keys) == 1 {
		for _, entry := range v.keys {
			if entry.Alg != "" && entry.Alg != alg {
				return nil, false
			}
			return entry.Key, true
		}
	}
	return nil, false
}

func (v *Verifier) refreshJWKS(ctx context.Context, expired bool) error {
	v.refreshMu.Lock()
	defer v.refreshMu.Unlock()

	now := time.Now()
	v.mu.RLock()
	alreadyFresh := !v.fetchedAt.IsZero() && now.Sub(v.fetchedAt) < v.ttl
	recentMiss := !v.lastMissRefresh.IsZero() && now.Sub(v.lastMissRefresh) < jwksMissRefreshBackoff
	v.mu.RUnlock()

	if alreadyFresh && (expired || recentMiss) {
		return nil
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.jwksURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")

	resp, err := v.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("unexpected jwks status %d", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxJWKSBodyBytes))
	if err != nil {
		return err
	}

	parsed, err := parseJWKS(body)
	if err != nil {
		return err
	}

	v.mu.Lock()
	v.keys = parsed
	v.fetchedAt = time.Now()
	if !expired {
		v.lastMissRefresh = v.fetchedAt
	}
	v.mu.Unlock()
	return nil
}

type jwksDocument struct {
	Keys []jwkRaw `json:"keys"`
}

type jwkRaw struct {
	Kty string `json:"kty"`
	Kid string `json:"kid"`
	Use string `json:"use"`
	Alg string `json:"alg"`
	Crv string `json:"crv"`
	X   string `json:"x"`
	Y   string `json:"y"`
	N   string `json:"n"`
	E   string `json:"e"`
}

func parseJWKS(data []byte) (map[string]jwkKey, error) {
	var doc jwksDocument
	if err := json.Unmarshal(data, &doc); err != nil {
		return nil, fmt.Errorf("decode jwks: %w", err)
	}

	out := make(map[string]jwkKey, len(doc.Keys))
	for _, raw := range doc.Keys {
		if raw.Use != "" && raw.Use != "sig" {
			continue
		}
		pub, err := raw.toPublicKey()
		if err != nil {
			continue
		}
		kid := raw.Kid
		if kid == "" {
			kid = fmt.Sprintf("default-%d", len(out))
		}
		out[kid] = jwkKey{Key: pub, Alg: raw.Alg}
	}
	if len(out) == 0 {
		return nil, errors.New("jwks contained no usable signing keys")
	}
	return out, nil
}

func (k jwkRaw) toPublicKey() (any, error) {
	switch k.Kty {
	case "EC":
		var curve elliptic.Curve
		switch k.Crv {
		case "P-256":
			curve = elliptic.P256()
		case "P-384":
			curve = elliptic.P384()
		case "P-521":
			curve = elliptic.P521()
		default:
			return nil, fmt.Errorf("unsupported EC curve %q", k.Crv)
		}
		xb, err := base64.RawURLEncoding.DecodeString(k.X)
		if err != nil {
			return nil, err
		}
		yb, err := base64.RawURLEncoding.DecodeString(k.Y)
		if err != nil {
			return nil, err
		}
		x := new(big.Int).SetBytes(xb)
		y := new(big.Int).SetBytes(yb)
		if !curve.IsOnCurve(x, y) {
			return nil, errors.New("EC point not on curve")
		}
		return &ecdsa.PublicKey{Curve: curve, X: x, Y: y}, nil

	case "RSA":
		nb, err := base64.RawURLEncoding.DecodeString(k.N)
		if err != nil {
			return nil, err
		}
		eb, err := base64.RawURLEncoding.DecodeString(k.E)
		if err != nil {
			return nil, err
		}
		n := new(big.Int).SetBytes(nb)
		eBig := new(big.Int).SetBytes(eb)
		if !eBig.IsInt64() {
			return nil, errors.New("RSA exponent overflow")
		}
		e := int(eBig.Int64())
		if n.BitLen() < 2048 || e <= 1 {
			return nil, errors.New("invalid RSA key parameters")
		}
		return &rsa.PublicKey{N: n, E: e}, nil

	default:
		return nil, fmt.Errorf("unsupported JWK kty %q", k.Kty)
	}
}
