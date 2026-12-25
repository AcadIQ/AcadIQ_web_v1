package mailer

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	texttemplate "text/template"
	"time"
)

const (
	// DefaultResendEndpoint is the canonical Resend transactional email API endpoint.
	DefaultResendEndpoint = "https://api.resend.com/emails"

	inviteEmailSubject = "Your AcadIQ access is ready"
	resetEmailSubject  = "Reset your AcadIQ password"
	resendHTTPTimeout  = 5 * time.Second
	maxResendBodyBytes = 64 * 1024
	expiryTimeFmt      = "2006-01-02 15:04 UTC"
)

var (
	inviteHTMLTemplate = template.Must(template.New("invite_html").Parse(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Your AcadIQ access is ready</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #111827; line-height: 1.5; max-width: 600px; margin: 0 auto; padding: 24px;">
  <p>{{if .FullName}}Hello {{.FullName}},{{else}}Hello,{{end}}</p>
  <p>Your AcadIQ account for <strong>{{.InstitutionName}}</strong> is ready.</p>
  <p>Sign in using the details below:</p>
  <ul>
    <li><strong>Login URL:</strong> <a href="{{.LoginURL}}">{{.LoginURL}}</a></li>
    <li><strong>Email:</strong> {{.ToEmail}}</li>
  </ul>
  <p><strong>One-time password:</strong></p>
  <pre style="background: #f3f4f6; padding: 12px 16px; border-radius: 6px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 14px;"><code>{{.TempPassword}}</code></pre>
  <p>This one-time password is valid for 24 hours (expires <strong>{{.ExpiresAtUTC}}</strong>).</p>
  <p>You will be asked to create a new password at first sign-in.</p>
  <p style="color: #4b5563; font-size: 13px;">If you did not expect this email, ignore it and contact your administrator.</p>
</body>
</html>
`))

	inviteTextTemplate = texttemplate.Must(texttemplate.New("invite_text").Parse(`{{if .FullName}}Hello {{.FullName}},{{else}}Hello,{{end}}

Your AcadIQ account for {{.InstitutionName}} is ready.

Sign in using the details below:
- Login URL: {{.LoginURL}}
- Email: {{.ToEmail}}
- One-time password: {{.TempPassword}}

This one-time password is valid for 24 hours (expires {{.ExpiresAtUTC}}).
You will be asked to create a new password at first sign-in.

If you did not expect this email, ignore it and contact your administrator.
`))

	resetHTMLTemplate = template.Must(template.New("reset_html").Parse(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Reset your AcadIQ password</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #111827; line-height: 1.5; max-width: 600px; margin: 0 auto; padding: 24px;">
  <p>{{if .FullName}}Hello {{.FullName}},{{else}}Hello,{{end}}</p>
  <p>We received a request to reset the password of your AcadIQ account{{if .InstitutionName}} for <strong>{{.InstitutionName}}</strong>{{end}}.</p>
  <p><a href="{{.ResetURL}}">Choose a new password</a></p>
  <p>The link works once and expires at <strong>{{.ExpiresAtUTC}}</strong>.</p>
  <p style="color: #4b5563; font-size: 13px;">If you did not ask for this, ignore this email. Your password stays the same.</p>
</body>
</html>
`))

	resetTextTemplate = texttemplate.Must(texttemplate.New("reset_text").Parse(`{{if .FullName}}Hello {{.FullName}},{{else}}Hello,{{end}}

We received a request to reset the password of your AcadIQ account{{if .InstitutionName}} for {{.InstitutionName}}{{end}}.

Choose a new password:
{{.ResetURL}}

The link works once and expires at {{.ExpiresAtUTC}}.

If you did not ask for this, ignore this email. Your password stays the same.
`))
)

// DeliveryError describes an upstream delivery failure without exposing response bodies, API keys, or passwords.
type DeliveryError struct {
	StatusCode int
	Reason     string
}

// Error returns a redacted static description of the delivery failure.
func (e *DeliveryError) Error() string {
	if e == nil {
		return ErrEmailDeliveryFailed.Error()
	}
	if e.StatusCode > 0 {
		return fmt.Sprintf("resend delivery failed: status %d", e.StatusCode)
	}
	if e.Reason != "" {
		return fmt.Sprintf("resend delivery failed: %s", e.Reason)
	}
	return "resend delivery failed"
}

