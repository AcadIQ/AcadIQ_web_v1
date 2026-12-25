package config

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func mapLookup(values map[string]string) func(string) (string, bool) {
	return func(key string) (string, bool) {
		v, ok := values[key]
		return v, ok
	}
}

func TestLoadFromDefaults(t *testing.T) {
	cfg, err := LoadFrom(mapLookup(map[string]string{
		"ENV": "development",
	}))
	if err != nil {
		t.Fatalf("LoadFrom with development env returned unexpected error: %v", err)
	}

	if cfg.Port != "8080" {
		t.Errorf("Port = %q, want %q", cfg.Port, "8080")
	}
	if cfg.Env != "development" {
		t.Errorf("Env = %q, want %q", cfg.Env, "development")
	}
	if cfg.InstitutionName != "AcadIQ University" {
		t.Errorf("InstitutionName = %q, want %q", cfg.InstitutionName, "AcadIQ University")
	}
	wantOrigins := []string{"http://localhost:3000"}
	if !reflect.DeepEqual(cfg.AllowedOrigins, wantOrigins) {
		t.Errorf("AllowedOrigins = %#v, want %#v", cfg.AllowedOrigins, wantOrigins)
	}
	if cfg.DBQueryTimeout != 5*time.Second {
		t.Errorf("DBQueryTimeout = %v, want %v", cfg.DBQueryTimeout, 5*time.Second)
	}
	if cfg.TempPasswordTTL != 24*time.Hour {
		t.Errorf("TempPasswordTTL = %v, want 24h", cfg.TempPasswordTTL)
	}
	if cfg.LoginMaxFailures != 5 {
		t.Errorf("LoginMaxFailures = %d, want 5", cfg.LoginMaxFailures)
	}
	if cfg.LoginLockoutWindow != 10*time.Minute {
		t.Errorf("LoginLockoutWindow = %v, want 10m", cfg.LoginLockoutWindow)
	}
	if cfg.AppLoginURL != "http://localhost:3000/login" {
		t.Errorf("AppLoginURL = %q", cfg.AppLoginURL)
	}
	if cfg.InstitutionName != "AcadIQ University" {
		t.Errorf("InstitutionName = %q, want AcadIQ University", cfg.InstitutionName)
	}
	if cfg.DatabaseURL != "" || cfg.SupabaseURL != "" || cfg.SupabaseAnonKey != "" || cfg.SupabaseJWKSURL != "" || cfg.SupabaseJWTSecret != "" ||
		cfg.SupabaseServiceRoleKey != "" || cfg.TurnstileSecretKey != "" || cfg.ResendAPIKey != "" || cfg.ResendFromEmail != "" {
		t.Errorf("expected empty optional credentials by default, got %+v", cfg)
	}
}

func TestLoadFromRequiresTurnstileInNonDevelopment(t *testing.T) {
	for _, env := range []string{"", "production", "staging"} {
		t.Run("missing_secret_"+env, func(t *testing.T) {
			envMap := map[string]string{}
			if env != "" {
				envMap["ENV"] = env
			}
			if _, err := LoadFrom(mapLookup(envMap)); err == nil || !strings.Contains(err.Error(), "TURNSTILE_SECRET_KEY") {
				t.Fatalf("expected TURNSTILE_SECRET_KEY error for ENV=%q, got %v", env, err)
			}
		})
	}

	cfg, err := LoadFrom(mapLookup(map[string]string{
		"TURNSTILE_SECRET_KEY": "fake-prod-turnstile-secret",
		"APP_LOGIN_URL":        "https://app.example.edu/login",
	}))
	if err != nil {
		t.Fatalf("unexpected error when TURNSTILE_SECRET_KEY set in production: %v", err)
	}
	if cfg.Env != "production" {
		t.Errorf("Env = %q, want production", cfg.Env)
	}

	if _, err := LoadFrom(mapLookup(map[string]string{
		"TURNSTILE_SECRET_KEY": "fake-prod-turnstile-secret",
	})); err == nil || !strings.Contains(err.Error(), "https") {
		t.Fatalf("a production server must not email http://localhost links, got %v", err)
	}

	if _, err := LoadFrom(mapLookup(map[string]string{
		"ENV":                  "production",
		"TURNSTILE_SECRET_KEY": "fake-prod-turnstile-secret",
		"ALLOWED_ORIGIN":       "*",
	})); err == nil || !strings.Contains(err.Error(), "wildcard") {
		t.Fatalf("expected wildcard ALLOWED_ORIGIN error in production, got %v", err)
	}
}

