package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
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
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/mailer"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/overview"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/submissions"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/users"
)

// DBPinger checks database readiness for /healthz.
type DBPinger interface {
	Ping(ctx context.Context) error
}

// Dependencies wires all HTTP handlers and middleware components for the router.
type Dependencies struct {
	Logger             *slog.Logger
	AllowedOrigins     []string
	TrustedCIDRs       []*net.IPNet
	Pinger             DBPinger
	Verifier           auth.TokenVerifier
	GateRepo           auth.GateRepository
	PermissionChecker  auth.PermissionChecker
	AuthHandler        *auth.Handler
	OverviewHandler    *overview.Handler
	AdminHandler       *admin.Handler
	UsersHandler       *users.Handler
	SubmissionsHandler *submissions.Handler
}

type usersAuthAdminAdapter struct {
	provisioner auth.AuthProvisioner
}

func (a usersAuthAdminAdapter) CreateUser(ctx context.Context, email, password, fullName, username string) (string, error) {
	id, err := a.provisioner.CreateUser(ctx, auth.CreateAuthUserInput{
		Email:    email,
		Password: password,
		FullName: fullName,
		Username: username,
	})
	if err != nil {
		switch {
		case errors.Is(err, auth.ErrDuplicateAccount):
			return "", users.ErrDuplicateAccount
		case errors.Is(err, auth.ErrAuthProvisionerUnavailable):
			return "", users.ErrAuthUnavailable
		default:
			return "", fmt.Errorf("%w: %v", users.ErrAuthUpstream, err)
		}
	}
	return id, nil
}

func (a usersAuthAdminAdapter) DeleteUser(ctx context.Context, userID string) error {
	return a.provisioner.DeleteUser(ctx, userID)
}

func (a usersAuthAdminAdapter) UpdateUserPassword(ctx context.Context, userID, newPassword string) error {
	if err := a.provisioner.UpdateUserPassword(ctx, userID, newPassword); err != nil {
		if errors.Is(err, auth.ErrAuthProvisionerUnavailable) {
			return users.ErrAuthUnavailable
		}
		return fmt.Errorf("%w: %v", users.ErrAuthUpstream, err)
	}
	return nil
}

type usersMailerAdapter struct {
	client mailer.Mailer
}

