package mailer

import (
	"context"
	"sync"
)

// FakeMailer is a thread-safe in-memory Mailer implementation for unit and integration tests.
type FakeMailer struct {
	mu         sync.Mutex
	Sent       []InviteEmail
	FailNext   error
	FailAlways error
}

// NewFakeMailer creates an empty FakeMailer.
func NewFakeMailer() *FakeMailer {
	return &FakeMailer{}
}

// SendInvite records the invite email or returns a configured failure error.
func (f *FakeMailer) SendInvite(_ context.Context, msg InviteEmail) error {
	f.mu.Lock()
	defer f.mu.Unlock()

	if f.FailAlways != nil {
		return f.FailAlways
	}
	if f.FailNext != nil {
		err := f.FailNext
		f.FailNext = nil
		return err
	}

	f.Sent = append(f.Sent, msg)
	return nil
}

// SentMessages returns a thread-safe copy of recorded invite emails.
func (f *FakeMailer) SentMessages() []InviteEmail {
	f.mu.Lock()
	defer f.mu.Unlock()

	out := make([]InviteEmail, len(f.Sent))
	copy(out, f.Sent)
	return out
}

// IdempotencyKeys returns the canonical Idempotency-Key for every recorded invite email.
func (f *FakeMailer) IdempotencyKeys() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	keys := make([]string, len(f.Sent))
	for i, msg := range f.Sent {
		keys[i] = msg.IdempotencyKey()
	}
	return keys
}

// Reset clears recorded emails and injected failures.
func (f *FakeMailer) Reset() {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.Sent = nil
	f.FailNext = nil
	f.FailAlways = nil
}
