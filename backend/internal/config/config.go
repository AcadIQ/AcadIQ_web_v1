package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

const (
	defaultPort           = "8080"
	defaultEnv            = "production"
	defaultAllowedOrigin  = "http://localhost:3000"
	defaultDBQueryTimeout = 5 * time.Second
	maxDBQueryTimeout     = 60 * time.Second
)

// Config holds validated runtime configuration for the AcadIQ Go backend.
type Config struct {
	Port                   string
	Env                    string
	AllowedOrigins         []string
	DatabaseURL            string
	SupabaseURL            string
	SupabaseJWKSURL        string
	SupabaseJWTSecret      string
	SupabaseServiceRoleKey string
	TurnstileSecretKey     string
	AdminProvisionSecret   string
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

	queryTimeout := defaultDBQueryTimeout
	if raw, ok := lookup("DB_QUERY_TIMEOUT"); ok && strings.TrimSpace(raw) != "" {
		d, err := time.ParseDuration(strings.TrimSpace(raw))
		if err != nil || d <= 0 || d > maxDBQueryTimeout {
			return Config{}, fmt.Errorf("invalid DB_QUERY_TIMEOUT %q: must be a positive duration <= %s", raw, maxDBQueryTimeout)
		}
		queryTimeout = d
	}

	dbURL, _ := lookup("DATABASE_URL")
	supabaseURL, _ := lookup("SUPABASE_URL")
	jwksURL, _ := lookup("SUPABASE_JWKS_URL")
	jwtSecret, _ := lookup("SUPABASE_JWT_SECRET")
	serviceRoleKey, _ := lookup("SUPABASE_SERVICE_ROLE_KEY")
	turnstileSecret, _ := lookup("TURNSTILE_SECRET_KEY")
	adminProvisionSecret, _ := lookup("ADMIN_PROVISION_SECRET")

	return Config{
		Port:                   port,
		Env:                    env,
		AllowedOrigins:         allowedOrigins,
		DatabaseURL:            strings.TrimSpace(dbURL),
		SupabaseURL:            strings.TrimRight(strings.TrimSpace(supabaseURL), "/"),
		SupabaseJWKSURL:        strings.TrimSpace(jwksURL),
		SupabaseJWTSecret:      jwtSecret,
		SupabaseServiceRoleKey: strings.TrimSpace(serviceRoleKey),
		TurnstileSecretKey:     strings.TrimSpace(turnstileSecret),
		AdminProvisionSecret:   strings.TrimSpace(adminProvisionSecret),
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
