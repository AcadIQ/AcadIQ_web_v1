package auth

import (
	"strings"
	"unicode/utf8"
)

const (
	minPasswordLen = 12
	maxPasswordLen = 128 // accepted when signing in
	// Supabase Auth hashes with bcrypt and refuses passwords longer than 72 bytes.
	maxNewPasswordLen = 72
)

// ValidateNewPassword enforces password policy S2 on user-chosen passwords and returns
// machine-readable violation codes. Never echoes the candidate password.
func ValidateNewPassword(newPassword, email, username string) []string {
	var reasons []string

	runeCount := utf8.RuneCountInString(newPassword)
	if runeCount < minPasswordLen {
		reasons = append(reasons, "min_length_12")
	}
	if len(newPassword) > maxNewPasswordLen {
		reasons = append(reasons, "max_length_72")
	}

	for i := 0; i < len(newPassword); i++ {
		b := newPassword[i]
		if b < 0x20 || b == 0x7f {
			reasons = append(reasons, "invalid_control_chars")
			break
		}
	}

	lowerPW := strings.ToLower(newPassword)

	if atIdx := strings.IndexByte(email, '@'); atIdx > 0 {
		localPart := strings.ToLower(strings.TrimSpace(email[:atIdx]))
		if len(localPart) >= 2 && strings.Contains(lowerPW, localPart) {
			reasons = append(reasons, "contains_email_local_part")
		}
	}

	cleanUser := strings.ToLower(strings.TrimSpace(username))
	if len(cleanUser) >= 2 && strings.Contains(lowerPW, cleanUser) {
		reasons = append(reasons, "contains_username")
	}

	if _, isCommon := commonPasswords[lowerPW]; isCommon {
		reasons = append(reasons, "common_password")
	}

	return reasons
}
