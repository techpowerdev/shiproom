import type pg from "pg";

/** ไม่ยอมให้เซิร์ฟเวอร์เริ่มด้วยบัญชีที่ข้ามการแยกองค์กรได้ */
export async function assertSafeRole(pool: pg.Pool): Promise<void> {
  const { rows } = await pool.query<{ migrated: boolean; bypasses: boolean; owns: boolean }>(`
    SELECT
      EXISTS (
        SELECT 1 FROM pg_class c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'memberships'
      ) AS migrated,
      EXISTS (
        SELECT 1 FROM pg_roles r
        WHERE (r.rolsuper OR r.rolbypassrls) AND pg_has_role(current_user, r.oid, 'MEMBER')
      ) AS bypasses,
      EXISTS (
        SELECT 1 FROM pg_class c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
          AND pg_has_role(current_user, c.relowner, 'MEMBER')
      ) AS owns
  `);
  const role = rows[0];
  if (role?.bypasses) throw new Error("บัญชีใน DATABASE_URL ข้าม RLS ได้ ให้ใช้ shiproom_app");
  if (role?.owns) throw new Error("บัญชีใน DATABASE_URL เป็นเจ้าของตาราง ให้ใช้ shiproom_app");
  if (!role?.migrated) throw new Error("ฐานข้อมูลยังไม่มีตาราง ให้รัน npm run db:migrate ก่อน");
}
