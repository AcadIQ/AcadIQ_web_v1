package config

import (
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
	cfg, err := LoadFrom(mapLookup(map[string]string{}))
	if err != nil {
		t.Fatalf("LoadFrom with empty env returned unexpected error: %v", err)
	}

	if cfg.Port != "8080" {
		t.Errorf("Port = %q, want %q", cfg.Port, "8080")
	}
	if cfg.Env != "production" {
		t.Errorf("Env = %q, want %q", cfg.Env, "production")
	}
	wantOrigins := []string{"http://localhost:3000"}
	if !reflect.DeepEqual(cfg.AllowedOrigins, wantOrigins) {
		t.Errorf("AllowedOrigins = %#v, want %#v", cfg.AllowedOrigins, wantOrigins)
	}
	if cfg.DBQueryTimeout != 5*time.Second {
		t.Errorf("DBQueryTimeout = %v, want %v", cfg.DBQueryTimeout, 5*time.Second)
	}
	if cfg.DatabaseURL != "" || cfg.SupabaseURL != "" || cfg.SupabaseJWKSURL != "" || cfg.SupabaseJWTSecret != "" ||
		cfg.SupabaseServiceRoleKey != "" || cfg.TurnstileSecretKey != "" || cfg.AdminProvisionSecret != "" {
		t.Errorf("expected empty optional credentials by default, got %+v", cfg)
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
		"DB_QUERY_TIMEOUT":          "15s",
		"DATABASE_URL":              " postgres://user:pass@localhost:5432/db ",
		"SUPABASE_URL":              " https://proj.supabase.co/ ",
		"SUPABASE_JWKS_URL":         " https://proj.supabase.co/auth/v1/.well-known/jwks.json ",
		"SUPABASE_JWT_SECRET":       "super-secret",
		"SUPABASE_SERVICE_ROLE_KEY": " service-role-key ",
		"TURNSTILE_SECRET_KEY":      " turnstile-secret ",
		"ADMIN_PROVISION_SECRET":    " apex-admin-code ",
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
	if cfg.DBQueryTimeout != 15*time.Second {
		t.Errorf("DBQueryTimeout = %v, want %v", cfg.DBQueryTimeout, 15*time.Second)
	}
	if cfg.DatabaseURL != "postgres://user:pass@localhost:5432/db" {
		t.Errorf("DatabaseURL = %q", cfg.DatabaseURL)
	}
	if cfg.SupabaseURL != "https://proj.supabase.co" {
		t.Errorf("SupabaseURL = %q, want trailing slash trimmed", cfg.SupabaseURL)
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
	if cfg.AdminProvisionSecret != "apex-admin-code" {
		t.Errorf("AdminProvisionSecret = %q", cfg.AdminProvisionSecret)
	}
}

func TestLoadFromInvalidPort(t *testing.T) {
	for _, raw := range []string{"abc", "0", "-1", "65536", "99999"} {
		t.Run("port_"+raw, func(t *testing.T) {
			_, err := LoadFrom(mapLookup(map[string]string{"PORT": raw}))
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
			_, err := LoadFrom(mapLookup(map[string]string{"DB_QUERY_TIMEOUT": raw}))
			if err == nil || !strings.Contains(err.Error(), "DB_QUERY_TIMEOUT") {
				t.Fatalf("expected invalid DB_QUERY_TIMEOUT error for %q, got %v", raw, err)
			}
		})
	}
}
