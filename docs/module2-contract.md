# Module 2 contract: Element Registry and Data Dictionary

Status: **approved.** Being built.

Every agent reads this file before writing anything. Only the orchestrator changes it. An agent that needs a change asks; the orchestrator edits the file and tells the others.

Contents: 1 ground rules, 2 tables, 3 database rules, 4 database functions, 5 service functions, 6 HTTP endpoints, 7 error codes, 8 migration plan, 9 task list, 10 open questions.

---

## 1. Ground rules

- One college per installation. Two roles: `admin` and `owner`.
- New tables live in `public`, new functions in `app` with the prefix `dict_`. All of it is created by `db/module2.sql`.
- Paste order: `module1.sql`, `module1_rules.sql`, `module2.sql`. Each is safe to run again, alone or in order.
- `ssdf_app` gets `SELECT` only on the new tables. Every write goes through a `SECURITY DEFINER` function with `SET search_path = public, pg_temp`.
- Ids are `uuid DEFAULT gen_random_uuid()`. Times are `timestamptz`.
- Codes of attributes, derived values and formulas match `^[A-Z0-9_]{3,32}$`. Format metric codes (such as `2.4.2` or `TLR.SS`) are free text of 1 to 32 characters.
- Names must not use `frameworks` or `submissions`, which `module1.sql` uses for its legacy cleanup.

Fixed value sets (CHECK constraints and Go constants, not editable, because code depends on them):

| Set | Values |
|---|---|
| time_rule | `previous_year`, `current`, `3_year_total`, `3_year_average`, `last_5_years` |
| source | `college`, `external` |
| value_type | `count`, `amount`, `boolean`, `text`, `date` |
| metric_type | `quantitative`, `qualitative` |
| college_category | `university`, `autonomous_college`, `affiliated_college_ug`, `affiliated_college_pg`, `other` |
| format version status | `draft`, `published`, `retired` |

---

## 2. Tables

Notation: `name type`, then NN (not null) or N (nullable), default, constraints. Every table also has `created_at timestamptz NN now()`; rows written by a person have `created_by uuid N` (no foreign key, as in Module 1).

### 2.1 Settings and lists

**college_profile** (exactly one row)

| Column | Type | Null | Default | Rules |
|---|---|---|---|---|
| id | boolean | NN | true | PK, CHECK `id` |
| name | text | NN | | 2 to 200 characters |
| aishe_code | text | N | | up to 20 characters |
| address | text | N | | up to 500 characters |
| category | text | N | | college_category set. NULL means not chosen |
| updated_at | timestamptz | NN | now() | |
| updated_by | uuid | N | | |

History: each change writes old and new values to `activity_log`.

**units**: `id uuid` PK; `code text` NN unique (the unit as shown, 1 to 32 characters); `derived_only boolean` NN false; `active boolean` NN true.
Seed: `count`, `rupees`, `years`, `hours`, `kWh`, `litres`, `kg`, `tCO2e`, `yes/no`, `text`, `date`; derived only: `percent`, `ratio`, `rupees per student`.
`code` and `derived_only` cannot change once any version uses the unit. History: `activity_log`.

**attribute_groups**: `id uuid` PK; `name text` NN unique; `sort_order int` NN 0; `active boolean` NN true. Seed: Students, Faculty, Finance, Curriculum, Outcomes, Research, Institution. History: `activity_log`.

### 2.2 Common attributes

**attributes** (identity)

| Column | Type | Null | Default | Rules |
|---|---|---|---|---|
| id | uuid | NN | gen | PK |
| code | text | NN | | unique, code pattern |
| active | boolean | NN | true | |
| updated_at | timestamptz | NN | now() | |

**attribute_versions** (immutable)

| Column | Type | Null | Default | Rules |
|---|---|---|---|---|
| id | uuid | NN | gen | PK |
| attribute_id | uuid | NN | | FK attributes |
| version_no | int | NN | | >= 1, unique with attribute_id |
| name | text | NN | | 2 to 200 characters |
| definition | text | NN | | plain language, 1 to 2000 characters |
| group_id | uuid | NN | | FK attribute_groups |
| unit_id | uuid | NN | | FK units, not `derived_only` |
| value_type | text | NN | | value_type set |
| min_value | numeric | N | | numbers only |
| max_value | numeric | N | | >= min_value |
| time_rule | text | NN | | time_rule set |
| source | text | NN | | source set |
| evidence_required | boolean | NN | false | |
| not_confirmed_reason | text | N | | NULL means confirmed |
| change_note | text | NN | '' | up to 500 characters |