// DeliveryReason is a short fixed phrase saying why delivery failed, safe to show an admin.
func (e *DeliveryError) DeliveryReason() string {
	if e == nil {
		return ""
	}
	if e.StatusCode > 0 {
		return fmt.Sprintf("resend: status %d", e.StatusCode)
	}
	return e.Reason
}

// Unwrap allows matching against ErrEmailDeliveryFailed via errors.Is.
func (e *DeliveryError) Unwrap() error {
	return ErrEmailDeliveryFailed
}

// ResendOptions configures a ResendMailer instance.
type ResendOptions struct {
	APIKey     string
	FromEmail  string
	Endpoint   string
	HTTPClient *http.Client
}

// ResendMailer delivers account emails via the Resend HTTP API with zero retries and bounded timeouts.
type ResendMailer struct {
	apiKey     string
	fromEmail  string
	endpoint   string
	httpClient *http.Client
	// gmail, when set, delivers instead of the Resend API.
	gmail *gmailSender
}

// NewResendMailer creates a ResendMailer targeting DefaultResendEndpoint with a 5s HTTP timeout.
func NewResendMailer(apiKey, fromEmail string) *ResendMailer {
	return NewResendMailerWithOptions(ResendOptions{
		APIKey:    apiKey,
		FromEmail: fromEmail,
	})
}

// NewResendMailerWithOptions creates a ResendMailer from explicit options (useful for tests).
func NewResendMailerWithOptions(opts ResendOptions) *ResendMailer {
	endpoint := strings.TrimSpace(opts.Endpoint)
	if endpoint == "" {
		endpoint = DefaultResendEndpoint
	}

	client := opts.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: resendHTTPTimeout}
	}

	return &ResendMailer{
		apiKey:     strings.TrimSpace(opts.APIKey),
		fromEmail:  strings.TrimSpace(opts.FromEmail),
		endpoint:   endpoint,
		httpClient: client,
	}
}

type inviteTemplateData struct {
	FullName        string
	InstitutionName string
	LoginURL        string
	ToEmail         string
	TempPassword    string
	ExpiresAtUTC    string
}

type resetTemplateData struct {
	FullName        string
	InstitutionName string
	ResetURL        string
	ExpiresAtUTC    string
}

type resendEmailRequest struct {
	From    string   `json:"from"`
	To      []string `json:"to"`
	Subject string   `json:"subject"`
	HTML    string   `json:"html"`
	Text    string   `json:"text"`
}

// SendInvite sends an onboarding invitation email via Resend without retries.
func (m *ResendMailer) SendInvite(ctx context.Context, msg InviteEmail) error {
	if m == nil || m.apiKey == "" || m.fromEmail == "" {
		return fmt.Errorf("%w: mailer not configured", ErrMailerUnavailable)
	}

	userID := strings.TrimSpace(msg.UserID)
	toEmail := strings.TrimSpace(msg.ToEmail)
	loginURL := strings.TrimSpace(msg.LoginURL)
	if userID == "" || msg.InviteSeq < 1 || toEmail == "" || strings.TrimSpace(msg.TempPassword) == "" || loginURL == "" {
		return fmt.Errorf("%w: missing required invite fields", ErrMailerUnavailable)
	}
	if hasControlChars(m.fromEmail) || hasControlChars(toEmail) || hasControlChars(userID) {
		return fmt.Errorf("%w: invalid control characters in invite fields", ErrMailerUnavailable)
	}
	if !isValidHTTPURL(loginURL) {
		return fmt.Errorf("%w: invalid login URL", ErrMailerUnavailable)
	}

	data := inviteTemplateData{
		FullName:        singleLine(msg.FullName),
		InstitutionName: singleLine(msg.InstitutionName),
		LoginURL:        loginURL,
		ToEmail:         toEmail,
		TempPassword:    msg.TempPassword,
		ExpiresAtUTC:    msg.ExpiresAt.UTC().Format(expiryTimeFmt),
	}

	return m.deliver(ctx, toEmail, inviteEmailSubject, IdempotencyKey(userID, msg.InviteSeq), inviteHTMLTemplate, inviteTextTemplate, data)
}

