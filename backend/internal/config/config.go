package config

import (
	"bufio"
	"fmt"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
)

const (
	defaultPort               = "8080"
	defaultEnv                = "production"
	defaultAllowedOrigin      = "http://localhost:3000"
	defaultInstitutionName    = "AcadIQ University"
	defaultReportingCycle     = "AY 2025-26"
	maxReportingCycleLength   = 40
	defaultAppLoginURL        = "http://localhost:3000/login"
	defaultDBQueryTimeout     = 5 * time.Second
	maxDBQueryTimeout         = 60 * time.Second
	defaultTempPasswordTTL    = 24 * time.Hour
	maxTempPasswordTTL        = 720 * time.Hour
	defaultLoginMaxFailures   = 10
	maxLoginMaxFailures       = 100
	defaultLoginMaxFailuresIP = 50
	maxLoginMaxFailuresIP     = 10000
	defaultLoginLockoutWindow = 10 * time.Minute
	maxLoginLockoutWindow     = 24 * time.Hour
)

// Config holds validated runtime configuration for the AcadIQ Go backend.
type Config struct {
	Port                   string
	Env                    string
	AllowedOrigins         []string
	InstitutionName        string
	ReportingCycle         string
	DatabaseURL            string
	SupabaseURL            string
	SupabaseAnonKey        string
	SupabaseJWKSURL        string
	SupabaseJWTSecret      string
	SupabaseServiceRoleKey string
	TrustedProxyCIDRs      []*net.IPNet
	ResendAPIKey           string
	ResendFromEmail        string
	// GmailUser and GmailAppPassword, when both set, send email through Gmail instead.
	GmailUser          string
	GmailAppPassword   string
	AppLoginURL        string
	TempPasswordTTL    time.Duration
	LoginMaxFailures   int
	LoginMaxFailuresIP int
	AppResetURL        string
	LoginLockoutWindow time.Duration
	DBQueryTimeout     time.Duration
	// OnVercel is true when Vercel runs the server (it sets VERCEL=1 itself).
	OnVercel bool
}

// Load reads configuration from process environment variables, falling back to a local
// `.env` file when present (process environment variables always take precedence).
func Load() (Config, error) {
	fileEnv := loadDotEnvFiles(".env", "backend/.env")
	return LoadFrom(func(key string) (string, bool) {
		if v, ok := os.LookupEnv(key); ok {
			return v, true
		}
		v, ok := fileEnv[key]
		return v, ok
	})
}

func loadDotEnvFiles(paths ...string) map[string]string {
	merged := make(map[string]string)
	for _, p := range paths {
		parsed, err := parseDotEnvFile(p)
		if err != nil {
			continue
		}
		for k, v := range parsed {
			if _, exists := merged[k]; !exists {
				merged[k] = v
			}
		}
	}
	return merged
}

