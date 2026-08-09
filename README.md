# ERP Core — Metadata-Driven Form Builder (Session 1: Foundation)

A metadata-driven form builder: admins define **Entities** and **Parameters**
(fields) at runtime, and the app generates validation, grids, and CRUD for
them with zero code changes. Seeded with a retail-bank fixture (`R_Bank`) to
prove the engine is domain-agnostic — nothing about banking is hard-coded in
`lib/` or `app/`.

This is **session 1 of a multi-session build**. It delivers the schema, the
field-type registry with runtime Zod generation, and Entity CRUD + Records
Grid screens — fully working end-to-end. The Form Builder, Effects engine,
Transaction ledger, and Reports are later sessions (see "What's not here yet"
below).

## Stack

Next.js 16 (App Router) · TypeScript strict · Drizzle ORM + Postgres ·
Zod (runtime-generated from field metadata) · shadcn/ui (Base UI primitives)
+ Tailwind · TanStack Table · dnd-kit · decimal.js · bcryptjs + jose (auth)

## Setup

### 1. Get a Postgres database

Any reachable Postgres 13+ instance works — a free [Neon](https://neon.tech)
or [Supabase](https://supabase.com) project, a local install, or Docker:

```bash
docker run --name erp-postgres -e POSTGRES_PASSWORD=postgres -p 5432:5432 -d postgres:16
```

### 2. Configure environment

```bash
cp .env.example .env.local
```

Fill in `DATABASE_URL` and `SESSION_SECRET` (generate one with
`openssl rand -base64 32`, or any long random string for local dev).

### 3. Install, migrate, seed

```bash
npm install
npm run db:migrate
npm run db:seed
```

The seed script creates:

- **Entities**: `Account Holder` (UID, Name, NID, Acc. No, Cur. Balance) and
  `Money` (Currency, Current Balance — a singleton control account).
- **Records**: Souvik (30,000), Shafayet (50,000), Nirjon (60,000), and the
  `Money` singleton (BDT 140,000) — the control-account invariant
  (30,000 + 50,000 + 60,000 = 140,000) holds as seeded data.
- **Users** (see console output for exact passwords, or the table below).

Re-running `npm run db:seed` is safe — it only inserts what's missing.

### 4. Run

```bash
npm run dev
```

Visit `http://localhost:3000`, sign in, and go to **Entities**.

## Seeded users

| Email | Role | Password |
|---|---|---|
| admin@rbank.test | admin | admin12345 |
| operator@rbank.test | operator | operator12345 |
| viewer@rbank.test | viewer | viewer12345 |

`admin` can create/edit entities and parameters. `admin` and `operator` can
create/edit/delete records. `viewer` is read-only. These roles are enforced
server-side in `lib/services/*` (not just hidden in the UI) — the same checks
run whether a request comes from a Server Action or the REST API under
`/api/entities/...`.

## What's here

- **Entity Page** (`/entities`) — every data model in the workspace, with
  record counts and a `+ Entity` creator.
- **Entity Detail** (`/entities/[key]`) — the parameter list with drag
  reorder and an `Add Parameter` panel covering every attribute in the field
  registry (type, required, unique, balance-field, options, reference
  target, numeric scale, min/max, regex).
- **Records Grid** (`/entities/[key]/records`) — search, inline cell edit
  (validated through the same Zod schema the server uses), CSV import/export,
  and a `+ Record` form. Balance fields are read-only here — the only path to
  change them is a form's effects, which don't exist yet (next session), so
  for now balance-field updates are simply rejected server-side.
- **Field-type registry** (`lib/field-types/`) — 16 types (text, textarea,
  integer, decimal, money, date, datetime, boolean, select, multiselect,
  reference, computed, autonumber, email, phone, file). Adding a type means
  adding one file here, not editing switch statements across the app.
- **Dynamic constraints** (`lib/db/dynamic-constraints.ts`) — `is_unique`
  fields get a partial unique index on `record.data`, and `autonumber` fields
  get a dedicated Postgres sequence, both created/dropped at runtime as an
  admin edits a field from the UI (fields don't exist at migration time).
- **Audit log** — every entity/field/record mutation writes a before/after
  row to `audit_log` in the same transaction as the change.

## What's not here yet

Form Builder UI, Form Runtime, the Effects engine (`increment`/`decrement`/
`post_transaction`/`validate`), the Transaction ledger and reversals, Report
builder, and the automated test suite. The schema for all of it already
exists (`db/schema.ts`) and the `transaction` table already has its
append-only DB trigger — nothing writes to it yet.

## Project structure

```
db/                     Drizzle schema, migrations, seed script
lib/field-types/        One file per field type (the extensibility point)
lib/schema/              Runtime Zod schema builder from field metadata
lib/services/            Entity/field/record business logic (RBAC enforced here)
lib/auth/                Session cookie, password hashing, role guards
lib/db/                  Dynamic unique-index / autonumber-sequence helpers
app/(app)/               Authenticated screens (Entities, Entity Detail, Records)
app/api/entities/...     REST mirror of the services, for a future mobile client
app/actions/              Server Actions the UI calls directly
components/entities/     Entity/field UI (create dialog, field list, field form)
components/records/      Records grid, inline cell editor, create-record dialog
```

## Useful scripts

```bash
npm run db:generate   # generate a new migration from db/schema.ts
npm run db:migrate    # apply pending migrations
npm run db:studio     # Drizzle Studio (browse the DB)
npm run db:seed       # load the R_Bank fixture (idempotent)
```
