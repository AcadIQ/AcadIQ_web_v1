---
name: schema-conventions
description: PostgreSQL naming, types, idempotency, indexing, and migration conventions for SSDF Module 1.
---

# Schema & Migration Conventions

1. **Naming**:
   - Use `snake_case` for all schemas, tables, columns, enums, functions, triggers, and policies.
   - Use plural table names (`tenants`, `profiles`, `role_permissions`, `element_owners`, `guest_grants`, `login_events`, `audit_log` — note `audit_log` is explicitly singular per spec).
   - Suffix indexes with `_idx` (e.g. `element_owners_tenant_element_idx`, `login_events_email_at_idx`).
2. **Types & Defaults**:
   - Primary keys: `uuid PRIMARY KEY DEFAULT gen_random_uuid()` unless `bigint GENERATED ALWAYS AS IDENTITY` is specified (`login_events`, `audit_log`).
   - Timestamps: `timestamptz NOT NULL DEFAULT now()`.
   - Dates: `date` for `valid_from` / `valid_to`.
3. **Indexes**:
   - On every tenant-scoped table, lead B-tree/unique indexes with `tenant_id` wherever queries filter by tenant.
4. **Documentation**:
   - Include concise `COMMENT ON TABLE` (and key columns/functions where helpful) statements.
   - Clearly comment `role_permissions` seed data as a default matrix to be reconciled with the requirements document.
5. **Idempotency & Supabase SQL Editor Compatibility**:
   - No `psql` meta-commands (`\c`, `\i`, `\dt`, `\echo`, etc.).
   - Use `CREATE SCHEMA IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS ...; CREATE TRIGGER ...`, `DROP POLICY IF EXISTS ...; CREATE POLICY ...`, and `DO $$ BEGIN ... EXCEPTION WHEN duplicate_object THEN NULL; END $$;` for enums/roles.
   - Never embed real secrets; use `CHANGE_ME` placeholder for `ssdf_app` password.
   - One migration file (`db/migrations/0001_module1_identity.sql`) assembled cleanly from `db/parts/*.sql`; never edit applied migrations once shipped (amend parts and re-integrate before release).
