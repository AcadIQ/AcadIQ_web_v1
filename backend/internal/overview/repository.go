package overview

import (
	"context"
	"strings"
)

// Repository loads institutional overview snapshots.
type Repository interface {
	GetOverview(ctx context.Context, userID string) (Payload, error)
}

// MemoryRepository returns baseline institutional overview data without querying dropped Module 1 tables.
type MemoryRepository struct {
	institutionName string
}

// NewMemoryRepository constructs an in-memory overview Repository with an optional institution name override.
func NewMemoryRepository(institutionName string) *MemoryRepository {
	return &MemoryRepository{institutionName: strings.TrimSpace(institutionName)}
}

// GetOverview returns DefaultOverview() with the configured institution name if provided.
func (r *MemoryRepository) GetOverview(_ context.Context, _ string) (Payload, error) {
	payload := DefaultOverview()
	if r != nil && r.institutionName != "" {
		payload.InstitutionName = r.institutionName
	}
	return payload, nil
}
