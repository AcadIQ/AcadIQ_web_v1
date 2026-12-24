package auth

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"runtime/debug"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
)

const (
	backgroundWorkers     = 8
	backgroundMaxPending  = 64
	backgroundTaskTimeout = 10 * time.Second
	maxLimiterEntries     = 10000
)

// backgroundTasks runs work after the response was sent. At most backgroundWorkers tasks
// run at once and at most backgroundMaxPending exist; each has its own timeout, and a
// panic is contained.
type backgroundTasks struct {
	logger  *slog.Logger
	timeout time.Duration
	workers chan struct{}

	mu      sync.Mutex
	pending int
	idle    chan struct{} // closed when pending returns to 0
}

func newBackgroundTasks(logger *slog.Logger) *backgroundTasks {
	return &backgroundTasks{
		logger:  logger,
		timeout: backgroundTaskTimeout,
		workers: make(chan struct{}, backgroundWorkers),
	}
}

// start runs fn in the background. It never blocks, and returns false when too much work
// is already pending. fn gets a context that outlives parent but keeps its values.
func (b *backgroundTasks) start(parent context.Context, name string, fn func(context.Context)) bool {
	b.mu.Lock()
	if b.pending >= backgroundMaxPending {
		b.mu.Unlock()
		return false
	}
	if b.pending == 0 {
		b.idle = make(chan struct{})
	}
	b.pending++
	b.mu.Unlock()

	go func() {
		defer b.finish()
		b.workers <- struct{}{}
		defer func() { <-b.workers }()
		defer func() {
			if p := recover(); p != nil {
				// Only the type: the panic value could contain request data.
				b.logger.Error("background task panicked",
					"task", name, "panic_type", fmt.Sprintf("%T", p), "stack", string(debug.Stack()))
			}
		}()

		ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), b.timeout)
		defer cancel()
		fn(ctx)
	}()
	return true
}

func (b *backgroundTasks) finish() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.pending--
	if b.pending == 0 {
		close(b.idle)
	}
}

// wait blocks until no task is pending or ctx is done.
func (b *backgroundTasks) wait(ctx context.Context) error {
	b.mu.Lock()
	if b.pending == 0 {
		b.mu.Unlock()
		return nil
	}
	idle := b.idle
	b.mu.Unlock()

	select {
	case <-idle:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// ipLimiter allows a number of events per client IP within a fixed window. It lives in
// process memory, so each server instance counts separately.
type ipLimiter struct {
	limit  int
	window time.Duration
	now    func() time.Time

	mu      sync.Mutex
	entries map[string]ipWindow
}

type ipWindow struct {
	start time.Time
	count int
}

func newIPLimiter(limit int, window time.Duration) *ipLimiter {
	return &ipLimiter{limit: limit, window: window, now: time.Now, entries: make(map[string]ipWindow)}
}

// allow counts one event for ip and reports whether it is within the limit.
func (l *ipLimiter) allow(ip string) bool {
	key := limiterKey(ip)
	now := l.now()

	l.mu.Lock()
	defer l.mu.Unlock()

	entry, found := l.entries[key]
	if !found && len(l.entries) >= maxLimiterEntries {
		l.evict(now)
	}
	if !found || now.Sub(entry.start) >= l.window {
		entry = ipWindow{start: now}
	}
	if entry.count >= l.limit {
		return false
	}
	entry.count++
	l.entries[key] = entry
	return true
}

// evict drops expired entries, or an arbitrary one if none has expired, so that memory
// stays bounded.
func (l *ipLimiter) evict(now time.Time) {
	for key, entry := range l.entries {
		if now.Sub(entry.start) >= l.window {
			delete(l.entries, key)
		}
	}
	if len(l.entries) < maxLimiterEntries {
		return
	}
	for key := range l.entries {
		delete(l.entries, key)
		return
	}
}

// limiterKey groups IPv6 addresses by /64, the smallest block one customer controls.
func limiterKey(raw string) string {
	ip := net.ParseIP(raw)
	if ip == nil || ip.To4() != nil {
		return raw
	}
	return ip.Mask(net.CIDRMask(64, 128)).String() + "/64"
}

// safeErrorReason describes err for logs without its text, which could contain input.
func safeErrorReason(err error) string {
	var pgErr *pgconn.PgError
	switch {
	case errors.As(err, &pgErr):
		return "sqlstate " + pgErr.Code
	case errors.Is(err, db.ErrPoolUnavailable):
		return "database unavailable"
	case errors.Is(err, context.DeadlineExceeded):
		return "timeout"
	case errors.Is(err, context.Canceled):
		return "canceled"
	case errors.Is(err, ErrAuthProvisionerUnavailable):
		return "auth provider unavailable"
	case errors.Is(err, ErrAuthProvisionUpstream):
		return "auth provider failed"
	default:
		return "unexpected error"
	}
}
