import "server-only";
import { and, asc, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { record, type EntityField, type Record_ } from "@/db/schema";
import { requireRole, requireSession } from "@/lib/auth/session";
import { writeAudit } from "@/lib/audit/with-audit";
import { listFields, toFieldMeta } from "@/lib/services/field-service";
import { buildEntitySchema, coerceRecordData } from "@/lib/schema/build-entity-schema";
import type { FilterOperator } from "@/lib/field-types";
import { nextAutonumberValue } from "@/lib/db/dynamic-constraints";
import { AppError } from "@/lib/errors";

export interface RecordFilter {
  key: string;
  operator: FilterOperator;
  value?: string;
}

export interface ListRecordsOptions {
  search?: string;
  filters?: RecordFilter[];
  page?: number;
  pageSize?: number;
  sortKey?: string;
  sortDir?: "asc" | "desc";
}

export interface ListRecordsResult {
  rows: Record_[];
  total: number;
  page: number;
  pageSize: number;
}

function isUniqueViolation(err: unknown): boolean {
  // drizzle-orm wraps the underlying pg error (which has .code) in a
  // DrizzleQueryError, so the Postgres error code lives at err.cause.code,
  // not directly on err — check both to be safe.
  if (typeof err !== "object" || err === null) return false;
  if ((err as { code?: string }).code === "23505") return true;
  const cause = (err as { cause?: unknown }).cause;
  return typeof cause === "object" && cause !== null && (cause as { code?: string }).code === "23505";
}

function buildFilterCondition(filter: RecordFilter, fields: EntityField[]): SQL | undefined {
  const field = fields.find((f) => f.key === filter.key);
  const numeric = field && ["integer", "decimal", "money"].includes(field.dataType);
  const textExpr = sql`(${record.data} ->> ${filter.key})`;
  const numExpr = sql`(${record.data} ->> ${filter.key})::numeric`;

  switch (filter.operator) {
    case "eq":
      return numeric ? sql`${numExpr} = ${filter.value}` : sql`${textExpr} = ${filter.value}`;
    case "neq":
      return numeric ? sql`${numExpr} != ${filter.value}` : sql`${textExpr} != ${filter.value}`;
    case "contains":
      return sql`${textExpr} ILIKE ${"%" + (filter.value ?? "") + "%"}`;
    case "gt":
      return numeric ? sql`${numExpr} > ${filter.value}` : sql`${textExpr} > ${filter.value}`;
    case "gte":
      return numeric ? sql`${numExpr} >= ${filter.value}` : sql`${textExpr} >= ${filter.value}`;
    case "lt":
      return numeric ? sql`${numExpr} < ${filter.value}` : sql`${textExpr} < ${filter.value}`;
    case "lte":
      return numeric ? sql`${numExpr} <= ${filter.value}` : sql`${textExpr} <= ${filter.value}`;
    case "isEmpty":
      return sql`${textExpr} IS NULL`;
    case "isNotEmpty":
      return sql`${textExpr} IS NOT NULL`;
    default:
      return undefined;
  }
}

export async function listRecords(entityId: string, options: ListRecordsOptions = {}): Promise<ListRecordsResult> {
  await requireSession();
  const fields = await listFields(entityId);
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 50;

  const conditions = [eq(record.entityId, entityId), isNull(record.deletedAt)];
  if (options.search) {
    conditions.push(sql`${record.data}::text ILIKE ${"%" + options.search + "%"}`);
  }
  for (const filter of options.filters ?? []) {
    const cond = buildFilterCondition(filter, fields);
    if (cond) conditions.push(cond);
  }
  const where = and(...conditions);

  const orderBy =
    options.sortKey === "createdAt"
      ? options.sortDir === "asc"
        ? asc(record.createdAt)
        : desc(record.createdAt)
      : options.sortKey
        ? (options.sortDir === "desc" ? desc : asc)(sql`(${record.data} ->> ${options.sortKey})`)
        : desc(record.createdAt);

  const [rows, [{ count }]] = await Promise.all([
    db
      .select()
      .from(record)
      .where(where)
      .orderBy(orderBy)
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ count: sql<number>`count(*)`.mapWith(Number) }).from(record).where(where),
  ]);

  return { rows, total: count, page, pageSize };
}

