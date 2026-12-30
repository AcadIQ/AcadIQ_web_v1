package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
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
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/dictionary"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/dictionaryapi"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/mailer"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/overview"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/ownership"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/profile"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/submissions"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/users"
)

// vercelResetHold is how long every forgot-password reply takes on Vercel, which may pause
// the process once it has replied. It covers the usual time to store and email a link.
const vercelResetHold = 3 * time.Second

// DBPinger checks database readiness for /healthz.
type DBPinger interface {
	Ping(ctx context.Context) error
}

// Dependencies wires all HTTP handlers and middleware components for the router.
type Dependencies struct {
	Logger             *slog.Logger
	AllowedOrigins     []string
	TrustedCIDRs       []*net.IPNet
	OnVercel           bool
	Pinger             DBPinger
	Verifier           auth.TokenVerifier
	GateRepo           auth.GateRepository
	PermissionChecker  auth.PermissionChecker
	AuthHandler        *auth.Handler
	OverviewHandler    *overview.Handler
	AdminHandler       *admin.Handler
	UsersHandler       *users.Handler
	SubmissionsHandler *submissions.Handler
	OwnershipHandler   *ownership.Handler
	DictionaryHandler  *dictionaryapi.Handler
	DenialRecorder     auth.DenialRecorder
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
	names  profile.Names
}