// SendPasswordReset sends a password reset email via Resend without retries.
func (m *ResendMailer) SendPasswordReset(ctx context.Context, msg PasswordResetEmail) error {
	if m == nil || m.apiKey == "" || m.fromEmail == "" {
		return fmt.Errorf("%w: mailer not configured", ErrMailerUnavailable)
	}

	toEmail := strings.TrimSpace(msg.ToEmail)
	resetURL := strings.TrimSpace(msg.ResetURL)
	idempotencyKey := strings.TrimSpace(msg.IdempotencyKey)
	if toEmail == "" || resetURL == "" || idempotencyKey == "" || msg.ExpiresAt.IsZero() {
		return fmt.Errorf("%w: missing required password reset fields", ErrMailerUnavailable)
	}
	if hasControlChars(m.fromEmail) || hasControlChars(toEmail) || hasControlChars(idempotencyKey) {
		return fmt.Errorf("%w: invalid control characters in password reset fields", ErrMailerUnavailable)
	}
	if !isValidHTTPURL(resetURL) {
		return fmt.Errorf("%w: invalid reset URL", ErrMailerUnavailable)
	}

	return m.deliver(ctx, toEmail, resetEmailSubject, idempotencyKey, resetHTMLTemplate, resetTextTemplate, resetTemplateData{
		FullName:        singleLine(msg.FullName),
		InstitutionName: singleLine(msg.InstitutionName),
		ResetURL:        resetURL,
		ExpiresAtUTC:    msg.ExpiresAt.UTC().Format(expiryTimeFmt),
	})
}

// deliver renders both bodies and posts one email with a bounded timeout. Its errors never
// contain message content, API keys or upstream response text.
func (m *ResendMailer) deliver(ctx context.Context, toEmail, subject, idempotencyKey string, htmlTmpl *template.Template, textTmpl *texttemplate.Template, data any) error {
	var htmlBuf bytes.Buffer
	if err := htmlTmpl.Execute(&htmlBuf, data); err != nil {
		return fmt.Errorf("%w: render html template", ErrEmailDeliveryFailed)
	}

	var textBuf bytes.Buffer
	if err := textTmpl.Execute(&textBuf, data); err != nil {
		return fmt.Errorf("%w: render text template", ErrEmailDeliveryFailed)
	}

	if m.gmail != nil {
		return m.gmail.send(ctx, toEmail, subject, htmlBuf.String(), textBuf.String())
	}

	payload, err := json.Marshal(resendEmailRequest{
		From:    m.fromEmail,
		To:      []string{toEmail},
		Subject: subject,
		HTML:    htmlBuf.String(),
		Text:    textBuf.String(),
	})
	if err != nil {
		return fmt.Errorf("%w: marshal request", ErrEmailDeliveryFailed)
	}

	if ctx == nil {
		ctx = context.Background()
	}
	reqCtx := ctx
	if deadline, hasDeadline := ctx.Deadline(); !hasDeadline || time.Until(deadline) > resendHTTPTimeout {
		var cancel context.CancelFunc
		reqCtx, cancel = context.WithTimeout(ctx, resendHTTPTimeout)
		defer cancel()
	}

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, m.endpoint, bytes.NewReader(payload))
	if err != nil {
		return &DeliveryError{Reason: "build request"}
	}
	req.Header.Set("Authorization", "Bearer "+m.apiKey)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", idempotencyKey)

	resp, err := m.httpClient.Do(req)
	if err != nil {
		return classifyTransportError(err)
	}
	defer resp.Body.Close()

	// Drain bounded body without retaining or surfacing upstream response text.
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxResendBodyBytes))

	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return &DeliveryError{StatusCode: resp.StatusCode}
	}

	return nil
}

func classifyTransportError(err error) error {
	if errors.Is(err, context.DeadlineExceeded) {
		return &DeliveryError{Reason: "request timed out"}
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return &DeliveryError{Reason: "request timed out"}
	}
	if errors.Is(err, context.Canceled) {
		return &DeliveryError{Reason: "request canceled"}
	}
	return &DeliveryError{Reason: "request failed"}
}

func isValidHTTPURL(raw string) bool {
	if hasControlChars(raw) {
		return false
	}
	if !strings.HasPrefix(raw, "http://") && !strings.HasPrefix(raw, "https://") {
		return false
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return false
	}
	return (parsed.Scheme == "http" || parsed.Scheme == "https") && parsed.Host != ""
}

// singleLine collapses all whitespace so that a name cannot add lines to the plain-text body.
func singleLine(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

func hasControlChars(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 0x20 || s[i] == 0x7f {
			return true
		}
	}
	return false
}
