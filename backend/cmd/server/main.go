package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/admin"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/config"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/db"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/overview"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/submissions"
)

// DBPinger checks database readiness for /healthz.
type DBPinger interface {
	Ping(ctx context.Context) error
}

// Dependencies wires all HTTP handlers and middleware components for the router.
type Dependencies struct {
	Logger             *slog.Logger
	AllowedOrigins     []string
	Pinger             DBPinger
	Verifier           auth.TokenVerifier
	PermissionChecker  auth.PermissionChecker
	AuthHandler        *auth.Handler
	OverviewHandler    *overview.Handler
	AdminHandler       *admin.Handler
	SubmissionsHandler *submissions.Handler
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		Level: slog.LevelInfo,
	}))

	cfg, err := config.Load()
	if err != nil {
		logger.Error("configuration load failed", "error", err)
		os.Exit(1)
	}

	var pool *pgxpool.Pool
	if cfg.DatabaseURL != "" {
		initCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		p, err := db.NewPool(initCtx, cfg.DatabaseURL)
		cancel()
		if err != nil {
			logger.Error("database pool initialization failed; starting in degraded mode", "error", err)
		} else {
			pool = p
			defer pool.Close()
		}
	} else {
		logger.Warn("DATABASE_URL not set; starting in degraded mode")
	}

	runner := db.NewPoolRunner(pool, cfg.DBQueryTimeout)
	verifier := auth.NewVerifier(auth.VerifierOptions{
		JWTSecret:   cfg.SupabaseJWTSecret,
		JWKSURL:     cfg.SupabaseJWKSURL,
		SupabaseURL: cfg.SupabaseURL,
	})
	permChecker := auth.NewPGPermissionChecker(runner)
	turnstileVerifier := auth.NewTurnstileVerifier(cfg.TurnstileSecretKey, cfg.Env)
	authProvisioner := auth.NewSupabaseAuthProvisioner(cfg.SupabaseURL, cfg.SupabaseServiceRoleKey, nil)
	authHandler := auth.NewHandler(auth.HandlerOptions{
		Repo:                 auth.NewPGRepository(runner),
		Turnstile:            turnstileVerifier,
		Provisioner:          authProvisioner,
		AdminProvisionSecret: cfg.AdminProvisionSecret,
	})
	overviewHandler := overview.NewHandler(overview.NewPGRepository(runner))
	adminHandler := admin.NewHandler(admin.NewPGRepository(runner))
	submissionsHandler := submissions.NewHandler(submissions.NewPGRepository(runner))

	router := NewRouter(Dependencies{
		Logger:             logger,
		AllowedOrigins:     cfg.AllowedOrigins,
		Pinger:             runner,
		Verifier:           verifier,
		PermissionChecker:  permChecker,
		AuthHandler:        authHandler,
		OverviewHandler:    overviewHandler,
		AdminHandler:       adminHandler,
		SubmissionsHandler: submissionsHandler,
	})

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	sigCtx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		logger.Info("acadiq server listening", "addr", srv.Addr, "env", cfg.Env)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case err := <-errCh:
		if err != nil {
			logger.Error("http server error", "error", err)
			os.Exit(1)
		}
	case <-sigCtx.Done():
		logger.Info("shutdown signal received")
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Error("graceful shutdown failed", "error", err)
		os.Exit(1)
	}
	logger.Info("acadiq server stopped cleanly")
}

// NewRouter constructs the chi HTTP router with security, CORS, compression, and RBAC routes.
func NewRouter(deps Dependencies) http.Handler {
	r := chi.NewRouter()

	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(requestLogger(deps.Logger))
	r.Use(middleware.Recoverer)
	r.Use(corsMiddleware(deps.AllowedOrigins))
	r.Use(middleware.Compress(5))

	r.Get("/healthz", healthzHandler(deps.Pinger))

	r.Route("/api/v1", func(api chi.Router) {
		if deps.AuthHandler != nil {
			api.Post("/auth/resolve-login", deps.AuthHandler.ResolveLogin)
			api.Post("/auth/signup", deps.AuthHandler.Signup)
		}

		api.Group(func(authed chi.Router) {
			authed.Use(auth.Authenticate(deps.Verifier))

			authed.Get("/auth/me", deps.AdminHandler.GetMe)

			authed.With(
				auth.RequireAnyPermission(
					deps.PermissionChecker,
					auth.Permission{Action: "read", Resource: "record"},
					auth.Permission{Action: "read", Resource: "report"},
					auth.Permission{Action: "read", Resource: "snapshot"},
				),
			).Get("/institutional/overview", deps.OverviewHandler.GetOverview)

			authed.With(
				auth.RequireAnyPermission(
					deps.PermissionChecker,
					auth.Permission{Action: "read", Resource: "report"},
					auth.Permission{Action: "manage", Resource: "user"},
				),
			).Get("/admin/control-state", deps.AdminHandler.GetControlState)

			authed.With(
				auth.RequireRole("admin"),
				auth.RequirePermission(deps.PermissionChecker, "manage", "user"),
			).Put("/admin/control-state", deps.AdminHandler.PutControlState)

			if deps.SubmissionsHandler != nil {
				authed.With(
					auth.RequirePermission(deps.PermissionChecker, "read", "record"),
				).Get("/submissions", deps.SubmissionsHandler.ListSubmissions)

				authed.With(
					auth.RequirePermission(deps.PermissionChecker, "write", "record"),
				).Post("/submissions", deps.SubmissionsHandler.CreateSubmission)
			}
		})
	})

	return r
}

func healthzHandler(pinger DBPinger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if pinger == nil {
			httpx.WriteJSON(w, http.StatusServiceUnavailable, map[string]string{
				"status": "degraded",
				"db":     "error",
			})
			return
		}

		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := pinger.Ping(ctx); err != nil {
			httpx.WriteJSON(w, http.StatusServiceUnavailable, map[string]string{
				"status": "degraded",
				"db":     "error",
			})
			return
		}

		httpx.WriteJSON(w, http.StatusOK, map[string]string{
			"status": "ok",
			"db":     "ok",
		})
	}
}

func corsMiddleware(allowedOrigins []string) func(http.Handler) http.Handler {
	allowed := make(map[string]struct{}, len(allowedOrigins))
	allowWildcard := false
	for _, origin := range allowedOrigins {
		trimmed := strings.TrimRight(strings.TrimSpace(origin), "/")
		if trimmed == "*" {
			allowWildcard = true
		} else if trimmed != "" {
			allowed[trimmed] = struct{}{}
		}
	}

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Add("Vary", "Origin")

			origin := strings.TrimRight(strings.TrimSpace(r.Header.Get("Origin")), "/")
			if origin != "" {
				if _, ok := allowed[origin]; ok || allowWildcard {
					w.Header().Set("Access-Control-Allow-Origin", origin)
					w.Header().Set("Access-Control-Allow-Methods", "GET, PUT, POST, OPTIONS")
					w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
					w.Header().Set("Access-Control-Max-Age", "600")
				}
			}

			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}

func requestLogger(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if logger == nil {
				next.ServeHTTP(w, r)
				return
			}

			start := time.Now()
			ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
			next.ServeHTTP(ww, r)

			status := ww.Status()
			if status == 0 {
				status = http.StatusOK
			}

			logger.Info("http_request",
				"method", r.Method,
				"path", r.URL.Path,
				"status", status,
				"bytes", ww.BytesWritten(),
				"duration_ms", time.Since(start).Milliseconds(),
				"request_id", middleware.GetReqID(r.Context()),
			)
		})
	}
}
