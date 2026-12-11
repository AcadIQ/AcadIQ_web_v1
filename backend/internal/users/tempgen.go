package users

import (
	"crypto/rand"
	"fmt"
	"math/big"
)

const (
	tempPasswordLen = 16
	tempUpper       = "ABCDEFGHJKLMNPQRSTUVWXYZ"
	tempLower       = "abcdefghijkmnpqrstuvwxyz"
	tempDigits      = "23456789"
	tempSymbols     = "!@#$%^&*()-_=+[]{}?"
	tempAll         = tempUpper + tempLower + tempDigits + tempSymbols
)

// GenerateTempPassword generates a 16-character temporary password using crypto/rand
// with at least one uppercase letter, lowercase letter, digit, and safe symbol,
// excluding ambiguous characters ('0', 'O', 'o', '1', 'l', 'I'), and shuffled via Fisher-Yates.
func GenerateTempPassword() (string, error) {
	buf := make([]byte, tempPasswordLen)

	required := []string{tempUpper, tempLower, tempDigits, tempSymbols}
	for i, charset := range required {
		ch, err := pickRandomByte(charset)
		if err != nil {
			return "", fmt.Errorf("generate temp password: %w", err)
		}
		buf[i] = ch
	}

	for i := len(required); i < tempPasswordLen; i++ {
		ch, err := pickRandomByte(tempAll)
		if err != nil {
			return "", fmt.Errorf("generate temp password: %w", err)
		}
		buf[i] = ch
	}

	for i := len(buf) - 1; i > 0; i-- {
		jBig, err := rand.Int(rand.Reader, big.NewInt(int64(i+1)))
		if err != nil {
			return "", fmt.Errorf("shuffle temp password: %w", err)
		}
		j := int(jBig.Int64())
		buf[i], buf[j] = buf[j], buf[i]
	}

	return string(buf), nil
}

func pickRandomByte(charset string) (byte, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(int64(len(charset))))
	if err != nil {
		return 0, err
	}
	return charset[n.Int64()], nil
}
