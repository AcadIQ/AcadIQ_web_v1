# AcadIQ Institutional Intelligence Platform

Monorepo organized into two primary workspaces:

- [`frontend/`](./frontend) — Next.js 16 (App Router, TypeScript, Tailwind CSS v4) web interface. Currently implements **Module 01: Institutional Overview** (`/dashboard`) and navigation shell for Modules `01–15`.
- [`backend/`](./backend) — Go (`1.26+`) backend workspace reserved for the Institutional Data Layer REST APIs (`GET /api/v1/institutional/overview`, validation pipelines, and evidence services).

## Quick Start (Frontend)

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000/dashboard` for Module 01 (`Institutional Overview`).

## Verification (Frontend)

```powershell
cd frontend
npm test
npx tsc --noEmit
npm run lint
npm run build
```
