package submissions

import (
	"context"
	"crypto/rand"
	"fmt"
	"sync"
	"time"
)

// Repository persists and retrieves institutional metric submissions.
type Repository interface {
	List(ctx context.Context, userID string) ([]SubmissionRecord, error)
	Create(ctx context.Context, userID string, input ValidatedSubmission) (SubmissionRecord, error)
}

// MemoryRepository implements Repository in memory while Module 1 domain tables are omitted.
type MemoryRepository struct {
	mu      sync.RWMutex
	records []SubmissionRecord
}

// NewMemoryRepository creates a thread-safe in-memory submissions Repository.
func NewMemoryRepository() *MemoryRepository {
	return &MemoryRepository{}
}

// List returns submissions ordered newest first.
func (r *MemoryRepository) List(_ context.Context, _ string) ([]SubmissionRecord, error) {
	if r == nil {
		return []SubmissionRecord{}, nil
	}

	r.mu.RLock()
	defer r.mu.RUnlock()

	out := make([]SubmissionRecord, len(r.records))
	for i := range r.records {
		out[i] = r.records[len(r.records)-1-i]
	}
	return out, nil
}

// Create stores a new validated submission in memory and returns it.
func (r *MemoryRepository) Create(_ context.Context, userID string, input ValidatedSubmission) (SubmissionRecord, error) {
	rec := SubmissionRecord{
		ID:              newSubmissionUUID(),
		SubmittedBy:     userID,
		SubmittedByName: "Institutional User",
		FrameworkCode:   input.FrameworkCode,
		ElementCode:     input.ElementCode,
		MetricLabel:     input.MetricLabel,
		MetricValue:     input.MetricValue,
		Unit:            input.Unit,
		ReportingPeriod: input.ReportingPeriod,
		EvidenceNote:    input.EvidenceNote,
		Status:          "submitted",
		CreatedAt:       time.Now().UTC(),
	}

	r.mu.Lock()
	r.records = append(r.records, rec)
	r.mu.Unlock()

	return rec, nil
}

func newSubmissionUUID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
