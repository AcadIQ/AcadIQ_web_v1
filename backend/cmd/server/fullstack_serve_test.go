package main

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"testing"
	"time"
)

// TestFullStackServe keeps the full stack running so that the browser tests can use the real
// API without Supabase or email. It needs TEST_PG_ADMIN_URL and FULLSTACK_ADDR, for example
// 127.0.0.1:8090, and stops when something requests /__test/stop.
//
//	GET /__test/admin           the first admin's sign-in details
//	GET /__test/mail?to=...     the latest one-time password and reset link for that person
func TestFullStackServe(t *testing.T) {
	addr := os.Getenv("FULLSTACK_ADDR")
	if addr == "" {
		t.Skip("FULLSTACK_ADDR is not set")
	}
	f := newFullStack(t)
	ctx := context.Background()
	const email = "first.admin@example.edu"
	id := f.auth.add(ctx, email, fsPassword(email))
	if _, err := f.sql.Exec(ctx, `SELECT app.bootstrap_first_admin($1::uuid, 'First Admin', $2)`, id, email); err != nil {
		t.Fatal(err)
	}

	stop := make(chan struct{})
	links := map[string]string{}
	mux := http.NewServeMux()
	mux.Handle("/", f.router)
	mux.HandleFunc("/auth/v1/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "*, Authorization")
		if r.Method == http.MethodOptions {
			return
		}
		f.auth.ServeHTTP(w, r)
	})
	mux.HandleFunc("GET /__test/admin", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{"email": email, "password": fsPassword(email)})
	})
	mux.HandleFunc("GET /__test/mail", func(w http.ResponseWriter, r *http.Request) {
		to := r.URL.Query().Get("to")
		f.auth.mu.Lock()
		defer f.auth.mu.Unlock()
		for len(f.mail.resets) > 0 {
			m := <-f.mail.resets
			links[m.ToEmail] = m.ResetURL
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"one_time_password": f.mail.oneTimePassword(to), "reset_link": links[to]})
	})
	mux.HandleFunc("GET /__test/stop", func(http.ResponseWriter, *http.Request) { close(stop) })

	srv := &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	failed := make(chan error, 1)
	go func() { failed <- srv.ListenAndServe() }()
	select {
	case err := <-failed:
		t.Fatal(err)
	case <-stop:
		_ = srv.Shutdown(ctx)
	}
}