func (a usersMailerAdapter) SendInvite(ctx context.Context, msg users.InviteMessage) error {
	return a.client.SendInvite(ctx, mailer.InviteEmail{
		UserID:          msg.UserID,
		InviteSeq:       msg.InviteSeq,
		ToEmail:         msg.ToEmail,
		FullName:        msg.FullName,
		InstitutionName: msg.InstitutionName,
		LoginURL:        msg.LoginURL,
		TempPassword:    msg.TempPassword,
		ExpiresAt:       msg.ExpiresAt,
	})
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
	if err := auth.RequireInProduction(cfg.Env, cfg.TurnstileSecretKey); err != nil {
		logger.Error("production security check failed", "error", err)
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
	turnstileVerifier := auth.NewTurnstileVerifierWithOptions(auth.TurnstileOptions{
		SecretKey: cfg.TurnstileSecretKey,
		Env:       cfg.Env,
		Logger:    logger,
	})
	authRepo := auth.NewPGRepository(runner)
	authProvisioner := auth.NewSupabaseAuthProvisioner(cfg.SupabaseURL, cfg.SupabaseServiceRoleKey, cfg.SupabaseAnonKey, nil)
	resendMailer := mailer.NewResendMailer(cfg.ResendAPIKey, cfg.ResendFromEmail)

	authHandler := auth.NewHandler(auth.HandlerOptions{
		Repo:          authRepo,
		Turnstile:     turnstileVerifier,
		Provisioner:   authProvisioner,
		TrustedCIDRs:  cfg.TrustedProxyCIDRs,
		MaxFailures:   cfg.LoginMaxFailures,
		LockoutWindow: cfg.LoginLockoutWindow,
	})
	overviewHandler := overview.NewHandler(overview.NewPGRepository(runner, cfg.InstitutionName))
	adminHandler := admin.NewHandler(admin.NewPGRepository(runner, cfg.InstitutionName))
	usersHandler := users.NewHandler(users.HandlerOptions{
		Repo:            users.NewPGRepository(runner),
		AuthAdmin:       usersAuthAdminAdapter{provisioner: authProvisioner},
		Mailer:          usersMailerAdapter{client: resendMailer},
		InstitutionName: cfg.InstitutionName,
		LoginURL:        cfg.AppLoginURL,
		TempPasswordTTL: cfg.TempPasswordTTL,
		Logger:          logger,
	})
	submissionsHandler := submissions.NewHandler(submissions.NewPGRepository(runner))

	router := NewRouter(Dependencies{
		Logger:             logger,
		AllowedOrigins:     cfg.AllowedOrigins,
		TrustedCIDRs:       cfg.TrustedProxyCIDRs,
		Pinger:             runner,
		Verifier:           verifier,
		GateRepo:           authRepo,
		PermissionChecker:  permChecker,
		AuthHandler:        authHandler,
		OverviewHandler:    overviewHandler,
		AdminHandler:       adminHandler,
		UsersHandler:       usersHandler,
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
	r.Use(auth.ClientIPMiddleware(deps.TrustedCIDRs))
	r.Use(auth.SecurityHeaders())
	r.Use(requestLogger(deps.Logger))
	r.Use(middleware.Recoverer)
	r.Use(corsMiddleware(deps.AllowedOrigins))
	r.Use(middleware.Compress(5))

	r.Get("/healthz", healthzHandler(deps.Pinger))

	r.Route("/api/v1", func(api chi.Router) {
		if deps.AuthHandler != nil {
			api.Post("/auth/login", deps.AuthHandler.Login)
		}

		api.Group(func(authed chi.Router) {
			authed.Use(auth.Authenticate(deps.Verifier))
			authed.Use(auth.RequirePasswordChanged(deps.GateRepo))

			authed.Get("/auth/me", deps.AdminHandler.GetMe)
			if deps.AuthHandler != nil {
				authed.Post("/auth/change-password", deps.AuthHandler.ChangePassword)
			}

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

			authed.With(
				auth.RequireRole("admin"),
				auth.RequirePermission(deps.PermissionChecker, "manage", "user"),
			).Post("/admin/observations", deps.AdminHandler.CreateObservation)

			authed.With(
				auth.RequireRole("admin"),
				auth.RequirePermission(deps.PermissionChecker, "manage", "user"),
			).Patch("/admin/observations/{id}", deps.AdminHandler.UpdateObservation)

			authed.With(
				auth.RequireRole("admin"),
				auth.RequirePermission(deps.PermissionChecker, "manage", "user"),
			).Delete("/admin/observations/{id}", deps.AdminHandler.DeleteObservation)

			if deps.UsersHandler != nil {
				authed.With(
					auth.RequireRole("admin"),
					auth.RequirePermission(deps.PermissionChecker, "manage", "user"),
				).Get("/admin/users", deps.UsersHandler.ListUsers)

				authed.With(
					auth.RequireRole("admin"),
					auth.RequirePermission(deps.PermissionChecker, "manage", "user"),
				).Post("/admin/users", deps.UsersHandler.CreateUser)

				authed.With(
					auth.RequireRole("admin"),
					auth.RequirePermission(deps.PermissionChecker, "manage", "user"),
				).Patch("/admin/users/{id}", deps.UsersHandler.UpdateUser)

				authed.With(
					auth.RequireRole("admin"),
					auth.RequirePermission(deps.PermissionChecker, "manage", "user"),
				).Post("/admin/users/{id}/resend-invite", deps.UsersHandler.ResendInvite)
			}

			if deps.SubmissionsHandler != nil {
				authed.With(
					auth.RequirePermission(deps.PermissionChecker, "read", "record"),
				).Get("/submissions", deps.SubmissionsHandler.ListSubmissions)

				authed.With(
					auth.RequirePermission(deps.PermissionChecker, "write", "record"),
				).Post("/submissions", deps.SubmissionsHandler.CreateSubmission)

				authed.With(
					auth.RequirePermission(deps.PermissionChecker, "verify", "record"),
				).Patch("/submissions/{id}/status", deps.SubmissionsHandler.UpdateSubmissionStatus)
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
					w.Header().Set("Access-Control-Allow-Methods", "GET, PUT, POST, PATCH, DELETE, OPTIONS")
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
