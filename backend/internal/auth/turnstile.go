package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const (
	// DefaultTurnstileVerifyURL is the canonical Cloudflare Turnstile siteverify endpoint.
	DefaultTurnstileVerifyURL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"

	turnstileHTTPTimeout  = 5 * time.Second
	maxTurnstileBodyBytes = 64 * 1024
)

// ErrTurnstileFailed indicates missing, rejected, or unverifiable Turnstile human verification.
var ErrTurnstileFailed = errors.New("human verification failed")

var turnstileSkipWarnOnce sync.Once

// HumanVerifier verifies anti-bot challenge tokens (e.g. Cloudflare Turnstile).
type HumanVerifier interface {
	Verify(ctx context.Context, token, remoteIP string) error
}

// RequireInProduction fails closed when any non-development environment starts without a Turnstile secret key.
func RequireInProduction(env, secret string) error {
	normalizedEnv := strings.ToLower(strings.TrimSpace(env))
	if normalizedEnv != "development" && strings.TrimSpace(secret) == "" {
		if normalizedEnv == "" {
			normalizedEnv = "production"
		}
		return fmt.Errorf("TURNSTILE_SECRET_KEY is required when ENV=%s", normalizedEnv)
	}
	return nil
}

// TurnstileOptions configures TurnstileVerifier.
type TurnstileOptions struct {
	SecretKey  string
	Env        string
	VerifyURL  string
	HTTPClient *http.Client
	Logger     *slog.Logger
}

// TurnstileVerifier validates Cloudflare Turnstile tokens against siteverify.
// When SecretKey is empty in development, verification is skipped after logging a warning;
// in non-development environments or when SecretKey is configured, verification fails closed.
type TurnstileVerifier struct {
	secretKey  string
	env        string
	verifyURL  string
	httpClient *http.Client
}

// NewTurnstileVerifier creates a TurnstileVerifier with a bounded 5s HTTP client timeout.
func NewTurnstileVerifier(secretKey, env string) *TurnstileVerifier {
	return NewTurnstileVerifierWithOptions(TurnstileOptions{
		SecretKey: secretKey,
		Env:       env,
	})
}

// NewTurnstileVerifierWithOptions creates a configurable TurnstileVerifier (useful for tests).
func NewTurnstileVerifierWithOptions(opts TurnstileOptions) *TurnstileVerifier {
	verifyURL := strings.TrimSpace(opts.VerifyURL)
	if verifyURL == "" {
		verifyURL = DefaultTurnstileVerifyURL
	}

	client := opts.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: turnstileHTTPTimeout}
	}

	secret := strings.TrimSpace(opts.SecretKey)
	env := strings.ToLower(strings.TrimSpace(opts.Env))

	if secret == "" && env == "development" {
		if opts.Logger != nil {
			opts.Logger.Warn("TURNSTILE_SECRET_KEY is empty in development environment; skipping human verification", "env", env)
		} else {
			turnstileSkipWarnOnce.Do(func() {
				slog.Default().Warn("TURNSTILE_SECRET_KEY is empty in development environment; skipping human verification", "env", env)
			})
		}
	}

	return &TurnstileVerifier{
		secretKey:  secret,
		env:        env,
		verifyURL:  verifyURL,
		httpClient: client,
	}
}

type turnstileSiteverifyResponse struct {
	Success    bool     `json:"success"`
	ErrorCodes []string `json:"error-codes"`
}

// Verify validates the supplied Turnstile token against Cloudflare's siteverify API.
func (v *TurnstileVerifier) Verify(ctx context.Context, token, remoteIP string) error {
	if v == nil {
		return fmt.Errorf("%w: verifier unavailable", ErrTurnstileFailed)
	}
	if v.secretKey == "" {
		if v.env != "development" {
			return fmt.Errorf("%w: turnstile secret required outside development", ErrTurnstileFailed)
		}
		return nil
	}

	cleanedToken := strings.TrimSpace(token)
	if cleanedToken == "" {
		return fmt.Errorf("%w: missing verification token", ErrTurnstileFailed)
	}

	reqCtx := ctx
	if _, hasDeadline := ctx.Deadline(); !hasDeadline {
		var cancel context.CancelFunc
		reqCtx, cancel = context.WithTimeout(ctx, turnstileHTTPTimeout)
		defer cancel()
	}

	form := url.Values{}
	form.Set("secret", v.secretKey)
	form.Set("response", cleanedToken)
	if ip := strings.TrimSpace(remoteIP); ip != "" {
		form.Set("remoteip", ip)
	}

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, v.verifyURL, strings.NewReader(form.Encode()))
	if err != nil {
		return fmt.Errorf("%w: build verification request", ErrTurnstileFailed)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")

	resp, err := v.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("%w: siteverify request failed", ErrTurnstileFailed)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxTurnstileBodyBytes))
		return fmt.Errorf("%w: unexpected siteverify status %d", ErrTurnstileFailed, resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxTurnstileBodyBytes))
	if err != nil {
		return fmt.Errorf("%w: read siteverify response", ErrTurnstileFailed)
	}

	var parsed turnstileSiteverifyResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return fmt.Errorf("%w: decode siteverify response", ErrTurnstileFailed)
	}
	if !parsed.Success {
		return fmt.Errorf("%w: token rejected", ErrTurnstileFailed)
	}
	return nil
}