The current definition is the highest `version_no`. A change to `code` or `active` changes the identity row and is recorded in `activity_log`, not as a version.

### 2.3 Derived values

**derived_values**: `id` PK; `code text` NN unique; `active boolean` NN true; `updated_at`.

**derived_value_versions** (immutable): `id` PK; `derived_value_id` NN FK; `version_no int` NN, unique with derived_value_id; `name`, `formula_text` (up to 2000) NN; `unit_id` NN FK units; `time_rule` NN; `not_confirmed_reason` N; `change_note` NN ''.

**derived_value_inputs** (immutable): `id` PK; `version_id` NN FK derived_value_versions; `symbol text` NN, `^[A-Za-z][A-Za-z0-9_]{0,31}$`, unique with version_id; `attribute_id` N FK; `input_derived_id` N FK derived_values; `time_rule` NN; `sort_order int` NN 0. CHECK: exactly one of the two targets.

### 2.4 Formats and framework tree

**formats**: `id` PK; `code text` NN unique (`NIRF`, `NAAC`); `name text` NN; `active boolean` NN true.

**format_versions**

| Column | Type | Null | Default | Rules |
|---|---|---|---|---|
| id | uuid | NN | gen | PK |
| format_id | uuid | NN | | FK formats |
| edition | text | NN | | such as `2025` |
| college_category | text | NN | | college_category set |
| revision | int | NN | 1 | unique with format_id, edition, college_category |
| status | text | NN | 'draft' | status set |
| is_current | boolean | NN | false | only when published; at most one per format and category |
| copied_from | uuid | N | | FK format_versions |
| published_at | timestamptz | N | | |

A **draft** can be edited in place. A **published** version has a frozen tree and mapping list; to change them, copy it to the next revision, edit the draft, publish it. That is the version history of the tree and mappings. See question 5.

**Active content** = published and `is_current` versions whose `college_category` equals `college_profile.category`. With no category chosen, nothing is active.

**framework_nodes**

| Column | Type | Null | Default | Rules |
|---|---|---|---|---|
| id | uuid | NN | gen | PK; unique (format_version_id, id) |
| format_version_id | uuid | NN | | FK format_versions |
| parent_id | uuid | N | | FK (format_version_id, parent_id) to this table |
| level | smallint | NN | | 1 criterion or parameter, 2 key indicator or sub-parameter, 3 metric or data item |
| code | text | NN | | unique with format_version_id |
| title | text | NN | | |
| marks | numeric(8,2) | N | | >= 0; required at levels 1 and 2 |
| weight | numeric(5,4) | N | | level 1 only (NIRF 0.30) |
| metric_type | text | N | | metric_type set; required at level 3 |
| sort_order | int | NN | 0 | |
| not_confirmed_reason | text | N | | |

Level 1 has no parent; a level n node has a level n-1 parent. `marks` at level 3 may be empty, because NIRF data items carry none.

### 2.5 Mappings (attribute to code and version)

**format_mappings**: `id` PK; `format_version_id` NN FK; `attribute_id` N FK; `derived_value_id` N FK; `node_id` N FK (format_version_id, node_id); `code text` NN; `note text` NN ''.
CHECK: exactly one of `attribute_id`, `derived_value_id`. Unique on (format_version_id, code, attribute_id) and (format_version_id, code, derived_value_id). One attribute may have several codes in a version, and one code may use several attributes.

### 2.6 Formulas and parameters

**formulas**: `id` PK; `format_version_id` NN FK; `code text` NN unique with format_version_id; `node_id` N FK (format_version_id, node_id); `active boolean` NN true; `updated_at`.

**formula_versions** (immutable): `id` PK; `formula_id` NN FK; `version_no int` NN unique with formula_id; `name` NN; `result_label` NN; `description` NN ''; `formula_text` NN up to 2000; `not_confirmed_reason` N; `change_note` NN ''.

**formula_parameters** (immutable): `id` PK; `formula_version_id` NN FK; `symbol` NN unique with formula_version_id; `attribute_id` N FK; `derived_value_id` N FK; `score_node_id` N FK framework_nodes (a section score, such as TLR inside the NIRF Overall formula); `time_rule` NN; `sort_order` NN 0. CHECK: exactly one of the three targets; `score_node_id` must belong to the formula's format version.

### 2.7 Changes to data_items

| Column | Type | Null | Default | Rules |
|---|---|---|---|---|
| attribute_id | uuid | N | | FK attributes; unique where not null |
| entries_frozen | boolean | NN | false | no new or changed values |

