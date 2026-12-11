package config

import (
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
)

const (
	defaultPort               = "8080"
	defaultEnv                = "production"
	defaultAllowedOrigin      = "http://localhost:3000"
	defaultInstitutionName    = "AcadIQ University"
	defaultAppLoginURL        = "http://localhost:3000/login"
	defaultDBQueryTimeout     = 5 * time.Second
	maxDBQueryTimeout         = 60 * time.Second
	defaultTempPasswordTTL    = 24 * time.Hour
	maxTempPasswordTTL        = 720 * time.Hour
	defaultLoginMaxFailures   = 5
	maxLoginMaxFailures       = 100
	defaultLoginLockoutWindow = 15 * time.Minute
	maxLoginLockoutWindow     = 24 * time.Hour
)

// Config holds validated runtime configuration for the AcadIQ Go backend.
type Config struct {
	Port                   string
	Env                    string
	AllowedOrigins         []string
	InstitutionName        string
	DatabaseURL            string
	SupabaseURL            string
	SupabaseAnonKey        string
	SupabaseJWKSURL        string
	SupabaseJWTSecret      string
	SupabaseServiceRoleKey string
	TurnstileSecretKey     string
	TrustedProxyCIDRs      []*net.IPNet
	ResendAPIKey           string
	ResendFromEmail        string
	AppLoginURL            string
	TempPasswordTTL        time.Duration
	LoginMaxFailures       int
	LoginLockoutWindow     time.Duration
	DBQueryTimeout         time.Duration
}

// Load reads configuration from process environment variables.
func Load() (Config, error) {
	return LoadFrom(os.LookupEnv)
}