func parseDotEnvFile(path string) (map[string]string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	values := make(map[string]string)
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if strings.HasPrefix(line, "export ") {
			line = strings.TrimSpace(strings.TrimPrefix(line, "export "))
		}
		eqIdx := strings.IndexByte(line, '=')
		if eqIdx <= 0 {
			continue
		}
		key := strings.TrimSpace(line[:eqIdx])
		if key == "" {
			continue
		}
		val := strings.TrimSpace(line[eqIdx+1:])
		if len(val) >= 2 && ((val[0] == '"' && val[len(val)-1] == '"') || (val[0] == '\'' && val[len(val)-1] == '\'')) {
			val = val[1 : len(val)-1]
		}
		values[key] = val
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	return values, nil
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

	loginMaxFailuresIP := max(defaultLoginMaxFailuresIP, loginMaxFailures)
	if raw, ok := lookup("LOGIN_MAX_FAILURES_IP"); ok && strings.TrimSpace(raw) != "" {
		n, err := strconv.Atoi(strings.TrimSpace(raw))
		if err != nil || n < 1 || n > maxLoginMaxFailuresIP {
			return Config{}, fmt.Errorf("invalid LOGIN_MAX_FAILURES_IP %q: must be an integer between 1 and %d", raw, maxLoginMaxFailuresIP)
		}
		loginMaxFailuresIP = n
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

	vercel, _ := lookup("VERCEL")
	gmailUser, _ := lookup("GMAIL_USER")
	gmailAppPassword, _ := lookup("GMAIL_APP_PASSWORD")
	dbURL, _ := lookup("DATABASE_URL")
	institutionName, _ := lookup("INSTITUTION_NAME")
	supabaseURL, _ := lookup("SUPABASE_URL")
	anonKey, _ := lookup("SUPABASE_ANON_KEY")
	jwksURL, _ := lookup("SUPABASE_JWKS_URL")
	jwtSecret, _ := lookup("SUPABASE_JWT_SECRET")
	serviceRoleKey, _ := lookup("SUPABASE_SERVICE_ROLE_KEY")
	resendAPIKey, _ := lookup("RESEND_API_KEY")
	resendFromEmail, _ := lookup("RESEND_FROM_EMAIL")
	appLoginURL, _ := lookup("APP_LOGIN_URL")

	// The sign-in page is on the frontend, so its address follows from ALLOWED_ORIGIN.
	cleanedLoginURL := strings.TrimSpace(appLoginURL)
	if cleanedLoginURL == "" {
		cleanedLoginURL = defaultAppLoginURL
		if allowedOrigins[0] != "*" {
			cleanedLoginURL = allowedOrigins[0] + "/login"
		}
	}

	cleanedSupabaseURL := strings.TrimRight(strings.TrimSpace(supabaseURL), "/")
	cleanedJWKSURL := strings.TrimSpace(jwksURL)
	if cleanedJWKSURL == "" && cleanedSupabaseURL != "" {
		cleanedJWKSURL = cleanedSupabaseURL + "/auth/v1/.well-known/jwks.json"
	}

	rawResetURL, _ := lookup("APP_RESET_URL")
	resetURL, err := resolveResetURL(strings.TrimSpace(rawResetURL), cleanedLoginURL)
	if err != nil {
		return Config{}, err
	}

	if env != "development" {
		for name, link := range map[string]string{"APP_LOGIN_URL": cleanedLoginURL, "APP_RESET_URL": resetURL} {
			if !strings.HasPrefix(link, "https://") {
				return Config{}, fmt.Errorf("invalid %s: emailed links must use https when ENV=%s", name, env)
			}
		}
	}

	cleanedInstitutionName := strings.TrimSpace(institutionName)
	if cleanedInstitutionName == "" {
		cleanedInstitutionName = defaultInstitutionName
	}

	rawCycle, _ := lookup("REPORTING_CYCLE")
	reportingCycle := strings.TrimSpace(rawCycle)
	if reportingCycle == "" {
		reportingCycle = defaultReportingCycle
	}
	if utf8.RuneCountInString(reportingCycle) > maxReportingCycleLength {
		return Config{}, fmt.Errorf("invalid REPORTING_CYCLE: must be at most %d characters", maxReportingCycleLength)
	}

	return Config{
		Port:                   port,
		Env:                    env,
		AllowedOrigins:         allowedOrigins,
		InstitutionName:        cleanedInstitutionName,
		ReportingCycle:         reportingCycle,
		DatabaseURL:            strings.TrimSpace(dbURL),
		SupabaseURL:            cleanedSupabaseURL,
		SupabaseAnonKey:        strings.TrimSpace(anonKey),
		SupabaseJWKSURL:        cleanedJWKSURL,
		SupabaseJWTSecret:      jwtSecret,
		SupabaseServiceRoleKey: strings.TrimSpace(serviceRoleKey),
		TrustedProxyCIDRs:      trustedCIDRs,
		ResendAPIKey:           strings.TrimSpace(resendAPIKey),
		ResendFromEmail:        strings.TrimSpace(resendFromEmail),
		GmailUser:              strings.TrimSpace(gmailUser),
		GmailAppPassword:       strings.TrimSpace(gmailAppPassword),
		AppLoginURL:            cleanedLoginURL,
		TempPasswordTTL:        tempPasswordTTL,
		LoginMaxFailures:       loginMaxFailures,
		LoginMaxFailuresIP:     loginMaxFailuresIP,
		AppResetURL:            resetURL,
		LoginLockoutWindow:     loginLockoutWindow,
		DBQueryTimeout:         queryTimeout,
		OnVercel:               strings.TrimSpace(vercel) == "1",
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

// resolveResetURL returns the password reset page address. Unless it is set explicitly,
// it is the reset page on the same site as the login page.
func resolveResetURL(explicit, loginURL string) (string, error) {
	if explicit != "" {
		u, err := url.Parse(explicit)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return "", fmt.Errorf("invalid APP_RESET_URL: must be an absolute http(s) URL")
		}
		return explicit, nil
	}
	u, err := url.Parse(loginURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", fmt.Errorf("invalid APP_LOGIN_URL: must be an absolute http(s) URL")
	}
	return u.Scheme + "://" + u.Host + "/auth/reset-password", nil
}
