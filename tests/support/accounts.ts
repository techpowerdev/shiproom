import { randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";

export type TestUser = { id: string; hash: Buffer; googleSub: string };

/** ล็อกอินผู้ใช้ใหม่ที่ไม่ซ้ำกับเทสต์อื่น ผ่านทางเข้าเดียวกับของจริง */
export async function signIn(
  db: pg.Pool,
  {
    googleSub = randomUUID() as string,
    email = "test@example.com",
    oldHash = null as Buffer | null,
  } = {},
): Promise<TestUser> {
  const hash = randomBytes(32);
  const { rows } = await db.query("SELECT sign_in_with_google($1, $2, 'ทดสอบ', $3, $4) AS id", [
    googleSub,
    email,
    hash,
    oldHash,
  ]);
  return { id: rows[0].id, hash, googleSub };
}

export async function createOrg(
  db: pg.Pool,
  user: TestUser,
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
