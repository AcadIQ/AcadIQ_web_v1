package main

import (
	"errors"
	"fmt"
	"io"
	"net/mail"
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"
)

var usernamePattern = regexp.MustCompile(`^[a-z0-9_.-]{3,32}$`)

// BootstrapConfig holds validated process environment inputs for bootstrap-admin.
type BootstrapConfig struct {
	DatabaseURL            string
	SupabaseURL            string
	SupabaseServiceRoleKey string
	AdminEmail             string
	AdminPassword          string
	AdminFullName          string
	AdminUsername          string
	ResetPassword          bool
}

// LoadConfig reads and validates configuration exclusively from getenv.
// It never loads .env files and never echoes secrets in errors or warnings.
func LoadConfig(getenv func(string) string, stderr io.Writer, resetPassword bool) (BootstrapConfig, error) {
	if getenv == nil {
		return BootstrapConfig{}, errors.New("getenv function is required")
	}

	databaseURL := strings.TrimSpace(getenv("DATABASE_URL"))
	if databaseURL == "" {
		return BootstrapConfig{}, errors.New("DATABASE_URL is required")
	}

	supabaseURL, err := validateSupabaseURL(getenv("SUPABASE_URL"))
	if err != nil {
		return BootstrapConfig{}, err
	}

	serviceRoleKey := strings.TrimSpace(getenv("SUPABASE_SERVICE_ROLE_KEY"))
	if serviceRoleKey == "" {
		return BootstrapConfig{}, errors.New("SUPABASE_SERVICE_ROLE_KEY is required")
	}

	email, err := validateAdminEmail(getenv("BOOTSTRAP_ADMIN_EMAIL"))
	if err != nil {
		return BootstrapConfig{}, err
	}

	password := getenv("BOOTSTRAP_ADMIN_PASSWORD")
	if err := validateAdminPassword(password, stderr); err != nil {
		return BootstrapConfig{}, err
	}

	fullName, err := validateAdminFullName(getenv("BOOTSTRAP_ADMIN_FULL_NAME"))
	if err != nil {
		return BootstrapConfig{}, err
	}

	username, err := validateAdminUsername(getenv("BOOTSTRAP_ADMIN_USERNAME"))
	if err != nil {
		return BootstrapConfig{}, err
	}

	return BootstrapConfig{
		DatabaseURL:            databaseURL,
		SupabaseURL:            supabaseURL,
		SupabaseServiceRoleKey: serviceRoleKey,
		AdminEmail:             email,
		AdminPassword:          password,
		AdminFullName:          fullName,
		AdminUsername:          username,
		ResetPassword:          resetPassword,
	}, nil
}

func validateSupabaseURL(raw string) (string, error) {
	cleaned := strings.TrimRight(strings.TrimSpace(raw), "/")
	if cleaned == "" {
		return "", errors.New("SUPABASE_URL is required")
	}
	parsed, err := url.Parse(cleaned)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", errors.New("SUPABASE_URL must be a valid http or https URL")
	}
	return cleaned, nil
}

func validateAdminEmail(raw string) (string, error) {
	cleaned := strings.ToLower(strings.TrimSpace(raw))
	if cleaned == "" {
		return "", errors.New("BOOTSTRAP_ADMIN_EMAIL is required")
	}
	if len(cleaned) > 254 {
		return "", errors.New("BOOTSTRAP_ADMIN_EMAIL must be at most 254 characters")
	}
	if hasControlOrWhitespace(cleaned) {
		return "", errors.New("BOOTSTRAP_ADMIN_EMAIL contains invalid characters")
	}
	addr, err := mail.ParseAddress(cleaned)
	if err != nil || !strings.EqualFold(addr.Address, cleaned) {
		return "", errors.New("BOOTSTRAP_ADMIN_EMAIL must be a valid email address")
	}
	atIdx := strings.IndexByte(cleaned, '@')
	if atIdx <= 0 || atIdx == len(cleaned)-1 {
		return "", errors.New("BOOTSTRAP_ADMIN_EMAIL must be a valid email address")
	}
	domain := cleaned[atIdx+1:]
	if !strings.Contains(domain, ".") || strings.HasPrefix(domain, ".") || strings.HasSuffix(domain, ".") {
		return "", errors.New("BOOTSTRAP_ADMIN_EMAIL must have a valid email domain")
	}
	return cleaned, nil
}

func validateAdminPassword(password string, stderr io.Writer) error {
	if password == "" {
		return errors.New("BOOTSTRAP_ADMIN_PASSWORD is required")
	}
	if hasControlChar(password) {
		return errors.New("BOOTSTRAP_ADMIN_PASSWORD contains invalid control characters")
	}
	runeLen := utf8.RuneCountInString(password)
	if runeLen < 8 {
		return errors.New("BOOTSTRAP_ADMIN_PASSWORD must be at least 8 characters")
	}
	if runeLen < 12 && stderr != nil {
		fmt.Fprintln(stderr, "WARN: BOOTSTRAP_ADMIN_PASSWORD is shorter than 12 characters; rotate it after bootstrap")
	}
	return nil
}

func validateAdminFullName(raw string) (string, error) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return "", errors.New("BOOTSTRAP_ADMIN_FULL_NAME is required")
	}
	if hasControlChar(cleaned) {
		return "", errors.New("BOOTSTRAP_ADMIN_FULL_NAME contains invalid control characters")
	}
	runeLen := utf8.RuneCountInString(cleaned)
	if runeLen < 2 || runeLen > 120 {
		return "", errors.New("BOOTSTRAP_ADMIN_FULL_NAME must be between 2 and 120 characters")
	}
	return cleaned, nil
}

func validateAdminUsername(raw string) (string, error) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return "", nil
	}
	if !usernamePattern.MatchString(cleaned) {
		return "", errors.New("BOOTSTRAP_ADMIN_USERNAME must match ^[a-z0-9_.-]{3,32}$")
	}
	return cleaned, nil
}

func hasControlOrWhitespace(s string) bool {
	for i := 0; i < len(s); i++ {
		b := s[i]
		if b <= 0x20 || b == 0x7f {
			return true
		}
	}
	return false
}

func hasControlChar(s string) bool {
	for i := 0; i < len(s); i++ {
		b := s[i]
		if b < 0x20 || b == 0x7f {
			return true
		}
	}
	return false
}
