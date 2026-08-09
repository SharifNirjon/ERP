import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { entityField, record, type EntityField } from "@/db/schema";
import { slugify } from "@/lib/slug";
import { requireRole } from "@/lib/auth/session";
import { writeAudit } from "@/lib/audit/with-audit";
import {
  dropAutonumberSequence,
  dropUniqueIndex,
  ensureAutonumberSequence,
  ensureUniqueIndex,
} from "@/lib/db/dynamic-constraints";
import { getFieldType, type FieldMeta } from "@/lib/field-types";
import { AppError } from "@/lib/errors";

export function toFieldMeta(field: EntityField): FieldMeta {
  return {
    id: field.id,
    key: field.key,
    label: field.label,
    dataType: field.dataType,
    required: field.required,
    isUnique: field.isUnique,
    defaultValue: field.defaultValue,
    options: field.options,
    refEntityId: field.refEntityId,
    refDisplayFieldId: field.refDisplayFieldId,
    isBalanceField: field.isBalanceField,
    numericScale: field.numericScale,
    min: field.min,
    max: field.max,
    regex: field.regex,
  };
}

export async function listFields(entityId: string): Promise<EntityField[]> {
  return db
    .select()
    .from(entityField)
    .where(and(eq(entityField.entityId, entityId), isNull(entityField.deletedAt)))
    .orderBy(asc(entityField.sortOrder));
}

export async function getField(fieldId: string) {
  const [row] = await db.select().from(entityField).where(eq(entityField.id, fieldId)).limit(1);
  return row ?? null;
}

async function recordCount(entityId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(record)
    .where(and(eq(record.entityId, entityId), isNull(record.deletedAt)));
  return row?.count ?? 0;
}

export interface FieldInput {
  label: string;
  dataType: string;
  required?: boolean;
  isUnique?: boolean;
  defaultValue?: unknown;
  options?: unknown;
  refEntityId?: string | null;
  refDisplayFieldId?: string | null;
  isBalanceField?: boolean;
  numericScale?: number | null;
  min?: string | null;
  max?: string | null;
  regex?: string | null;
}

export async function createField(entityId: string, input: FieldInput) {
  const actor = await requireRole("admin");
  getFieldType(input.dataType); // throws on unknown type

  const baseKey = slugify(input.label);
  if (!baseKey) throw new AppError("Parameter label must contain at least one letter or number.");

  let key = baseKey;
  let suffix = 1;
  const existing = await db
    .select({ key: entityField.key })
    .from(entityField)
    .where(and(eq(entityField.entityId, entityId), isNull(entityField.deletedAt)));
  const taken = new Set(existing.map((f) => f.key));
  while (taken.has(key)) {
    suffix += 1;
    key = `${baseKey}_${suffix}`;
  }

  const [maxSort] = await db
    .select({ max: sql<number>`coalesce(max(${entityField.sortOrder}), -1)`.mapWith(Number) })
    .from(entityField)
    .where(eq(entityField.entityId, entityId));

  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(entityField)
      .values({
        entityId,
        key,
        label: input.label,
        dataType: input.dataType,
        required: input.required ?? false,
        isUnique: input.isUnique ?? false,
        defaultValue: input.defaultValue as object | undefined,
        options: input.options as object | undefined,
        refEntityId: input.refEntityId ?? null,
        refDisplayFieldId: input.refDisplayFieldId ?? null,
        isBalanceField: input.isBalanceField ?? false,
        numericScale: input.numericScale ?? null,
        min: input.min ?? null,
        max: input.max ?? null,
        regex: input.regex ?? null,
        sortOrder: (maxSort?.max ?? -1) + 1,
      })
      .returning();
    await writeAudit(tx, actor, "create", "entity_field", row.id, null, row);
    return row;
  });

  if (created.isUnique) await ensureUniqueIndex(created);
  if (created.dataType === "autonumber") await ensureAutonumberSequence(created);

  return created;
}

export interface UpdateFieldInput extends Partial<FieldInput> {
  sortOrder?: number;
}

export async function updateField(fieldId: string, input: UpdateFieldInput) {
  const actor = await requireRole("admin");
  const before = await getField(fieldId);
  if (!before) throw new AppError("Parameter not found.");
  if (input.dataType) getFieldType(input.dataType);

  const populated = (await recordCount(before.entityId)) > 0;
  const typeChanged = input.dataType !== undefined && input.dataType !== before.dataType;
  if (typeChanged && populated) {
    // Server-side guard mirrors the UI confirm dialog: type changes on
    // populated entities can silently corrupt existing record.data values.
    throw new AppError(
      `Cannot change the type of "${before.label}" — this entity has existing records. Remove them first or add a new field instead.`
    );
  }

  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(entityField)
      .set({
        label: input.label,
        dataType: input.dataType,
        required: input.required,
        isUnique: input.isUnique,
        defaultValue: input.defaultValue as object | undefined,
        options: input.options as object | undefined,
        refEntityId: input.refEntityId,
        refDisplayFieldId: input.refDisplayFieldId,
        isBalanceField: input.isBalanceField,
        numericScale: input.numericScale,
        min: input.min,
        max: input.max,
        regex: input.regex,
        sortOrder: input.sortOrder,
      })
      .where(eq(entityField.id, fieldId))
      .returning();
    await writeAudit(tx, actor, "update", "entity_field", fieldId, before, row);
    return row;
  });

  if (before.isUnique && !updated.isUnique) await dropUniqueIndex(before);
  if (!before.isUnique && updated.isUnique) await ensureUniqueIndex(updated);
  if (before.dataType === "autonumber" && updated.dataType !== "autonumber") await dropAutonumberSequence(before);
  if (before.dataType !== "autonumber" && updated.dataType === "autonumber") await ensureAutonumberSequence(updated);

  return updated;
}

export async function reorderFields(entityId: string, orderedFieldIds: string[]) {
  const actor = await requireRole("admin");
  await db.transaction(async (tx) => {
    for (let i = 0; i < orderedFieldIds.length; i++) {
      await tx
        .update(entityField)
        .set({ sortOrder: i })
        .where(and(eq(entityField.id, orderedFieldIds[i]), eq(entityField.entityId, entityId)));
    }
    await writeAudit(tx, actor, "reorder", "entity_field", entityId, null, { order: orderedFieldIds });
  });
}

export async function softDeleteField(fieldId: string) {
  const actor = await requireRole("admin");
  const before = await getField(fieldId);
  if (!before) throw new AppError("Parameter not found.");

  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(entityField)
      .set({ deletedAt: new Date() })
      .where(eq(entityField.id, fieldId))
      .returning();
    await writeAudit(tx, actor, "delete", "entity_field", fieldId, before, row);
  });

  if (before.isUnique) await dropUniqueIndex(before);
  if (before.dataType === "autonumber") await dropAutonumberSequence(before);
}