// LoadFrom reads and validates configuration using the supplied lookup function.
func LoadFrom(lookup func(string) (string, bool)) (Config, error) {
	port := defaultPort
	if raw, ok := lookup("PORT"); ok && strings.TrimSpace(raw) != "" {
		port = strings.TrimSpace(raw)
	}
	portNum, err := strconv.Atoi(port)
	if err != nil || portNum < 1 || portNum > 65535 {
		return Config{}, fmt.Errorf("invalid PORT %q: must be an integer between 1 and 65535", port)
	}

	env := defaultEnv
	if raw, ok := lookup("ENV"); ok && strings.TrimSpace(raw) != "" {
		env = strings.ToLower(strings.TrimSpace(raw))
	}
	switch env {
	case "development", "staging", "production":
	default:
		return Config{}, fmt.Errorf("invalid ENV %q: must be development, staging, or production", env)
	}

	rawOrigins := defaultAllowedOrigin
	if raw, ok := lookup("ALLOWED_ORIGIN"); ok && strings.TrimSpace(raw) != "" {
		rawOrigins = raw
	}
	allowedOrigins := parseOrigins(rawOrigins)
	if len(allowedOrigins) == 0 {
		return Config{}, fmt.Errorf("invalid ALLOWED_ORIGIN: at least one origin is required")
	}
	if env != "development" {
		for _, o := range allowedOrigins {
			if o == "*" {
				return Config{}, fmt.Errorf("invalid ALLOWED_ORIGIN: wildcard '*' is not allowed when ENV=%s", env)
			}
		}
	}

	queryTimeout := defaultDBQueryTimeout
	if raw, ok := lookup("DB_QUERY_TIMEOUT"); ok && strings.TrimSpace(raw) != "" {
		d, err := time.ParseDuration(strings.TrimSpace(raw))
		if err != nil || d <= 0 || d > maxDBQueryTimeout {
			return Config{}, fmt.Errorf("invalid DB_QUERY_TIMEOUT %q: must be a positive duration <= %s", raw, maxDBQueryTimeout)
		}
		queryTimeout = d
	}

	tempPasswordTTL := defaultTempPasswordTTL
	if raw, ok := lookup("TEMP_PASSWORD_TTL"); ok && strings.TrimSpace(raw) != "" {
		d, err := time.ParseDuration(strings.TrimSpace(raw))
		if err != nil || d <= 0 || d > maxTempPasswordTTL {
			return Config{}, fmt.Errorf("invalid TEMP_PASSWORD_TTL %q: must be a positive duration <= %s", raw, maxTempPasswordTTL)
		}
		tempPasswordTTL = d
	}

	loginMaxFailures := defaultLoginMaxFailures
	if raw, ok := lookup("LOGIN_MAX_FAILURES"); ok && strings.TrimSpace(raw) != "" {
		n, err := strconv.Atoi(strings.TrimSpace(raw))
		if err != nil || n < 1 || n > maxLoginMaxFailures {
			return Config{}, fmt.Errorf("invalid LOGIN_MAX_FAILURES %q: must be an integer between 1 and %d", raw, maxLoginMaxFailures)
		}
		loginMaxFailures = n
	}

	loginLockoutWindow := defaultLoginLockoutWindow
	if raw, ok := lookup("LOGIN_LOCKOUT_WINDOW"); ok && strings.TrimSpace(raw) != "" {
		d, err := time.ParseDuration(strings.TrimSpace(raw))
		if err != nil || d <= 0 || d > maxLoginLockoutWindow {
			return Config{}, fmt.Errorf("invalid LOGIN_LOCKOUT_WINDOW %q: must be a positive duration <= %s", raw, maxLoginLockoutWindow)
		}
		loginLockoutWindow = d
	}

	rawTrustedCIDRs, _ := lookup("TRUSTED_PROXY_CIDRS")
	trustedCIDRs, err := auth.ParseTrustedProxyCIDRs(rawTrustedCIDRs)
	if err != nil {
		return Config{}, fmt.Errorf("invalid TRUSTED_PROXY_CIDRS: %w", err)
	}

	dbURL, _ := lookup("DATABASE_URL")
	institutionName, _ := lookup("INSTITUTION_NAME")
	supabaseURL, _ := lookup("SUPABASE_URL")
	anonKey, _ := lookup("SUPABASE_ANON_KEY")
	jwksURL, _ := lookup("SUPABASE_JWKS_URL")
	jwtSecret, _ := lookup("SUPABASE_JWT_SECRET")
	serviceRoleKey, _ := lookup("SUPABASE_SERVICE_ROLE_KEY")
	turnstileSecret, _ := lookup("TURNSTILE_SECRET_KEY")
	resendAPIKey, _ := lookup("RESEND_API_KEY")
	resendFromEmail, _ := lookup("RESEND_FROM_EMAIL")
	appLoginURL, _ := lookup("APP_LOGIN_URL")

	if err := auth.RequireInProduction(env, turnstileSecret); err != nil {
		return Config{}, err
	}

	cleanedLoginURL := strings.TrimSpace(appLoginURL)
	if cleanedLoginURL == "" {
		cleanedLoginURL = defaultAppLoginURL
	}

	cleanedInstitutionName := strings.TrimSpace(institutionName)
	if cleanedInstitutionName == "" {
		cleanedInstitutionName = defaultInstitutionName
	}

	return Config{
		Port:                   port,
		Env:                    env,
		AllowedOrigins:         allowedOrigins,
		InstitutionName:        cleanedInstitutionName,
		DatabaseURL:            strings.TrimSpace(dbURL),
		SupabaseURL:            strings.TrimRight(strings.TrimSpace(supabaseURL), "/"),
		SupabaseAnonKey:        strings.TrimSpace(anonKey),
		SupabaseJWKSURL:        strings.TrimSpace(jwksURL),
		SupabaseJWTSecret:      jwtSecret,
		SupabaseServiceRoleKey: strings.TrimSpace(serviceRoleKey),
		TurnstileSecretKey:     strings.TrimSpace(turnstileSecret),
		TrustedProxyCIDRs:      trustedCIDRs,
		ResendAPIKey:           strings.TrimSpace(resendAPIKey),
		ResendFromEmail:        strings.TrimSpace(resendFromEmail),
		AppLoginURL:            cleanedLoginURL,
		TempPasswordTTL:        tempPasswordTTL,
		LoginMaxFailures:       loginMaxFailures,
		LoginLockoutWindow:     loginLockoutWindow,
		DBQueryTimeout:         queryTimeout,
	}, nil
}

func parseOrigins(raw string) []string {
	parts := strings.Split(raw, ",")
	origins := make([]string, 0, len(parts))
	for _, part := range parts {
		trimmed := strings.TrimRight(strings.TrimSpace(part), "/")
		if trimmed != "" {
			origins = append(origins, trimmed)
		}
	}
	return origins
}
