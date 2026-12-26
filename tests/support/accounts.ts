import { createHash, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";

export type TestUser = { id: string; hash: Buffer; googleSub: string; cookie: string };

/** ล็อกอินผู้ใช้ใหม่ที่ไม่ซ้ำกับเทสต์อื่น ผ่านทางเข้าเดียวกับของจริง */
export async function signIn(
  db: pg.Pool,
  {
    googleSub = randomUUID() as string,
    email = "test@example.com",
    oldHash = null as Buffer | null,
  } = {},
): Promise<TestUser> {
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token).digest();
  const { rows } = await db.query("SELECT sign_in_with_google($1, $2, 'ทดสอบ', $3, $4) AS id", [
    googleSub,
    email,
    hash,
    oldHash,
  ]);
  return { id: rows[0].id, hash, googleSub, cookie: token };
}

export async function createOrg(
  db: pg.Pool,
  user: Pick<TestUser, "hash">,
  { name = "องค์กรทดสอบ", key = randomUUID() as string, limit = 5 } = {},
): Promise<{ result: string; org_id: string; org_name: string } | undefined> {
  const { rows } = await db.query("SELECT * FROM create_organization($1, $2, $3, $4)", [
    user.hash,
    key,
    name,
    limit,
  ]);
  return rows[0];
}

export async function newOrgId(db: pg.Pool, user: TestUser, name?: string): Promise<string> {
  const org = await createOrg(db, user, { name });
  if (org?.result !== "created") throw new Error("สร้างองค์กรทดสอบไม่สำเร็จ");
  return org.org_id;
}

/** สร้างคำเชิญผ่านฐานข้อมูลตรง คืนรหัสและแฮชของ token */
export async function newInvite(
  db: pg.Pool,
  owner: Pick<TestUser, "hash">,
  orgId: string,
  email: string,
  limit = 20,
): Promise<{ id: string; tokenHash: Buffer }> {
  const tokenHash = randomBytes(32);
  const { rows } = await db.query("SELECT * FROM create_invite($1, $2, $3, $4, $5)", [
    owner.hash,
    orgId,
    email,
    tokenHash,
    limit,
  ]);
  if (rows[0].result !== "created") throw new Error(`เชิญไม่สำเร็จ: ${rows[0].result}`);
  return { id: rows[0].invite_id, tokenHash };
}

/** ให้ผู้ใช้เข้าองค์กรด้วยคำเชิญ คืนแฮชของ token ที่ใช้ */
export async function joinOrg(
  db: pg.Pool,
  owner: Pick<TestUser, "hash">,
  orgId: string,
  user: TestUser,
): Promise<Buffer> {
  const { rows: users } = await db.query("SELECT email FROM use_session($1)", [user.hash]);
  const { tokenHash } = await newInvite(db, owner, orgId, users[0].email);
  const { rows } = await db.query("SELECT result FROM accept_invite($1, $2)", [
    user.hash,
    tokenHash,
  ]);
  if (rows[0].result !== "joined") throw new Error(`เข้าร่วมไม่สำเร็จ: ${rows[0].result}`);
  return tokenHash;
}
