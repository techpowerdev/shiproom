import type pg from "pg";
import { inTransaction } from "./pool.ts";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const isUuid = (text: string) => UUID.test(text);

export type Role = "owner" | "member";
export type OrgContext = { client: pg.PoolClient; orgId: string; userId: string; role: Role };

/** ไม่มีองค์กรนี้ หรือผู้ใช้ไม่ได้เป็นสมาชิก ตั้งใจให้แยกสองกรณีนี้ไม่ได้ */
export class OrgNotFoundError extends Error {
  constructor() {
    super("ไม่พบองค์กร");
  }
}

/**
 * ทางเดียวที่โค้ดอ่านหรือแก้ข้อมูลขององค์กรได้
 * userId ต้องมาจาก session เท่านั้น ห้ามมาจากคำขอ
 */
export async function withOrg<T>(
  pool: pg.Pool,
  orgId: string,
  userId: string,
  work: (context: OrgContext) => Promise<T>,
): Promise<T> {
  if (!isUuid(orgId)) throw new OrgNotFoundError();

  return inTransaction(pool, async (client) => {
    await client.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
    // RLS กันได้เมื่อลืมตั้งองค์กร แต่ไม่กันเมื่อตั้งผิด จุดนี้จึงเป็นด่านเดียวของกรณีนั้น
    const { rows } = await client.query<{ role: Role }>(
      "SELECT role FROM public.memberships WHERE org_id = $1 AND user_id = $2",
      [orgId, userId],
    );
    const membership = rows[0];
    if (!membership) throw new OrgNotFoundError();
    return work({ client, orgId, userId, role: membership.role });
  });
}