func TestLoadFromAllowedOriginsParsingAndNormalization(t *testing.T) {
	tests := []struct {
		name        string
		raw         string
		want        []string
		expectError bool
	}{
		{
			name: "comma separated with spaces and trailing slashes",
			raw:  " https://app.acadiq.edu/ , http://localhost:3000/// , https://admin.acadiq.edu ",
			want: []string{"https://app.acadiq.edu", "http://localhost:3000", "https://admin.acadiq.edu"},
		},
		{
			name: "empty segments ignored",
			raw:  "https://app.acadiq.edu/,, ,http://localhost:3000/",
			want: []string{"https://app.acadiq.edu", "http://localhost:3000"},
		},
		{
			name:        "only commas and slashes fails",
			raw:         " , / , // ",
			expectError: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			cfg, err := LoadFrom(mapLookup(map[string]string{
				"ENV":            "development",
				"ALLOWED_ORIGIN": tc.raw,
			}))
			if tc.expectError {
				if err == nil {
					t.Fatalf("expected error for ALLOWED_ORIGIN=%q, got nil", tc.raw)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if !reflect.DeepEqual(cfg.AllowedOrigins, tc.want) {
				t.Errorf("AllowedOrigins = %#v, want %#v", cfg.AllowedOrigins, tc.want)
			}
		})
	}
}

func TestLoadFromCustomValidValues(t *testing.T) {
	cfg, err := LoadFrom(mapLookup(map[string]string{
		"PORT":                      " 9090 ",
		"ENV":                       " Development ",
		"ALLOWED_ORIGIN":            "https://example.edu/",
		"INSTITUTION_NAME":          " CHRIST University ",
		"DB_QUERY_TIMEOUT":          "15s",
		"DATABASE_URL":              " postgres://user:pass@localhost:5432/db ",
		"SUPABASE_URL":              " https://proj.supabase.co/ ",
		"SUPABASE_ANON_KEY":         " anon-key-value ",
		"SUPABASE_JWKS_URL":         " https://proj.supabase.co/auth/v1/.well-known/jwks.json ",
		"SUPABASE_JWT_SECRET":       "super-secret",
		"SUPABASE_SERVICE_ROLE_KEY": " service-role-key ",
		"TURNSTILE_SECRET_KEY":      " turnstile-secret ",
		"TRUSTED_PROXY_CIDRS":       "10.0.0.0/8, 192.168.1.10",
		"RESEND_API_KEY":            " resend-key-value ",
		"RESEND_FROM_EMAIL":         " noreply@example.edu ",
		"APP_LOGIN_URL":             " https://app.example.edu/login ",
		"TEMP_PASSWORD_TTL":         "12h",
		"LOGIN_MAX_FAILURES":        "7",
		"LOGIN_LOCKOUT_WINDOW":      "30m",
	}))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if cfg.Port != "9090" {
		t.Errorf("Port = %q, want %q", cfg.Port, "9090")
	}
	if cfg.Env != "development" {
		t.Errorf("Env = %q, want %q", cfg.Env, "development")
	}
	if cfg.InstitutionName != "CHRIST University" {
		t.Errorf("InstitutionName = %q, want %q", cfg.InstitutionName, "CHRIST University")
	}
	if cfg.DBQueryTimeout != 15*time.Second {
		t.Errorf("DBQueryTimeout = %v, want %v", cfg.DBQueryTimeout, 15*time.Second)
	}
	if cfg.DatabaseURL != "postgres://user:pass@localhost:5432/db" {
		t.Errorf("DatabaseURL = %q", cfg.DatabaseURL)
	}
	if cfg.SupabaseURL != "https://proj.supabase.co" {
		t.Errorf("SupabaseURL = %q, want trailing slash trimmed", cfg.SupabaseURL)
	}
	if cfg.SupabaseAnonKey != "anon-key-value" {
		t.Errorf("SupabaseAnonKey = %q", cfg.SupabaseAnonKey)
	}
	if cfg.SupabaseJWKSURL != "https://proj.supabase.co/auth/v1/.well-known/jwks.json" {
		t.Errorf("SupabaseJWKSURL = %q", cfg.SupabaseJWKSURL)
	}
	if cfg.SupabaseJWTSecret != "super-secret" {
		t.Errorf("SupabaseJWTSecret = %q", cfg.SupabaseJWTSecret)
	}
	if cfg.SupabaseServiceRoleKey != "service-role-key" {
		t.Errorf("SupabaseServiceRoleKey = %q", cfg.SupabaseServiceRoleKey)
	}
	if cfg.TurnstileSecretKey != "turnstile-secret" {
		t.Errorf("TurnstileSecretKey = %q", cfg.TurnstileSecretKey)
	}
	if len(cfg.TrustedProxyCIDRs) != 2 {
		t.Errorf("len(TrustedProxyCIDRs) = %d, want 2", len(cfg.TrustedProxyCIDRs))
	}
	if cfg.ResendAPIKey != "resend-key-value" {
		t.Errorf("ResendAPIKey = %q", cfg.ResendAPIKey)
	}
	if cfg.ResendFromEmail != "noreply@example.edu" {
		t.Errorf("ResendFromEmail = %q", cfg.ResendFromEmail)
	}
	if cfg.AppLoginURL != "https://app.example.edu/login" {
		t.Errorf("AppLoginURL = %q", cfg.AppLoginURL)
	}
	if cfg.TempPasswordTTL != 12*time.Hour {
		t.Errorf("TempPasswordTTL = %v, want 12h", cfg.TempPasswordTTL)
	}
	if cfg.LoginMaxFailures != 7 {
		t.Errorf("LoginMaxFailures = %d, want 7", cfg.LoginMaxFailures)
	}
	if cfg.LoginLockoutWindow != 30*time.Minute {
		t.Errorf("LoginLockoutWindow = %v, want 30m", cfg.LoginLockoutWindow)
	}
}

func TestLoadFromInvalidPort(t *testing.T) {
	for _, raw := range []string{"abc", "0", "-1", "65536", "99999"} {
		t.Run("port_"+raw, func(t *testing.T) {
			_, err := LoadFrom(mapLookup(map[string]string{"ENV": "development", "PORT": raw}))
			if err == nil || !strings.Contains(err.Error(), "PORT") {
				t.Fatalf("expected invalid PORT error for %q, got %v", raw, err)
			}
		})
	}
}

func TestLoadFromInvalidEnv(t *testing.T) {
	for _, raw := range []string{"local", "test", "prod"} {
		t.Run("env_"+raw, func(t *testing.T) {
			_, err := LoadFrom(mapLookup(map[string]string{"ENV": raw}))
			if err == nil || !strings.Contains(err.Error(), "ENV") {
				t.Fatalf("expected invalid ENV error for %q, got %v", raw, err)
			}
		})
	}
}

func TestLoadFromInvalidDBQueryTimeout(t *testing.T) {
	for _, raw := range []string{"not-a-duration", "0s", "-5s", "61s", "2m"} {
		t.Run("timeout_"+raw, func(t *testing.T) {
			_, err := LoadFrom(mapLookup(map[string]string{"ENV": "development", "DB_QUERY_TIMEOUT": raw}))
			if err == nil || !strings.Contains(err.Error(), "DB_QUERY_TIMEOUT") {
				t.Fatalf("expected invalid DB_QUERY_TIMEOUT error for %q, got %v", raw, err)
			}
		})
	}
}

func TestParseDotEnvFileAndProcessEnvPrecedence(t *testing.T) {
	dir := t.TempDir()
	envPath := filepath.Join(dir, ".env")
	content := strings.Join([]string{
		"# comment line",
		"ENV=development",
		`SUPABASE_URL="https://fake-example.supabase.co"`,
		"export SUPABASE_ANON_KEY='sb_publishable_fake_0000'",
		"PORT=9090",
	}, "\n")
	if err := os.WriteFile(envPath, []byte(content), 0o600); err != nil {
		t.Fatalf("write temp .env: %v", err)
	}

	parsed, err := parseDotEnvFile(envPath)
	if err != nil {
		t.Fatalf("parseDotEnvFile: %v", err)
	}
	if parsed["SUPABASE_URL"] != "https://fake-example.supabase.co" {
		t.Errorf("SUPABASE_URL = %q", parsed["SUPABASE_URL"])
	}
	if parsed["SUPABASE_ANON_KEY"] != "sb_publishable_fake_0000" {
		t.Errorf("SUPABASE_ANON_KEY = %q", parsed["SUPABASE_ANON_KEY"])
	}

	origPort, hadPort := os.LookupEnv("PORT")
	t.Cleanup(func() {
		if hadPort {
			_ = os.Setenv("PORT", origPort)
		} else {
			_ = os.Unsetenv("PORT")
		}
	})
	_ = os.Setenv("PORT", "8181")

	origWD, err := os.Getwd()
	if err != nil {
		t.Fatalf("Getwd: %v", err)
	}
	if err := os.Chdir(dir); err != nil {
		t.Fatalf("Chdir: %v", err)
	}
	t.Cleanup(func() { _ = os.Chdir(origWD) })

	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.Port != "8181" {
		t.Errorf("Port = %q, want process env 8181 to override .env 9090", cfg.Port)
	}
	if cfg.SupabaseURL != "https://fake-example.supabase.co" {
		t.Errorf("SupabaseURL = %q, want .env fallback value", cfg.SupabaseURL)
	}
}

func TestLoadFromResetURLAndIPLimit(t *testing.T) {
	load := func(env map[string]string) (Config, error) {
		env["ENV"] = "development"
		return LoadFrom(func(k string) (string, bool) { v, ok := env[k]; return v, ok })
	}

	cfg, err := load(map[string]string{"APP_LOGIN_URL": "https://app.example.edu/login?x=1"})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.AppResetURL != "https://app.example.edu/auth/reset-password" || cfg.LoginMaxFailuresIP != 50 {
		t.Errorf("reset URL %q, IP limit %d", cfg.AppResetURL, cfg.LoginMaxFailuresIP)
	}

	cfg, err = load(map[string]string{"APP_RESET_URL": "https://x.example/reset", "LOGIN_MAX_FAILURES_IP": "9"})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.AppResetURL != "https://x.example/reset" || cfg.LoginMaxFailuresIP != 9 {
		t.Errorf("reset URL %q, IP limit %d", cfg.AppResetURL, cfg.LoginMaxFailuresIP)
	}

	for key, bad := range map[string]string{
		"APP_RESET_URL": "javascript:alert(1)", "APP_LOGIN_URL": "/login", "LOGIN_MAX_FAILURES_IP": "0",
	} {
		if _, err := load(map[string]string{key: bad}); err == nil {
			t.Errorf("%s=%q accepted", key, bad)
		}
	}
}

func TestLoadFromReportingCycleDefaultsTrimsAndLimitsLength(t *testing.T) {
	for raw, want := range map[string]string{"": "AY 2025-26", "  AY 2026-27 ": "AY 2026-27", strings.Repeat("é", 40): strings.Repeat("é", 40)} {
		cfg, err := LoadFrom(mapLookup(map[string]string{"ENV": "development", "REPORTING_CYCLE": raw}))
		if err != nil || cfg.ReportingCycle != want {
			t.Errorf("REPORTING_CYCLE %q -> %q, %v; want %q", raw, cfg.ReportingCycle, err, want)
		}
	}
	if _, err := LoadFrom(mapLookup(map[string]string{"ENV": "development", "REPORTING_CYCLE": strings.Repeat("x", 41)})); err == nil || !strings.Contains(err.Error(), "REPORTING_CYCLE") {
		t.Errorf("41 characters: err = %v, want a REPORTING_CYCLE error", err)
	}
}

func TestLoadFromDetectsVercel(t *testing.T) {
	for value, want := range map[string]bool{"1": true, "": false, "0": false} {
		cfg, err := LoadFrom(mapLookup(map[string]string{"ENV": "development", "VERCEL": value}))
		if err != nil {
			t.Fatalf("LoadFrom: %v", err)
		}
		if cfg.OnVercel != want {
			t.Errorf("VERCEL=%q: OnVercel = %v, want %v", value, cfg.OnVercel, want)
		}
	}
}

func TestLoadFromDerivesAddresses(t *testing.T) {
	base := map[string]string{
		"ALLOWED_ORIGIN":       "https://app.example.test/, https://other.example.test",
		"SUPABASE_URL":         "https://ref.supabase.co/",
		"TURNSTILE_SECRET_KEY": "secret",
	}
	cfg, err := LoadFrom(mapLookup(base))
	if err != nil {
		t.Fatalf("LoadFrom: %v", err)
	}
	for name, pair := range map[string][2]string{
		"Env":             {cfg.Env, "production"},
		"AppLoginURL":     {cfg.AppLoginURL, "https://app.example.test/login"},
		"AppResetURL":     {cfg.AppResetURL, "https://app.example.test/auth/reset-password"},
		"SupabaseJWKSURL": {cfg.SupabaseJWKSURL, "https://ref.supabase.co/auth/v1/.well-known/jwks.json"},
	} {
		if pair[0] != pair[1] {
			t.Errorf("%s = %q, want %q", name, pair[0], pair[1])
		}
	}

	base["APP_LOGIN_URL"] = "https://sign-in.example.test/login"
	base["SUPABASE_JWKS_URL"] = "https://keys.example.test/jwks"
	cfg, err = LoadFrom(mapLookup(base))
	if err != nil {
		t.Fatalf("LoadFrom: %v", err)
	}
	if cfg.AppLoginURL != base["APP_LOGIN_URL"] || cfg.SupabaseJWKSURL != base["SUPABASE_JWKS_URL"] {
		t.Errorf("explicit addresses were not kept: %q, %q", cfg.AppLoginURL, cfg.SupabaseJWKSURL)
	}
}
