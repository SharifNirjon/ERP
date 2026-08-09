import "server-only";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { form, formEffect, type Form, type FormEffect } from "@/db/schema";
import { slugify } from "@/lib/slug";
import { requireRole, requireSession } from "@/lib/auth/session";
import { writeAudit } from "@/lib/audit/with-audit";
import { AppError } from "@/lib/errors";

export async function listForms(): Promise<Form[]> {
  await requireSession();
  return db.select().from(form).orderBy(asc(form.name));
}

export async function getFormByKey(key: string): Promise<Form | null> {
  await requireSession();
  const [row] = await db.select().from(form).where(eq(form.key, key)).limit(1);
  return row ?? null;
}

export async function getFormById(id: string): Promise<Form | null> {
  const [row] = await db.select().from(form).where(eq(form.id, id)).limit(1);
  return row ?? null;
}

export interface CreateFormInput {
  name: string;
  entityId: string;
  lineItemsEntityId?: string | null;
  lineItemsRefFieldKey?: string | null;
}

export async function createForm(input: CreateFormInput) {
  const actor = await requireRole("admin");
  const baseKey = slugify(input.name);
  if (!baseKey) throw new AppError("Form name must contain at least one letter or number.");

  let key = baseKey;
  let suffix = 1;
  while (await db.select({ id: form.id }).from(form).where(eq(form.key, key)).limit(1).then((r) => r[0])) {
    suffix += 1;
    key = `${baseKey}_${suffix}`;
  }

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(form)
      .values({
        key,
        name: input.name,
        entityId: input.entityId,
        lineItemsEntityId: input.lineItemsEntityId ?? null,
        lineItemsRefFieldKey: input.lineItemsRefFieldKey ?? null,
      })
      .returning();
    await writeAudit(tx, actor, "create", "form", created.id, null, created);
    return created;
  });
}

export interface UpdateFormInput {
  name?: string;
  entityId?: string;
  lineItemsEntityId?: string | null;
  lineItemsRefFieldKey?: string | null;
}

export async function updateForm(formId: string, input: UpdateFormInput) {
  const actor = await requireRole("admin");
  const before = await getFormById(formId);
  if (!before) throw new AppError("Form not found.");

  return db.transaction(async (tx) => {
    const [updated] = await tx.update(form).set(input).where(eq(form.id, formId)).returning();
    await writeAudit(tx, actor, "update", "form", formId, before, updated);
    return updated;
  });
}

export async function publishForm(formId: string) {
  const actor = await requireRole("admin");
  const before = await getFormById(formId);
  if (!before) throw new AppError("Form not found.");

  const effects = await listEffects(formId);
  if (effects.length === 0) {
    throw new AppError("Add at least one effect before publishing (a form that saves nothing isn't useful).");
  }

  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(form)
      .set({ status: "published", version: before.version + 1 })
      .where(eq(form.id, formId))
      .returning();
    await writeAudit(tx, actor, "publish", "form", formId, before, updated);
    return updated;
  });
}

export async function unpublishForm(formId: string) {
  const actor = await requireRole("admin");
  const before = await getFormById(formId);
  if (!before) throw new AppError("Form not found.");

  return db.transaction(async (tx) => {
    const [updated] = await tx.update(form).set({ status: "draft" }).where(eq(form.id, formId)).returning();
    await writeAudit(tx, actor, "unpublish", "form", formId, before, updated);
    return updated;
  });
}

export async function listEffects(formId: string): Promise<FormEffect[]> {
  return db.select().from(formEffect).where(eq(formEffect.formId, formId)).orderBy(asc(formEffect.sortOrder));
}

export interface EffectSelector {
  scope: "form" | "line";
  // increment/decrement: which reference field on the line entity to follow to find the target record
  followRefFieldKey?: string;
  // increment/decrement: which numeric field (on the line, or on the form for scope="form") supplies the amount
  sourceFieldKey?: string;
  // validate: which field (line or form scope) to check
  fieldKey?: string;
  operator?: "gt" | "gte" | "lt" | "lte" | "eq";
  value?: number;
  message?: string;
}

export interface CreateEffectInput {
  effectType: "increment" | "decrement" | "validate";
  targetEntityId?: string | null;
  targetFieldId?: string | null;
  selector: EffectSelector;
}

export async function createEffect(formId: string, input: CreateEffectInput) {
  const actor = await requireRole("admin");
  const existing = await listEffects(formId);

  const [created] = await db
    .insert(formEffect)
    .values({
      formId,
      sortOrder: existing.length,
      effectType: input.effectType,
      targetEntityId: input.targetEntityId ?? null,
      targetFieldId: input.targetFieldId ?? null,
      targetSelector: input.selector as object,
    })
    .returning();
  await writeAudit(db, actor, "create", "form_effect", created.id, null, created);
  return created;
}

export async function deleteEffect(effectId: string) {
  const actor = await requireRole("admin");
  const [before] = await db.select().from(formEffect).where(eq(formEffect.id, effectId)).limit(1);
  if (!before) throw new AppError("Effect not found.");
  await db.delete(formEffect).where(eq(formEffect.id, effectId));
  await writeAudit(db, actor, "delete", "form_effect", effectId, before, null);
}
