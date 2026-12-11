# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

University IQAC coordinators, institutional leadership, ranking cells, accreditation leads, and platform administrators managing higher-education compliance and reporting across frameworks (NAAC, NIRF, AQAR, THE/QS Sustainability, UI GreenMetric, AASHE STARS).

## Product Purpose

AcadIQ is a unified higher-education institutional intelligence platform that records every institutional fact once as an atomic data element, validates it through a 5-level quality pipeline, links traceable evidence documents, and derives multi-framework indicators using versioned rules.

## Positioning

Instead of reconciling conflicting spreadsheets separately for NAAC, NIRF, AQAR, and ESG disclosures, AcadIQ maintains a single source of truth with complete lineage from institutional channels (ERP/SIS, HRMS, finance ledgers, research APIs, campus sensors, and scanned PDFs) through human-approved reporting drafts.

## Operating Context

- Institutional authentication portal at `/login` (and `/`) backed by the Go API login proxy (`POST /api/v1/auth/login`), Cloudflare Turnstile human verification, brute-force lockout, and forced first-login password reset (`ChangePasswordView` / `POST /api/v1/auth/change-password`).
- Executive single-pane dashboard (Module 01: Institutional Overview) at `/dashboard` and 15 registered platform modules at `/dashboard/[module]`.
- Platform Admin Control Center & User Management at `/dashboard/admin` inside `DashboardShell`, managing single-university user provisioning against PostgreSQL/Supabase (`public.users`, `public.login_events`, `public.audit_log`) while Module 1 overview, control-state, and submissions serve baseline/in-memory defaults until Module 1 domain tables are added.

## Capabilities and Constraints

- 15 registered platform modules (`01–15`) across Core Intelligence, Domain Modules, and Cross-Cutting capabilities.
- 5-level sequential validation pipeline (Format, Plausibility, Cross-System Agreement, Historical Consistency, Evidence Sufficiency) and 7 institutional intake channels.
- Admin-provisioned user onboarding: no public self-signup; admins invite users with CSPRNG 16-character temporary passwords delivered via Resend (with 24h TTL and forced first-login password change), while initial apex-admin setup uses `backend/cmd/bootstrap-admin`.
- RBAC and PostgreSQL Row-Level Security (RLS): 5 roles (`admin`, `owner`, `reviewer`, `viewer`, `guest`) enforced via live database checks on `public.users` (`PGPermissionChecker`) and transaction-local `app.user_id` under least-privilege role `ssdf_app`.
- Next.js 16 App Router + React 19 frontend (`frontend/`) with TypeScript, Tailwind CSS v4, and Vitest unit/component tests; Go `1.26+` REST API (`backend/`) with `chi`, `pgx`, and PostgreSQL 15+ / Supabase Auth (`db/0001_module1_supabase.sql`).
- Operational caveats: before verifying custom domain SPF/DKIM/DMARC records in Resend, `onboarding@resend.dev` only delivers to the Resend account owner's verified email address (`invite_status = 'failed'` surfaces a non-fatal warning until resent); self-service "forgot password" is out of scope (admin "Resend invite" handles pending/expired invites).

## Brand Commitments

- Brand name: **AcadIQ** (`Institutional Intelligence`).
- Primary palette: Primary Blue `#011F7B`, Brand Blue `#154CB3`, Accent Gold `#FFBA09`, Background `#F8FAFC`, Surface `#FFFFFF`, Text Primary `#0F172A`, Text Muted `#64748B`, Border `#E2E8F0`.
- Typography: IBM Plex Sans and JetBrains Mono (`tabular-nums` on numeric metrics and codes).

## Evidence on Hand

- Canonical contracts and threat model in `docs/auth-provisioning/CONTRACT.md`, `docs/auth-provisioning/SECURITY.md`, and `db/CONTRACT.md`.
- Framework crosswalk, 15 module definitions, validation baselines, and control defaults in `frontend/src/data/`.
- Go backend test suites (`backend/internal/*`, `backend/cmd/bootstrap-admin`, `backend/e2e`), Next.js Vitest suites (`frontend/src/**/*.test.ts*`), and PostgreSQL RLS/contract tests (`db/tests/run_tests.ps1`).

## Product Principles

- Record once, derive everywhere via versioned framework rules.
- Human approval boundary before any figure or narrative enters official submissions.
- Admin-only identity provisioning with least-privilege database isolation and zero-leak credential handling.
- High-contrast, scannable Operate-mode interfaces with explicit status, validation, and reset recovery paths.
