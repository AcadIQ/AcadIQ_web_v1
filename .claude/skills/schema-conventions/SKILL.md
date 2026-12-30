---
name: schema-conventions
description: PostgreSQL naming, types, re-run safety and migration conventions for SSDF.
---

# Schema and migration conventions

1. **Files**, pasted into the Supabase SQL Editor in this order: `db/module1.sql`, `db/module1_rules.sql`, `db/module2.sql`. There is no `db/migrations/` or `db/parts/`.
2. **Re-run safety**: every script runs again without error, alone, and never drops another script's objects. No `psql` meta-commands. One transaction per script.
3. **Naming**: `snake_case`, plural tables. Module 2 functions start with `app.dict_`. Do not name a table `frameworks` or `submissions` (legacy cleanup in `module1.sql`).
4. **Types**: `uuid DEFAULT gen_random_uuid()` keys (`activity_log` uses identity), `timestamptz` times, `date` for assignment dates.
5. **Secrets**: none; `CHANGE_ME` is the placeholder for the `ssdf_app` password.
6. **Contracts**: `db/CONTRACT.md` and `docs/module1-*/CONTRACT.md` for Module 1, `docs/module2-contract.md` for Module 2.
