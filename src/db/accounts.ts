import type pg from "pg";
import { inTransaction } from "./pool.ts";
import type { Role } from "./with-org.ts";

export type SessionUser = { id: string; email: string; name: string; createdOrgCount: number };
export type Membership = { id: string; name: string; role: Role };
export type GoogleIdentity = { sub: string; email: string; name: string };

// ใช้ transaction ทุกครั้ง เพื่อให้ต่อใหม่เองเมื่อฐานข้อมูลเพิ่งตื่น
async function call<Row extends pg.QueryResultRow>(pool: pg.Pool, sql: string, values: unknown[]) {
  return inTransaction(pool, async (client) => (await client.query<Row>(sql, values)).rows);
}

export async function signInWithGoogle(
  pool: pg.Pool,
  { sub, email, name }: GoogleIdentity,
  newHash: Buffer,
  oldHash: Buffer | null,
): Promise<void> {
  await call(pool, "SELECT public.sign_in_with_google($1, $2, $3, $4, $5)", [
    sub,
    email,
    name,
    newHash,
    oldHash,
  ]);
}

export async function findSessionUser(pool: pg.Pool, hash: Buffer): Promise<SessionUser | null> {
  const rows = await call<SessionUser>(
    pool,
    `SELECT user_id AS id, email, name, created_org_count AS "createdOrgCount"
     FROM public.use_session($1)`,
    [hash],
  );
  return rows[0] ?? null;
}

export async function endSession(pool: pg.Pool, hash: Buffer): Promise<void> {
  await call(pool, "SELECT public.end_session($1)", [hash]);
}

export function listMemberships(pool: pg.Pool, hash: Buffer): Promise<Membership[]> {
  return call(pool, "SELECT org_id AS id, name, role FROM public.my_memberships($1)", [hash]);
}

export type CreateOrgResult =
  | { result: "created" | "existing" | "name_conflict"; org: { id: string; name: string } }
  | { result: "limit" };

/** คืน null เมื่อ session หมดอายุระหว่างทาง */
export async function createOrganization(
  pool: pg.Pool,
  hash: Buffer,
  { createKey, name, limit }: { createKey: string; name: string; limit: number },
): Promise<CreateOrgResult | null> {
  const [row] = await call<{ result: CreateOrgResult["result"]; org_id: string; org_name: string }>(
    pool,
    "SELECT * FROM public.create_organization($1, $2, $3, $4)",
    [hash, createKey, name, limit],
  );
  if (!row) return null;
  if (row.result === "limit") return { result: row.result };
  return { result: row.result, org: { id: row.org_id, name: row.org_name } };
}

export async function cleanUpAccounts(pool: pg.Pool): Promise<void> {
  await call(pool, "SELECT public.clean_up_accounts()", []);
}