Each entry object gains `attribute_version_id`, set by the database, never by the client.

Creating an attribute also creates its item (`framework = 'DICTIONARY'`, `code` = attribute code, no owners), so Module 1 ownership screens can assign it. A new attribute version updates the item's `title` and `unit`; old entries keep their own `attribute_version_id`.

---

## 3. Database rules

### 3.1 Who reads

| Data | Admin | Owner |
|---|---|---|
| college_profile, units, attribute_groups, formats, format_versions | all | all |
| attributes, attribute_versions | all | assigned only |
| format_mappings, framework_nodes | all | only rows mapping an assigned attribute, and those nodes' ancestors |
| derived values, formulas, parameters | all | no table access; `dict_used_in` returns names and format labels |

"Assigned" = an item with that `attribute_id` has an unrevoked, not-ended assignment for the user (`app.dict_can_read_attribute(uuid)`). A disabled user, or one with a temporary password, reads nothing. Nobody else reads anything.

### 3.2 Who writes

Admin only, through the functions in section 4. No table has an INSERT, UPDATE or DELETE grant for `ssdf_app`, `anon` or `authenticated`. RLS is enabled on every new table, and `service_role` is revoked on them.

### 3.3 Every rule twice

| Rule | App check | Database check |
|---|---|---|
| Admin only writes | `RequirePermission(manage, element)` and role = admin | `app.assert_admin()` in each function; no write grants |
| Owner scope | repository filter; role must be admin or owner | RLS policies |
| Unique code | look up before insert | unique index |
| Code pattern | Go regexp | CHECK |
| Attribute code locked once values exist | refuse if the item has entries | BEFORE UPDATE trigger on attributes |
| Derived value and formula codes fixed | no field in the update request | BEFORE UPDATE trigger |
| Versions immutable | no update endpoint | BEFORE UPDATE OR DELETE trigger on all `*_versions`, `*_inputs`, `formula_parameters` |
| Stale edit | request carries `expected_version_no` | function compares it under a row lock |
| No hard delete | no delete endpoint | BEFORE DELETE trigger on identity and version tables. Exception: nodes, mappings and formulas never published, inside a draft |
| Published format version frozen | refuse | trigger on framework_nodes and format_mappings |
| No percent or ratio attributes | unit list filtered | trigger on attribute_versions |
| Known, active parameters only | validate before save | FKs plus a check in the save function |
| No circular derived values | graph check | recursive check in the save function |
| No new or changed value on an inactive or frozen item | refuse | BEFORE UPDATE OF entries trigger on data_items |
| No new item without an attribute | submissions no longer create items | BEFORE INSERT trigger on data_items. It raises `unknown_item` only when no row has that framework and code, because it also fires for inserts that `ON CONFLICT` would skip |
| Definition version recorded | not set by the app | same entries trigger stamps `attribute_version_id` on new or changed values |
| Category change keeps values | only updates the profile | no cascade exists; delete triggers |
| Every write logged | none needed | AFTER INSERT OR UPDATE (and allowed DELETE) trigger on every dictionary table |

**Verified values** (approved Module 1 change). The entries trigger marks every entry that reaches `verified` with `was_verified`, refuses changing its value, and refuses setting it to `submitted` (`verified_value_locked`). It may still move to `needs_review` or `rejected`. `app.save_item_value` in `module1.sql` adds a new entry, not an in-place update, when the latest entry is `verified` or `was_verified`. Carry-over marks already verified entries.

The `data_items` rules are triggers, so re-running `module1.sql`, which redefines the Module 1 functions, cannot remove them.

### 3.4 activity_log

Action `dictionary.<thing>.<verb>`, such as `dictionary.attribute.created`, `.version_added`, `.deactivated`, `.reactivated`, `dictionary.format.published`, `dictionary.college.category_changed`. `target_type` is the thing, `target_id` its id. `detail` holds code, version number and changed field names; for the college profile, old and new values. No names of people, no emails, no entered values.

**Old and new values** (approved, section 8b). Every in-place change of a dictionary row also records `old` and `new`, holding only the fields that changed. A delete records `old`. Never recorded: `entries`, `created_at`, `created_by`, `updated_at`, `updated_by`. This covers flags, codes, units, groups, the college profile, formats, format versions, draft nodes and mappings, a formula's `node_id`, and the `data_items` columns that dictionary functions change (`title`, `unit`, `active`, `entries_frozen`, `attribute_id`). Immutable version tables need no `old`: the earlier version row is kept.

---

## 4. Database functions (all `app.`, all assert admin unless noted)

