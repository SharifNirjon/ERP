// No "server-only" guard: this is pure Node crypto logic reused by both the
// app (via Server Actions) and the standalone `db/seed.ts` CLI script, which
// runs outside Next's bundler and would trip the guard.
import bcrypt from "bcryptjs";

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}
