import "server-only";
import { db } from "@/db";
import { auditLog } from "@/db/schema";
import type { SessionPayload } from "@/lib/auth/session";

type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function writeAudit(
  tx: DbOrTx,
  actor: SessionPayload | null,
  action: string,
  tableName: string,
  rowId: string | null,
  before: unknown,
  after: unknown
) {
  await tx.insert(auditLog).values({
    actorId: actor?.userId ?? null,
    action,
    tableName,
    rowId,
    before: (before ?? null) as object | null,
    after: (after ?? null) as object | null,
  });
}
