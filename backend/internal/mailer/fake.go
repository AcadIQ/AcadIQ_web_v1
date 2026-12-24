package mailer

import (
	"context"
	"sync"
)

// FakeMailer is a thread-safe in-memory Mailer implementation for unit and integration tests.
type FakeMailer struct {
	mu         sync.Mutex
	Sent       []InviteEmail
	SentResets []PasswordResetEmail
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

	if err := f.takeFailureLocked(); err != nil {
		return err
	}
	f.Sent = append(f.Sent, msg)
	return nil
}

// SendPasswordReset records the reset email or returns a configured failure error.
func (f *FakeMailer) SendPasswordReset(_ context.Context, msg PasswordResetEmail) error {
	f.mu.Lock()
	defer f.mu.Unlock()

	if err := f.takeFailureLocked(); err != nil {
		return err
	}
	f.SentResets = append(f.SentResets, msg)
	return nil
}

func (f *FakeMailer) takeFailureLocked() error {
	if f.FailAlways != nil {
		return f.FailAlways
	}
	err := f.FailNext
	f.FailNext = nil
	return err
}

// SentMessages returns a thread-safe copy of recorded invite emails.
func (f *FakeMailer) SentMessages() []InviteEmail {
	f.mu.Lock()
	defer f.mu.Unlock()

	out := make([]InviteEmail, len(f.Sent))
	copy(out, f.Sent)
	return out
}

// SentPasswordResets returns a thread-safe copy of recorded password reset emails.
func (f *FakeMailer) SentPasswordResets() []PasswordResetEmail {
	f.mu.Lock()
	defer f.mu.Unlock()

	out := make([]PasswordResetEmail, len(f.SentResets))
	copy(out, f.SentResets)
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
	f.SentResets = nil
	f.FailNext = nil
	f.FailAlways = nil
}
