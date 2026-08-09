import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { entity, record } from "@/db/schema";
import { slugify } from "@/lib/slug";
import { requireRole, requireSession } from "@/lib/auth/session";
import { writeAudit } from "@/lib/audit/with-audit";
import { AppError } from "@/lib/errors";

export interface EntityWithCount {
  id: string;
  key: string;
  name: string;
  description: string | null;
  icon: string | null;
  isSystem: boolean;
  recordCount: number;
}

export async function listEntities(): Promise<EntityWithCount[]> {
  await requireSession();
  return db
    .select({
      id: entity.id,
      key: entity.key,
      name: entity.name,
      description: entity.description,
      icon: entity.icon,
      isSystem: entity.isSystem,
      recordCount: sql<number>`count(${record.id}) filter (where ${record.deletedAt} is null)`.mapWith(Number),
    })
    .from(entity)
    .leftJoin(record, eq(record.entityId, entity.id))
    .groupBy(entity.id)
    .orderBy(entity.name);
}

export async function getEntityByKey(key: string) {
  await requireSession();
  const [row] = await db.select().from(entity).where(eq(entity.key, key)).limit(1);
  return row ?? null;
}

export async function getEntityById(id: string) {
  const [row] = await db.select().from(entity).where(eq(entity.id, id)).limit(1);
  return row ?? null;
}

export interface CreateEntityInput {
  name: string;
  description?: string;
  icon?: string;
}

export async function createEntity(input: CreateEntityInput) {
  const actor = await requireRole("admin");

  const baseKey = slugify(input.name);
  if (!baseKey) throw new AppError("Entity name must contain at least one letter or number.");

  let key = baseKey;
  let suffix = 1;
  while (await db.select({ id: entity.id }).from(entity).where(eq(entity.key, key)).limit(1).then((r) => r[0])) {
    suffix += 1;
    key = `${baseKey}_${suffix}`;
  }

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(entity)
      .values({ key, name: input.name, description: input.description, icon: input.icon })
      .returning();
    await writeAudit(tx, actor, "create", "entity", created.id, null, created);
    return created;
  });
}

export interface UpdateEntityInput {
  name?: string;
  description?: string | null;
  icon?: string | null;
}

export async function updateEntity(entityId: string, input: UpdateEntityInput) {
  const actor = await requireRole("admin");
  const before = await getEntityById(entityId);
  if (!before) throw new AppError("Entity not found.");

  return db.transaction(async (tx) => {
    const [updated] = await tx.update(entity).set(input).where(eq(entity.id, entityId)).returning();
    await writeAudit(tx, actor, "update", "entity", entityId, before, updated);
    return updated;
  });
}
