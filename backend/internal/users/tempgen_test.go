package users

import (
	"strings"
	"testing"
)

func TestGenerateTempPassword(t *testing.T) {
	const (
		iterations = 500
		ambiguous  = "0Oo1lI"
		symbols    = "!@#$%^&*()-_=+[]{}?"
	)

	seen := make(map[string]struct{}, iterations)

	for i := 0; i < iterations; i++ {
		pw, err := GenerateTempPassword()
		if err != nil {
			t.Fatalf("iteration %d: GenerateTempPassword failed: %v", i, err)
		}
		if len(pw) != 16 {
			t.Fatalf("iteration %d: len = %d, want 16", i, len(pw))
		}

		if _, dup := seen[pw]; dup {
			t.Fatalf("iteration %d: duplicate temporary password generated", i)
		}
		seen[pw] = struct{}{}

		var hasUpper, hasLower, hasDigit, hasSymbol bool
		for j := 0; j < len(pw); j++ {
			ch := pw[j]
			if strings.ContainsRune(ambiguous, rune(ch)) {
				t.Fatalf("iteration %d: password %q contains ambiguous char %q", i, pw, ch)
			}
			switch {
			case ch >= 'A' && ch <= 'Z':
				hasUpper = true
			case ch >= 'a' && ch <= 'z':
				hasLower = true
			case ch >= '0' && ch <= '9':
				hasDigit = true
			case strings.ContainsRune(symbols, rune(ch)):
				hasSymbol = true
			default:
				t.Fatalf("iteration %d: unexpected char %q in %q", i, ch, pw)
			}
		}

		if !hasUpper || !hasLower || !hasDigit || !hasSymbol {
			t.Fatalf("iteration %d: password %q missing character class (upper=%v lower=%v digit=%v symbol=%v)",
				i, pw, hasUpper, hasLower, hasDigit, hasSymbol)
		}
	}
}
