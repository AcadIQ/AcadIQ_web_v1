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

- Public architecture & framework crosswalk overview at `/`.
- Executive single-pane dashboard (Module 01: Institutional Overview) at `/dashboard` and 15 registered platform modules at `/dashboard/[module]`.
- Platform Admin Control Center at `/dashboard/admin` inside `DashboardShell`, backed by live browser persistence (`localStorage`) synced across `/dashboard` and `/dashboard/[module]` until the Go backend REST API (`backend/`) is connected.

## Capabilities and Constraints

- 15 registered platform modules (`01–15`) across Core Intelligence, Domain Modules, and Cross-Cutting capabilities.
- 5-level sequential validation pipeline (Format, Plausibility, Cross-System Agreement, Historical Consistency, Evidence Sufficiency) and 7 institutional intake channels.
- Next.js 16 App Router frontend (`frontend/`) with TypeScript, Tailwind CSS v4, and Vitest unit/component tests; Go backend (`backend/`) reserved for Phase 2 REST API integration (`GET /api/v1/institutional/overview`).
- Undecided: authentication, role-based access enforcement, and persistent server-side database writes for admin mutations (currently scoped to live browser `localStorage` state with baseline reset).

## Brand Commitments

- Brand name: **AcadIQ** (`Institutional Intelligence`).
- Primary palette: Primary Blue `#011F7B`, Brand Blue `#154CB3`, Accent Gold `#FFBA09`, Background `#F8FAFC`, Surface `#FFFFFF`, Text Primary `#0F172A`, Text Muted `#64748B`, Border `#E2E8F0`.
- Typography: IBM Plex Sans and JetBrains Mono (`tabular-nums` on numeric metrics and codes).

## Evidence on Hand

- Mock overview payload and framework readiness baselines in `frontend/src/data/overviewMock.ts`.
- Framework crosswalk, 15 module definitions, 5 validation levels, and 8 domain owners in `frontend/src/data/acadiqData.ts` and `frontend/src/data/modulesRegistry.ts`.

## Product Principles

- Record once, derive everywhere via versioned framework rules.
- Human approval boundary before any figure or narrative enters official submissions.
- High-contrast, scannable Operate-mode interfaces with explicit status, validation, and reset recovery paths.