| Function | Returns |
|---|---|
| `dict_save_college_profile(name text, aishe text, address text, category text)` | void |
| `dict_save_unit(id uuid, code text, derived_only bool, active bool)` (NULL id creates) | uuid |
| `dict_save_group(id uuid, name text, sort int, active bool)` | uuid |
| `dict_create_attribute(code text, definition jsonb)` | uuid |
| `dict_add_attribute_version(id uuid, expected_version int, definition jsonb)` | int (new version_no) |
| `dict_rename_attribute_code(id uuid, code text)` | void |
| `dict_set_attribute_active(id uuid, active bool)` | void |
| `dict_save_derived(id uuid, code text, expected_version int, definition jsonb, inputs jsonb)` | uuid |
| `dict_set_derived_active(id uuid, active bool)` | void |
| `dict_save_format(id uuid, code text, name text, active bool)` | uuid |
| `dict_create_format_version(format uuid, edition text, category text, copy_from uuid)` | uuid |
| `dict_save_node(version uuid, id uuid, node jsonb)` / `dict_delete_draft_node(id uuid)` | uuid / void |
| `dict_save_mappings(version uuid, mappings jsonb)` (replaces the draft's list) | int |
| `dict_publish_format_version(id uuid, make_current bool)` / `dict_retire_format_version(id uuid)` | void |
| `dict_save_formula(version uuid, id uuid, code text, expected_version int, definition jsonb, parameters jsonb)` | uuid |
| `dict_set_formula_active(id uuid, active bool)` | void |
| `dict_map_item(item uuid, attribute uuid)` (carry-over: moves the link from an empty DICTIONARY item to an existing item) | void |
| `dict_can_read_attribute(id uuid)` (any user) | boolean |
| `dict_used_in(attribute uuid)` (scoped) | rows: kind, id, name, format_label |

### 4.1 JSON arguments

Keys are exactly these. Optional values are sent as `null`. Unknown keys are refused with `bad_request`.

- attribute `definition`: `name, definition, group_id, unit_id, value_type, min_value, max_value, time_rule, source, evidence_required, not_confirmed_reason, change_note`
- derived `definition`: `name, formula_text, unit_id, time_rule, not_confirmed_reason, change_note`
- derived `inputs` (array): `symbol, attribute_id, input_derived_id, time_rule`
- `node`: `parent_id, level, code, title, marks, weight, metric_type, sort_order, not_confirmed_reason`
- `mappings` (array): `attribute_id, derived_value_id, node_id, code, note`
- formula `definition`: `node_id, name, result_label, description, formula_text, not_confirmed_reason, change_note` (`node_id` is stored on the formula identity)
- formula `parameters` (array): `symbol, attribute_id, derived_value_id, score_node_id, time_rule`

Array order is stored as `sort_order`, except for mappings, which have no order (reads sort by code). With a NULL `id`, `dict_save_*` creates and ignores `code`-change and `expected_version`; otherwise `code` must be NULL or unchanged and a new version is added. `dict_save_node` with a NULL `id` creates.

Clarifications (build stage):
- Changing a derived value, formula or format code raises `code_locked`.
- A formula cannot be saved in a retired format version (`format_version_locked`); it can in a published one.
- A node from another format version gives `not_found`; a bad `score_node_id` gives `unknown_parameter`.
- Derived value names are 2 to 200 characters; `change_note` is at most 500 everywhere.
- `copy_from` must be a version of the same format (`not_found`).
- A missing `unit_id` or `group_id` gives `bad_request`.

---

## 5. Service functions for other modules

Go, package `backend/internal/dictionary`, interface `Reader`. Every call takes the acting user's id and runs under that user's row-level security. All can also return `forbidden`.

| Function | Input | Output | Errors |
|---|---|---|---|
| `AttributeByCode` | code | `Attribute` (identity, current version, unit, group) | `invalid_code`, `not_found` |
| `AttributeByID` | id | `Attribute` | `not_found` |
| `AttributeVersion` | attribute_version_id | `AttributeVersion` | `not_found` |
| `ListAttributes` | filter: q, group, format version, owner, active, cursor, limit | page of `Attribute` | `bad_request` |
| `AttributesByFormat` | format version id | list of (`Attribute`, code, node) | `not_found` |
| `AttributesHeldBy` | owner user id (an owner may only ask for themselves) | list of `Attribute` | `forbidden` |
| `ActiveFormatVersions` | none | list; empty if no category | |
| `FrameworkTree` | format version id | nested nodes | `not_found` |
| `DerivedByCode` | code | `DerivedValue` with inputs | `not_found` |
| `FormulasByFormat` | format version id | list of `Formula` with parameters | `not_found` |
| `UsedIn` | attribute id | list (kind, id, name, format label) | `not_found` |

An item that exists but is not assigned to an owner returns `not_found`, so ids cannot be probed.

### 5.1 Go signatures

Package `dictionary`. The logic agent owns it; others only import it. `ctx context.Context, userID string` come first in every method.

```go
type Reader interface {
    AttributeByCode(ctx, userID, code string) (Attribute, error)
    AttributeByID(ctx, userID, id string) (Attribute, error)
    AttributeVersions(ctx, userID, attributeID string) ([]AttributeVersion, error)
    AttributeVersion(ctx, userID, versionID string) (AttributeVersion, error)
    ListAttributes(ctx, userID string, f AttributeFilter) (AttributePage, error)
    AttributesByFormat(ctx, userID, formatVersionID string) ([]MappedAttribute, error)
    AttributesHeldBy(ctx, userID, ownerID string) ([]Attribute, error)
    Units(ctx, userID) ([]Unit, error)
    Groups(ctx, userID) ([]Group, error)
    Formats(ctx, userID) ([]Format, error)            // each with its versions
    ActiveFormatVersions(ctx, userID) ([]FormatVersion, error)
    FrameworkTree(ctx, userID, formatVersionID string) ([]Node, error)
    Mappings(ctx, userID, formatVersionID string) ([]Mapping, error)
    DerivedValues(ctx, userID) ([]DerivedValue, error)
    DerivedByCode(ctx, userID, code string) (DerivedValue, error)
    DerivedVersions(ctx, userID, derivedID string) ([]DerivedValue, error)   // admin; every version, newest first
    FormulaVersions(ctx, userID, formulaID string) ([]Formula, error)        // admin; every version, newest first
    FormulasByFormat(ctx, userID, formatVersionID string) ([]Formula, error)
    UsedIn(ctx, userID, attributeID string) ([]Usage, error)
    CollegeProfile(ctx, userID) (CollegeProfile, error)
}
```

`Writer` has one method per function in section 4, with the same names in Go style without `dict_` (`SaveCollegeProfile`, `CreateAttribute`, `AddAttributeVersion`, ... `MapItem`). Each validates its input, then calls the database function. `Repository` = `Reader` + `Writer`, built with `NewPGRepository(runner db.TxRunner)`.

Failures are `*dictionary.Error{Status int, Code, Message string}` from `dictionary.AsError(err) (*Error, bool)`, covering both app checks and database DETAIL codes from section 7.

---

## 6. HTTP endpoints (all under `/api/v1`)

Read, admin or owner (scoped):
`GET /elements`, `GET /elements/{id}`, `GET /elements/{id}/compare?from=&to=`, `GET /elements/{id}/used-in`, `GET /formats`, `GET /units`, `GET /groups`, `GET /college-profile`.

Admin only:

| Area | Endpoints |
|---|---|
| Attributes | `POST /elements`, `POST /elements/{id}/versions`, `PATCH /elements/{id}/code`, `POST /elements/{id}/deactivate`, `POST /elements/{id}/reactivate` |
| Lists | `POST /units`, `PATCH /units/{id}`, `POST /groups`, `PATCH /groups/{id}` |
| Formats | `POST /formats`, `POST /formats/{id}/versions`, `GET /format-versions/{id}/tree`, `POST` and `PATCH /format-versions/{id}/nodes`, `DELETE /format-versions/{id}/nodes/{nodeId}` (draft only), `PUT /format-versions/{id}/mappings`, `POST /format-versions/{id}/publish`, `POST /format-versions/{id}/retire` |
| Derived | `GET`, `POST /derived-values`, `POST /derived-values/{id}/versions`, `POST /derived-values/{id}/deactivate` |
| Formulas | `GET`, `POST /formulas`, `POST /formulas/{id}/versions`, `POST /formulas/{id}/deactivate` |
| College | `PUT /college-profile` |
| Carry-over | `POST /items/{id}/map` |

Versions, admin only: `GET /derived-values/{id}/versions`, `GET /derived-values/{id}/compare?from=&to=`, `GET /formulas/{id}/versions`, `GET /formulas/{id}/compare?from=&to=`. `from` and `to` are version numbers; the response has the same shape as the attribute compare. An owner gets `forbidden`; an unknown id or version gets `not_found`.

Also: `POST /derived-values/{id}/reactivate`, `POST /formulas/{id}/reactivate`, `PATCH /formats/{id}` (name, active).

Bodies and responses (build stage): lists return `{items}`. Attribute create `{code, definition}`; new version `{expected_version_no, definition}`; derived values add `inputs`; formulas take `format_version_id` and `parameters`, on `/versions` too. `PATCH .../nodes` takes `id` and every node field. `PATCH` on units and groups and `PUT /college-profile` take every field. `GET /elements/{id}` includes `versions`; `compare` takes version numbers; the tree endpoint includes `mappings`. Wrong current passwords count towards the sign-in failure limit. A temporary-password user sees `INSTITUTION_NAME`.

The mocked `PATCH /elements/{id}` is dropped: every definition change is a new version.

Profile: `GET /profile/me` already exists and gains `username` and `last_login_at`. Password change: see question 3.

`auth/middleware.go`: give `owner` `read` on `element`. Module 2 handlers also require role admin or owner.

---

## 7. Error codes

Body: `{"error": code, "message": text}`. Database functions raise the SQLSTATE with the code in DETAIL, as Module 1 does.

| Code | SQLSTATE / HTTP | Message |
|---|---|---|
| `bad_request` | P0400 / 400 | The request is not valid. |
| `invalid_code` | P0400 / 400 | Use 3 to 32 capital letters, digits or underscores. |
| `unit_not_allowed` | P0400 / 400 | This unit is only for calculated values, or is switched off. |
| `unknown_parameter` | P0400 / 400 | A parameter does not match any attribute or calculated value. |
| `inactive_parameter` | P0400 / 400 | A parameter uses something that is deactivated. |
| `duplicate_symbol` | P0400 / 400 | Each symbol can be used only once. |
| `circular_dependency` | P0400 / 400 | These calculated values depend on each other. |
| `invalid_tree` | P0400 / 400 | This entry does not fit at this level of the framework. |
| `forbidden` | P0403 / 403 | Only an administrator can do this. |
| `not_found` | P0404 / 404 | That record was not found. |
| `duplicate_code` | P0409 / 409 | This code is already used. |
| `code_locked` | P0409 / 409 | Values exist for this code, so it cannot change. |
| `version_conflict` | P0409 / 409 | Someone else changed this. Reload and try again. |
| `format_version_locked` | P0409 / 409 | This version is published. Copy it to make changes. |
| `delete_not_allowed` | P0409 / 409 | This cannot be deleted. Deactivate it instead. |
| `duplicate_mapping` | P0409 / 409 | This code is already mapped to that attribute. |
| `item_already_linked` | P0409 / 409 | That attribute already has an item with owners or values. |
| `item_inactive` | P0409 / 409 | This item is deactivated and takes no new values. |
| `item_frozen` | P0409 / 409 | This old percentage or ratio item takes no new values. |
| `unit_locked` | P0409 / 409 | Values exist, so the unit and type cannot change. |
| `unit_mismatch` | P0409 / 409 | This item's values use a different unit from the attribute. |
| `verified_value_locked` | P0409 / 409 | A verified value cannot be reopened. Save a new value instead. |
| `unknown_item` | P0404 / 404 | There is no item with this code. Ask an administrator to add it. |
| `invalid_value` | P0400 / 400 | This value does not fit the attribute's type or range. |
| `evidence_required` | P0400 / 400 | Add an evidence note for this value. |
| `calculated_value` | P0409 / 409 | This is a calculated value. Enter the values it is calculated from. |
| `values_do_not_fit` | P0409 / 409 | Some values on this item do not fit the attribute. Correct or reject them first. |

Password change adds `current_password_wrong` (400, "Your current password is not correct."), rate limited like sign-in.

---

## 8. Migration plan

Nothing runs until approved.

### 8.1 Files

| File | Purpose |
|---|---|
| `db/module1.sql` | The one edit to an existing script (decision 1) |
| `db/module2.sql` | New tables, functions, triggers, policies, the two `data_items` columns |
| `db/module2_carry_over.sql` | One-time handling of existing rows |
| `db/module2_down.sql` | Reversal |

### 8.2 Making module1.sql safe to re-run

- Replace `DROP SCHEMA app CASCADE` with `CREATE SCHEMA IF NOT EXISTS app`.
- Make its own objects repeatable: `CREATE OR REPLACE` or `DROP ... IF EXISTS` for its views, functions, triggers and the two `data_items` constraints.
- Run the legacy move and `DROP TABLE` block only when an earlier Module 1 table or `users.role` is present.
- Insert the 17 starter items only when `data_items` is empty and Module 2 is not installed.

### 8.3 Carry-over of data_items

1. A report, changing nothing: each row with its unit, number of assignments and entries, and the planned action.
2. Rows with no assignments ever and no entries: `active = false`.
3. Rows with unit `%` or `ratio`: `entries_frozen = true`.
4. All other rows stay as they are, with `attribute_id` NULL.
5. An admin maps rows to attributes one at a time (`dict_map_item`). Existing entries get no `attribute_version_id`, because no definition was in force when they were saved.
6. Each change writes a `migration.*` row to `activity_log` with the old value.

No row and no entry is deleted.

### 8.4 Reversal

`module2_down.sql` stops if any DICTIONARY item has entries. Otherwise it restores `active` from the `migration.*` rows, deactivates DICTIONARY items, drops the two triggers and two columns, then drops the Module 2 tables and functions. It deletes no `data_items` row. It does lose the dictionary content, so it is meant for before real use. The `attribute_version_id` keys left in entries are ignored by Module 1. The `module1.sql` change stays.

### 8.5 Test on a copy

1. You export the live database (`pg_dump`, data included). I restore it into a local PostgreSQL with the stand-in `auth` schema from `db/tests/01_stub_auth.sql`.
2. Record row counts and a checksum of `owners` and `entries` per item.
3. Run module1, rules, module2, carry-over. Run all three scripts a second time.
4. Check: counts and checksums unchanged; report matches actions.
5. Run down, check again, then run up again.
6. Delete the copy, which holds personal data.

`db/tests/run_tests.ps1` also gets a Module 2 database on every run. The existing "three tables" tests stay, because they use a Module 1 database.

---

## 8a. Rules added after review

- A new attribute version renames and re-units only `DICTIONARY` items. Mapped old items keep their title and unit. (Replaces the last sentence of 2.7 for them.)
- Once an attribute's item has entries, its `unit_id` and `value_type` cannot change (`unit_locked`). App and database.
- `dict_map_item` refuses an item with entries whose unit differs from the attribute's unit code (`unit_mismatch`), and any non-DICTIONARY item whose unit is `%`, `percent` or `ratio` (`item_frozen`).
- Those old `%`/`ratio` items take no new or changed values even if the carry-over has not run.
- `units.derived_only` never changes (`code_locked`). `%`, `percent`, `percentage`, `ratio`, `rupees per student` cannot be a non-derived unit.
- `dict_` writers use `app.dict_is_admin()`, so re-running `module1.sql` alone does not loosen them.
- Non-admins never see draft format versions, their nodes or mappings.
- An entry is re-stamped with the current definition when its status moves to `draft` or `submitted`.
- `item_inactive`, `item_frozen`, `verified_value_locked` and `unknown_item` are checked in the app too.
- A deactivated format is not active content.

## 8b. Changes approved after the build

**Entered values are checked, in the app and in the database.** Applies to items with an `attribute_id`, against the current attribute version.

| value_type | Accepted text |
|---|---|
| `count` | digits only: `^[0-9]+$` |
| `amount` | `^-?[0-9]+(\.[0-9]+)?$`, no commas, spaces or exponent |
| `boolean` | `yes` or `no`, any case |
| `text` | anything not blank |
| `date` | `YYYY-MM-DD`, a real calendar date |

- `min_value` and `max_value` apply to `count` and `amount`, inclusive. Failure of type or range: `invalid_value`.
- Checked whenever the database stamps the entry with a definition version: the value, evidence or submitter is new or changed, or the entry moves to `draft` or `submitted`. So an old value is never recorded under a definition it does not fit. So `verify` and `reject` of an existing value still work, and old values are never rewritten.
- With `evidence_required`, an entry that is new, changed or moving status needs a non-blank evidence note unless its status is `draft`, `verified`, `rejected` or `needs_review`: that is, `submitted` needs it (`evidence_required`).
- The order of refusals: `item_inactive`, `item_frozen`, `verified_value_locked`, then `invalid_value`, then `evidence_required`.

**One code space.** An attribute and a derived value cannot have the same code (`duplicate_code`). Database: a trigger on both tables, safe against two writes at once. App: look up before saving.

**Typing a calculated value** gives `calculated_value` instead of `unknown_item`: when no `data_items` row has that framework and code, and the code is a derived value's code, or a code mapped to a derived value in a published, current version of the format whose code equals the framework. Database (`data_items` insert trigger) and app.

**Mapping an old item** (`dict_map_item`) refuses any difference between the item's unit and the attribute's unit code, with or without entries (`unit_mismatch`). Replaces the second half of that rule in 8a. When both apply, `item_already_linked` is raised before `unit_mismatch`, in the app and in the database.

**Mapping checks the values already there** (`values_do_not_fit`). `dict_map_item` refuses an item when any of its entries does not fit the current attribute version's type and range. Entries that are `rejected`, `verified` or marked `was_verified` are not looked at, so rejecting or correcting a value always unblocks the mapping. Evidence notes are not looked at. Raised after `unit_mismatch`. App and database.

---

## 9. Task list

### 9.1 File ownership

| Agent | May change |
|---|---|
| Orchestrator | `docs/module2-contract.md`, `.claude/`, READMEs |
| Data | `db/module1.sql`, `db/module2*.sql` |
| Logic | `backend/internal/dictionary/**` (not tests) |
| Seed | `backend/cmd/seed-dictionary/**` (not tests), `db/seed/**` |
| Service | `backend/internal/dictionaryapi/**`, `backend/internal/profile/**`, `backend/cmd/server/main.go`, `backend/internal/auth/{middleware,handler}.go`, `backend/internal/admin/**`, `backend/internal/overview/{repository,handler,types}.go`, `backend/internal/ownership/{errors,types,repository}.go`, `backend/internal/submissions/{handler,types,repository}.go` (not tests) |
| Test | `db/tests/**`, every `*_test.go`, `frontend/**/*.test.*`, `frontend/e2e/**` |
| Review | nothing |

### 9.2 Tasks and order

| # | Task | Owner | After | Days |
|---|---|---|---|---|
| D1 | Make module1.sql safe to re-run | Data | approval | **Data design 1.5** |
| D2 | Tables, constraints, triggers, RLS, grants | Data | D1 | |
| D3 | `dict_` functions | Data | D2 | |
| D4 | Carry-over and down scripts | Data | D2 | |
| T1 | Database tests: re-run safety, RLS, each rule in 3.3, log rows, carry-over, down | Test | contract (runs after D3) | |
| L1 | Types, constants, validation, errors | Logic | approval | **Logic 2** |
| L2 | Repository for attributes, versions, lists | Logic | L1, D3 | |
| L3 | Derived values and formulas, cycle check | Logic | L1, D3 | |
| L4 | Format versions, tree, mappings, category | Logic | L1, D3 | |
| T2 | Logic tests | Test | L1 to L4 | |
| S1 | Reader service functions | Service | L2 to L4 | **Services 1.5** |
| S2 | Admin edit endpoints, routes, owner permission | Service | L2 to L4 | |
| S3 | Profile and college endpoints, password change, college name | Service | D3, questions 3 and 4 | |
| S4 | Module 1 fixes in Go: new error codes, submissions refusal | Service | D3 | |
| T3 | Endpoint tests, including owner refused | Test | S1 to S4 | |
| E1 | Seed file format, loader, dry run, runs twice safely | Seed | L2 | **Seed loader 1** |
| E2 | Split list of the 25 attributes for your approval | Seed | approval | |
| E3 | NIRF 2025 University content, 9 derived values, 18 formulas; NAAC draft | Seed | E1, E2 approved | |
| T4 | Seed checks: counts, second run changes nothing | Test | E3 | |
| R1 | Review after D, after L, after S and E | Review | each stage | |
| G1 | Fix stale `.claude/` guidance, separate commit | Orchestrator | any time | |

Parallel: D1 to D4, L1, E2, G1 and writing T1 can start together. L2, L3 and L4 run together once D3 is in. S1 to S4 run together. E1 runs beside S.

Not in this day plan: moving the screens to the API, the two profile pages, and deleting the mock layer (question 8). The admin set-password feature is Part 4.

---

## 10. Decisions on the open questions (approved)

1. Old `%` and `ratio` rows stay unmapped and frozen.
2. New items show `DICTIONARY` as framework. Values are entered from the workspace. The overview form and cards are left until Modules 9 and 10.
3. `POST /auth/change-password` takes `current_password`, required except during the forced change.
4. The college profile name replaces `INSTITUTION_NAME` in header, overview and emails, with the variable as fallback.
5. Published format versions are frozen; drafts are edited in place and logged.
6. Inactive and frozen items: verify or reject existing values only.
7. Verified values cannot be reopened (see 3.3).
8. A Screens agent may own `frontend/`, **after the person agrees it with Bhargav**. Not started.
9. **Open:** whether the live database holds real values, and the export. Nothing runs against the live database until answered.
10. NAAC draft: official manual if supplied, otherwise load as is, marked not confirmed.
