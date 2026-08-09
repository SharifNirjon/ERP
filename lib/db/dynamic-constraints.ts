// No "server-only" guard: also used by the standalone `db/seed.ts` CLI
// script, which runs outside Next's bundler and would trip the guard.
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { EntityField } from "@/db/schema";

function uniqueIndexName(field: Pick<EntityField, "id">): string {
  return `record_unique_${field.id.replace(/-/g, "")}`;
}

function autonumberSeqName(field: Pick<EntityField, "id">): string {
  return `autonum_${field.id.replace(/-/g, "")}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Single-quotes a string for embedding as a SQL literal (not a bind parameter). */
function sqlStringLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Fields are created at runtime, so uniqueness on `record.data->>key` can't be
 * a static migration — it's a partial expression index created/dropped as an
 * admin toggles `is_unique` on a field from the Entity Detail screen.
 *
 * The index expression and WHERE predicate must be constant SQL text, not
 * bind parameters — Postgres rejects parameters inside CREATE INDEX. `key` is
 * always our own slugified value and `entityId` is always a DB-generated
 * UUID, so both are safe to inline once validated.
 */
export async function ensureUniqueIndex(field: Pick<EntityField, "id" | "entityId" | "key">) {
  if (!UUID_RE.test(field.entityId)) throw new Error("Invalid entityId for unique index.");
  if (!/^[a-z0-9_]+$/.test(field.key)) throw new Error("Invalid field key for unique index.");

  const indexName = sql.identifier(uniqueIndexName(field));
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS ${indexName}
    ON "record" ((data ->> ${sql.raw(sqlStringLiteral(field.key))}))
    WHERE entity_id = ${sql.raw(sqlStringLiteral(field.entityId))}::uuid AND deleted_at IS NULL
  `);
}

export async function dropUniqueIndex(field: Pick<EntityField, "id">) {
  const indexName = sql.identifier(uniqueIndexName(field));
  await db.execute(sql`DROP INDEX IF EXISTS ${indexName}`);
}

/** Autonumber fields get a dedicated sequence so concurrent creates never collide. */
export async function ensureAutonumberSequence(field: Pick<EntityField, "id">) {
  const seqName = sql.identifier(autonumberSeqName(field));
  await db.execute(sql`CREATE SEQUENCE IF NOT EXISTS ${seqName} START WITH 1`);
}

export async function dropAutonumberSequence(field: Pick<EntityField, "id">) {
  const seqName = sql.identifier(autonumberSeqName(field));
  await db.execute(sql`DROP SEQUENCE IF EXISTS ${seqName}`);
}

export async function nextAutonumberValue(field: Pick<EntityField, "id">): Promise<number> {
  const seqName = autonumberSeqName(field);
  const result = await db.execute<{ nextval: string }>(sql`SELECT nextval(${seqName}::regclass) AS nextval`);
  return Number(result.rows[0].nextval);
}
