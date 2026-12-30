package dictionary

import (
	"math/big"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var (
	countPattern  = regexp.MustCompile(`^[0-9]+$`)
	amountPattern = regexp.MustCompile(`^-?[0-9]+(\.[0-9]+)?$`)
)

// CheckValue reports invalid_value when value does not fit v's type or its inclusive range.
func CheckValue(v AttributeVersion, value string) error {
	var ok bool
	switch v.ValueType {
	case ValueTypeCount:
		ok = countPattern.MatchString(value) && inRange(v, value)
	case ValueTypeAmount:
		ok = amountPattern.MatchString(value) && inRange(v, value)
	case ValueTypeBoolean:
		lower := strings.ToLower(value)
		ok = lower == "yes" || lower == "no"
	case ValueTypeDate:
		date, err := time.Parse("2006-01-02", value)
		ok = err == nil && date.Year() >= 1
	default:
		ok = strings.TrimSpace(value) != ""
	}
	if !ok {
		return newError(CodeInvalidValue, "")
	}
	return nil
}

// inRange compares a decimal number exactly with the limits as they are written.
func inRange(v AttributeVersion, value string) bool {
	number, ok := new(big.Rat).SetString(value)
	if !ok {
		return false
	}
	compare := func(limit float64) int {
		l, ok := new(big.Rat).SetString(strconv.FormatFloat(limit, 'f', -1, 64))
		if !ok {
			return 0
		}
		return number.Cmp(l)
	}
	return (v.MinValue == nil || compare(*v.MinValue) >= 0) && (v.MaxValue == nil || compare(*v.MaxValue) <= 0)
}

// CheckEvidence reports evidence_required when v demands evidence and an entry is submitted
// without a note.
func CheckEvidence(v AttributeVersion, evidence, status string) error {
	if v.EvidenceRequired && status == "submitted" && strings.TrimSpace(evidence) == "" {
		return newError(CodeEvidenceRequired, "")
	}
	return nil
}