export async function getRecord(recordId: string) {
  await requireSession();
  const [row] = await db.select().from(record).where(eq(record.id, recordId)).limit(1);
  return row ?? null;
}

async function assignServerFields(fields: EntityField[], data: Record<string, unknown>) {
  for (const field of fields) {
    if (field.dataType === "autonumber") {
      data[field.key] = await nextAutonumberValue(field);
    }
  }
}

function withUniqueErrorMessage<T>(promise: Promise<T>, fields: EntityField[]): Promise<T> {
  return promise.catch((err) => {
    if (isUniqueViolation(err)) {
      const uniqueFields = fields.filter((f) => f.isUnique).map((f) => f.label);
      throw new AppError(
        uniqueFields.length === 1
          ? `"${uniqueFields[0]}" must be unique — that value is already in use.`
          : "A unique field value is already in use."
      );
    }
    throw err;
  });
}

export async function createRecord(entityId: string, rawData: Record<string, unknown>) {
  const actor = await requireRole("admin", "operator");
  const fields = await listFields(entityId);
  const metas = fields.map(toFieldMeta);
  const schema = buildEntitySchema(metas);

  const userEditableKeys = fields.filter((f) => f.dataType !== "autonumber" && f.dataType !== "computed").map((f) => f.key);
  const filteredInput = Object.fromEntries(Object.entries(rawData).filter(([k]) => userEditableKeys.includes(k)));

  const parsed = schema.safeParse(filteredInput);
  if (!parsed.success) {
    throw new AppError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }

  const data = coerceRecordData(metas, parsed.data as Record<string, unknown>);
  await assignServerFields(fields, data);

  return withUniqueErrorMessage(
    db.transaction(async (tx) => {
      const [created] = await tx.insert(record).values({ entityId, data, createdBy: actor.userId }).returning();
      await writeAudit(tx, actor, "create", "record", created.id, null, created);
      return created;
    }),
    fields
  );
}

export async function updateRecord(recordId: string, patch: Record<string, unknown>) {
  const actor = await requireRole("admin", "operator");
  const before = await db.select().from(record).where(eq(record.id, recordId)).limit(1).then((r) => r[0]);
  if (!before) throw new AppError("Record not found.");

  const fields = await listFields(before.entityId);
  const metas = fields.map(toFieldMeta);
  const schema = buildEntitySchema(metas);

  const lockedKeys = fields.filter((f) => f.isBalanceField || f.dataType === "autonumber" || f.dataType === "computed").map((f) => f.key);
  const attemptedLocked = Object.keys(patch).filter((k) => lockedKeys.includes(k));
  if (attemptedLocked.length > 0) {
    const field = fields.find((f) => f.key === attemptedLocked[0]);
    throw new AppError(`"${field?.label ?? attemptedLocked[0]}" can only be changed by a form's effects, not edited directly.`);
  }

  // .partial() (not .pick()) because patch keys are dynamic field keys that
  // aren't known at compile time, so they can't be expressed as a zod mask.
  // Extra keys not present in `patch` simply stay absent from parsed.data.
  const parsed = schema.partial().safeParse(patch);
  if (!parsed.success) {
    throw new AppError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }

  const coerced = coerceRecordData(metas, parsed.data as Record<string, unknown>);
  const nextData = { ...(before.data as Record<string, unknown>), ...coerced };

  return withUniqueErrorMessage(
    db.transaction(async (tx) => {
      const [updated] = await tx
        .update(record)
        .set({ data: nextData, updatedAt: new Date() })
        .where(eq(record.id, recordId))
        .returning();
      await writeAudit(tx, actor, "update", "record", recordId, before, updated);
      return updated;
    }),
    fields
  );
}

export async function softDeleteRecord(recordId: string) {
  const actor = await requireRole("admin", "operator");
  const before = await db.select().from(record).where(eq(record.id, recordId)).limit(1).then((r) => r[0]);
  if (!before) throw new AppError("Record not found.");

  await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(record)
      .set({ deletedAt: new Date() })
      .where(eq(record.id, recordId))
      .returning();
    await writeAudit(tx, actor, "delete", "record", recordId, before, updated);
  });
}