func (a usersMailerAdapter) SendInvite(ctx context.Context, msg users.InviteMessage) error {
	// The invitee may not read the college profile yet, so it is read as the inviting admin.
	if claims, ok := auth.ClaimsFromContext(ctx); ok {
		if name := a.names.ForUser(ctx, claims.UserID); name != "" {
			msg.InstitutionName = name
		}
	}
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

type resetMailerAdapter struct {
	client mailer.Mailer
	names  profile.Names
}

func (a resetMailerAdapter) SendPasswordReset(ctx context.Context, msg auth.PasswordResetMessage) error {
	return a.client.SendPasswordReset(ctx, mailer.PasswordResetEmail{
		ToEmail:         msg.ToEmail,
		FullName:        msg.FullName,
		InstitutionName: a.names.ForEmail(ctx, msg.ToEmail),
		ResetURL:        msg.ResetURL,
		IdempotencyKey:  msg.IdempotencyKey,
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

	if cfg.Env != "development" && !cfg.OnVercel && len(cfg.TrustedProxyCIDRs) == 0 {
		logger.Warn("TRUSTED_PROXY_CIDRS is empty: behind a proxy, all users would share one address and one sign-in limit")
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
	deps := newDependencies(cfg, runner, newMailer(cfg, logger), logger)
	router := NewRouter(deps)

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
	if err := deps.AuthHandler.WaitBackground(shutdownCtx); err != nil {
		logger.Warn("background work did not finish before shutdown", "error", err)
	}
	logger.Info("acadiq server stopped cleanly")
}

// newMailer sends through Gmail when both Gmail settings are present, otherwise through Resend.
func newMailer(cfg config.Config, logger *slog.Logger) mailer.Mailer {
	if cfg.GmailUser != "" && cfg.GmailAppPassword != "" {
		logger.Info("sending email through Gmail")
		return mailer.NewGmailMailer(cfg.GmailUser, cfg.GmailAppPassword)
	}
	if cfg.GmailUser != "" || cfg.GmailAppPassword != "" {
		logger.Warn("set both GMAIL_USER and GMAIL_APP_PASSWORD to send through Gmail; using Resend")
	}
	return mailer.NewResendMailer(cfg.ResendAPIKey, cfg.ResendFromEmail)
}

// newDependencies builds every repository and handler from the configuration.
func newDependencies(cfg config.Config, runner *db.PoolRunner, mail mailer.Mailer, logger *slog.Logger) Dependencies {
	verifier := auth.NewVerifier(auth.VerifierOptions{
		JWTSecret:   cfg.SupabaseJWTSecret,
		JWKSURL:     cfg.SupabaseJWKSURL,
		SupabaseURL: cfg.SupabaseURL,
	})
	permChecker := auth.NewPGPermissionChecker(runner)
	authRepo := auth.NewPGRepository(runner)
	authProvisioner := auth.NewSupabaseAuthProvisioner(cfg.SupabaseURL, cfg.SupabaseServiceRoleKey, cfg.SupabaseAnonKey, nil)

	names := profile.NewNames(runner, cfg.InstitutionName)

	var resetHold time.Duration
	if cfg.OnVercel {
		resetHold = vercelResetHold
	}
	authHandler := auth.NewHandler(auth.HandlerOptions{
		Repo:          authRepo,
		Provisioner:   authProvisioner,
		TrustedCIDRs:  cfg.TrustedProxyCIDRs,
		MaxFailures:   cfg.LoginMaxFailures,
		MaxFailuresIP: cfg.LoginMaxFailuresIP,
		LockoutWindow: cfg.LoginLockoutWindow,
		ResetMailer:   resetMailerAdapter{client: mail, names: names},
		ResetURL:      cfg.AppResetURL,
		ResetHold:     resetHold,
		Logger:        logger,
	})
	overviewHandler := overview.NewHandler(overview.NewPGRepository(runner, cfg.InstitutionName, cfg.ReportingCycle))
	adminHandler := admin.NewHandler(admin.NewPGRepository(runner, cfg.InstitutionName))
	usersRepo := users.NewPGRepository(runner)
	usersHandler := users.NewHandler(users.HandlerOptions{
		Repo:            usersRepo,
		AuthAdmin:       usersAuthAdminAdapter{provisioner: authProvisioner},
		Mailer:          usersMailerAdapter{client: mail, names: names},
		InstitutionName: cfg.InstitutionName,
		LoginURL:        cfg.AppLoginURL,
		TempPasswordTTL: cfg.TempPasswordTTL,
		Logger:          logger,
	})
	submissionsHandler := submissions.NewHandler(submissions.NewPGRepository(runner))
	ownershipHandler := ownership.NewHandler(ownership.HandlerOptions{
		Repo:   ownership.NewPGRepository(runner, cfg.ReportingCycle),
		Users:  usersRepo,
		Logger: logger,
	})

	return Dependencies{
		Logger:             logger,
		AllowedOrigins:     cfg.AllowedOrigins,
		TrustedCIDRs:       cfg.TrustedProxyCIDRs,
		OnVercel:           cfg.OnVercel,
		Pinger:             runner,
		Verifier:           verifier,
		GateRepo:           authRepo,
		PermissionChecker:  permChecker,
		AuthHandler:        authHandler,
		OverviewHandler:    overviewHandler,
		AdminHandler:       adminHandler,
		UsersHandler:       usersHandler,
		SubmissionsHandler: submissionsHandler,
		OwnershipHandler:   ownershipHandler,
		DictionaryHandler:  dictionaryapi.NewHandler(dictionary.NewPGRepository(runner)),
		DenialRecorder:     authRepo,
	}
}

// NewRouter constructs the chi HTTP router with security, CORS, compression, and RBAC routes.
func NewRouter(deps Dependencies) http.Handler {
	r := chi.NewRouter()

	r.Use(requestID)
	if deps.OnVercel {
		r.Use(auth.VercelClientIPMiddleware())
	} else {
		r.Use(auth.ClientIPMiddleware(deps.TrustedCIDRs))
	}
	r.Use(requestMeta)
	r.Use(auth.SecurityHeaders())
	r.Use(requestLogger(deps.Logger))
	r.Use(middleware.Recoverer)
	r.Use(corsMiddleware(deps.AllowedOrigins))
	r.Use(middleware.Compress(5))

	r.Get("/", func(w http.ResponseWriter, _ *http.Request) {
		httpx.WriteJSON(w, http.StatusOK, map[string]string{"service": "AcadIQ API", "health": "/healthz"})
	})
	r.Get("/healthz", healthzHandler(deps.Pinger))

	r.Route("/api/v1", func(api chi.Router) {
		if deps.AuthHandler != nil {
			api.Post("/auth/login", deps.AuthHandler.Login)
			api.Post("/auth/forgot-password", deps.AuthHandler.ForgotPassword)
			api.Post("/auth/reset-password", deps.AuthHandler.ResetPassword)
		}

		api.Group(func(authed chi.Router) {
			authed.Use(auth.Authenticate(deps.Verifier))
			if deps.DenialRecorder != nil {
				authed.Use(auth.RecordDenials(deps.DenialRecorder))
			}
			authed.Use(auth.RequirePasswordChanged(deps.GateRepo))

			// Permission checks read the role from the database, never from the token.
			manageUsers := auth.RequirePermission(deps.PermissionChecker, "manage", "user")
			manageOwnership := auth.RequirePermission(deps.PermissionChecker, "manage", "ownership")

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

			if deps.UsersHandler != nil {
				authed.With(manageUsers).Get("/admin/users", deps.UsersHandler.ListUsers)

				authed.With(manageUsers).Post("/admin/users", deps.UsersHandler.CreateUser)

				authed.With(manageUsers).Patch("/admin/users/bulk", deps.UsersHandler.BulkUpdateUsers)
				authed.With(manageUsers).Patch("/admin/users/{id}", deps.UsersHandler.UpdateUser)
				authed.With(manageUsers).Delete("/admin/users/{id}", deps.UsersHandler.DeleteUser)

				authed.With(manageUsers).Post("/admin/users/{id}/resend-invite", deps.UsersHandler.ResendInvite)
			}

			if deps.OwnershipHandler != nil {
				h := deps.OwnershipHandler
				authed.Get("/profile/me", h.GetProfile)
				authed.With(manageUsers).Get("/admin/users/{id}", h.GetUserDetail)

				authed.With(manageOwnership).Get("/admin/ownership", h.ListOwnership)
				authed.With(manageOwnership).Post("/admin/ownership/assign", h.Assign)
				authed.With(manageOwnership).Post("/admin/ownership/{id}/end", h.End)
				authed.With(manageOwnership).Post("/admin/handover/preview", h.PreviewHandover)
				authed.With(manageOwnership).Post("/admin/handover/execute", h.ExecuteHandover)

				authed.With(
					auth.RequireAnyPermission(
						deps.PermissionChecker,
						auth.Permission{Action: "read", Resource: "record"},
						auth.Permission{Action: "read", Resource: "snapshot"},
					),
				).Get("/workspace/items", h.ListWorkspace)
				authed.With(
					auth.RequirePermission(deps.PermissionChecker, "write", "record"),
				).Put("/workspace/items/{id}", h.SaveValue)
				authed.With(
					auth.RequirePermission(deps.PermissionChecker, "verify", "record"),
				).Post("/workspace/items/{id}/verify", h.VerifyValue)
			}

			if deps.DictionaryHandler != nil {
				deps.DictionaryHandler.Routes(authed, deps.PermissionChecker)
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

// requestID gives every request a short reference code, returned in X-Request-Id so a
// person can quote it when asking for help. A code sent by the client is ignored.
func requestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b [6]byte
		_, _ = rand.Read(b[:])
		id := hex.EncodeToString(b[:])
		w.Header().Set("X-Request-Id", id)
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), middleware.RequestIDKey, id)))
	})
}

// requestMeta hands the client IP and reference code to the database for the activity log.
func requestMeta(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip, _ := auth.ClientIPFromContext(r.Context())
		next.ServeHTTP(w, r.WithContext(db.WithRequestMeta(r.Context(), ip, middleware.GetReqID(r.Context()))))
	})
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
					w.Header().Set("Access-Control-Expose-Headers", "X-Request-Id, Retry-After")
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
