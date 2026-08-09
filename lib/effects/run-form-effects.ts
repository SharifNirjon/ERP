import "server-only";
import { eq } from "drizzle-orm";
import Decimal from "decimal.js";
import { db } from "@/db";
import { form as formTable, record, type EntityField } from "@/db/schema";
import { requireRole } from "@/lib/auth/session";
import { writeAudit } from "@/lib/audit/with-audit";
import { listFields, toFieldMeta, getField } from "@/lib/services/field-service";
import { getEntityById } from "@/lib/services/entity-service";
import { listEffects, type EffectSelector } from "@/lib/services/form-service";
import { buildEntitySchema, coerceRecordData } from "@/lib/schema/build-entity-schema";
import { AppError } from "@/lib/errors";

export interface SubmitFormInput {
  formValues: Record<string, unknown>;
  lines: Record<string, unknown>[];
}

export interface SubmitFormResult {
  recordId: string;
  lineRecordIds: string[];
  effectSummary: string[];
}

function editableFieldKeys(fields: EntityField[]): string[] {
  return fields.filter((f) => f.dataType !== "autonumber" && f.dataType !== "computed" && !f.isBalanceField).map((f) => f.key);
}

function validateAndCoerce(fields: EntityField[], raw: Record<string, unknown>, excludeKeys: string[] = []): Record<string, unknown> {
  const metas = fields.map(toFieldMeta);
  const editable = editableFieldKeys(fields).filter((k) => !excludeKeys.includes(k));
  const filtered = Object.fromEntries(Object.entries(raw).filter(([k]) => editable.includes(k)));
  const editableMetas = metas.filter((m) => editable.includes(m.key));
  const schema = buildEntitySchema(editableMetas);
  const parsed = schema.safeParse(filtered);
  if (!parsed.success) {
    throw new AppError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  return coerceRecordData(metas, parsed.data as Record<string, unknown>);
}

function checkCondition(value: unknown, operator: EffectSelector["operator"], compare: number): boolean {
  const num = Number(value);
  if (Number.isNaN(num)) return false;
  switch (operator) {
    case "gt":
      return num > compare;
    case "gte":
      return num >= compare;
    case "lt":
      return num < compare;
    case "lte":
      return num <= compare;
    case "eq":
      return num === compare;
    default:
      return true;
  }
}

export async function submitForm(formKey: string, input: SubmitFormInput): Promise<SubmitFormResult> {
  const actor = await requireRole("admin", "operator");

  const [formRow] = await db.select().from(formTable).where(eq(formTable.key, formKey)).limit(1);
  if (!formRow) throw new AppError("Form not found.");
  if (formRow.status !== "published") throw new AppError("This form isn't published yet.");
  if (!formRow.entityId) throw new AppError("Form is not bound to an entity.");

  const primaryEntity = await getEntityById(formRow.entityId);
  if (!primaryEntity) throw new AppError("Form's entity no longer exists.");

  const primaryFields = await listFields(formRow.entityId);
  const hasLines = !!formRow.lineItemsEntityId && !!formRow.lineItemsRefFieldKey;
  const lineFields = hasLines ? await listFields(formRow.lineItemsEntityId!) : [];

  if (hasLines && input.lines.length === 0) {
    throw new AppError("Add at least one line item.");
  }

  const coercedHeader = validateAndCoerce(primaryFields, input.formValues);
  const lineExclude = formRow.lineItemsRefFieldKey ? [formRow.lineItemsRefFieldKey] : [];
  const coercedLines = hasLines ? input.lines.map((line) => validateAndCoerce(lineFields, line, lineExclude)) : [];

  const effects = await listEffects(formRow.id);

  // Validate effects run before any writes — an invalid submission must not
  // create a partial invoice or touch stock at all.
  for (const effect of effects) {
    if (effect.effectType !== "validate") continue;
    const selector = effect.targetSelector as EffectSelector;
    if (selector.scope === "form") {
      const ok = checkCondition(coercedHeader[selector.fieldKey ?? ""], selector.operator, selector.value ?? 0);
      if (!ok) throw new AppError(selector.message || `Validation failed: ${selector.fieldKey} ${selector.operator} ${selector.value}`);
    } else {
      for (const line of coercedLines) {
        const ok = checkCondition(line[selector.fieldKey ?? ""], selector.operator, selector.value ?? 0);
        if (!ok) throw new AppError(selector.message || `Validation failed on a line: ${selector.fieldKey} ${selector.operator} ${selector.value}`);
      }
    }
  }

  const effectSummary: string[] = [];

  const result = await db.transaction(async (tx) => {
    const [headerRecord] = await tx
      .insert(record)
      .values({ entityId: formRow.entityId!, data: coercedHeader, createdBy: actor.userId })
      .returning();
    await writeAudit(tx, actor, "create", "record", headerRecord.id, null, headerRecord);

    const headerLabel = `${primaryEntity.name} ${headerRecord.id.slice(0, 8)}`;
    const lineRecordIds: string[] = [];

    if (hasLines) {
      for (const lineData of coercedLines) {
        const dataWithRef = { ...lineData, [formRow.lineItemsRefFieldKey!]: { recordId: headerRecord.id, label: headerLabel } };
        const [lineRecord] = await tx
          .insert(record)
          .values({ entityId: formRow.lineItemsEntityId!, data: dataWithRef, createdBy: actor.userId })
          .returning();
        await writeAudit(tx, actor, "create", "record", lineRecord.id, null, lineRecord);
        lineRecordIds.push(lineRecord.id);
      }
    }

    // increment/decrement effects
    for (const effect of effects) {
      if (effect.effectType !== "increment" && effect.effectType !== "decrement") continue;
      if (!effect.targetFieldId) continue;
      const selector = effect.targetSelector as EffectSelector;
      const targetField = await getField(effect.targetFieldId);
      if (!targetField) continue;
      const targetEntityRow = effect.targetEntityId ? await getEntityById(effect.targetEntityId) : null;
      const sign = effect.effectType === "increment" ? 1 : -1;

      const applyTo = async (sourceRow: Record<string, unknown>) => {
        const refValue = selector.followRefFieldKey ? (sourceRow[selector.followRefFieldKey] as { recordId?: string; label?: string } | undefined) : undefined;
        const targetRecordId = refValue?.recordId;
        const amount = selector.sourceFieldKey ? sourceRow[selector.sourceFieldKey] : undefined;
        if (!targetRecordId || amount === undefined || amount === null || amount === "") return;

        const [targetRow] = await tx.select().from(record).where(eq(record.id, targetRecordId)).for("update");
        if (!targetRow) throw new AppError(`Referenced ${targetEntityRow?.name ?? "record"} no longer exists.`);

        const before = (targetRow.data as Record<string, unknown>)[targetField.key];
        const scale = targetField.numericScale ?? 2;
        const after = new Decimal((before as Decimal.Value) ?? 0).plus(new Decimal(amount as Decimal.Value).times(sign)).toFixed(scale);
        const nextData = { ...(targetRow.data as Record<string, unknown>), [targetField.key]: after };

        await tx.update(record).set({ data: nextData, updatedAt: new Date() }).where(eq(record.id, targetRecordId));
        await writeAudit(tx, actor, "update", "record", targetRecordId, targetRow, { ...targetRow, data: nextData });

        effectSummary.push(`${targetEntityRow?.name ?? "Target"} ${refValue?.label ?? targetRecordId.slice(0, 8)}: ${targetField.label} ${before ?? 0} → ${after}`);
      };

      if (selector.scope === "form") {
        await applyTo(coercedHeader);
      } else {
        for (const lineData of coercedLines) {
          await applyTo(lineData);
        }
      }
    }

    return { recordId: headerRecord.id, lineRecordIds };
  });

  return { ...result, effectSummary };
}
