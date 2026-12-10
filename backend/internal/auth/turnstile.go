package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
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

// HumanVerifier verifies anti-bot challenge tokens (e.g. Cloudflare Turnstile).
type HumanVerifier interface {
	Verify(ctx context.Context, token, remoteIP string) error
}

// TurnstileOptions configures TurnstileVerifier.
type TurnstileOptions struct {
	SecretKey  string
	Env        string
	VerifyURL  string
	HTTPClient *http.Client
}

// TurnstileVerifier validates Cloudflare Turnstile tokens against siteverify.
// When SecretKey is empty, verification is skipped cleanly; when configured,
// verification fails closed on missing, invalid, or unreachable tokens.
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

	return &TurnstileVerifier{
		secretKey:  strings.TrimSpace(opts.SecretKey),
		env:        strings.ToLower(strings.TrimSpace(opts.Env)),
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
		return fmt.Errorf("%w: build verification request: %v", ErrTurnstileFailed, err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")

	resp, err := v.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("%w: siteverify request failed: %v", ErrTurnstileFailed, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%w: unexpected siteverify status %d", ErrTurnstileFailed, resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxTurnstileBodyBytes))
	if err != nil {
		return fmt.Errorf("%w: read siteverify response: %v", ErrTurnstileFailed, err)
	}

	var parsed turnstileSiteverifyResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return fmt.Errorf("%w: decode siteverify response: %v", ErrTurnstileFailed, err)
	}
	if !parsed.Success {
		return fmt.Errorf("%w: token rejected (%v)", ErrTurnstileFailed, parsed.ErrorCodes)
	}
	return nil
}
