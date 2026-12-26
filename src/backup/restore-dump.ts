import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { countRows, type Database, type RowCounts, sameCounts, withClient } from "./database.ts";
import { SafeError, stage } from "./stage.ts";
import { runPostgresTool } from "./tools.ts";

const OWNER = "shiproom_migrate";

/**
 * กู้ไฟล์ของ pg_dump ลงฐานข้อมูลว่างด้วยบัญชี shiproom_migrate แล้วเทียบจำนวนแถว
 * ใช้ทั้งตอนลองกู้ก่อนส่งและตอนกู้จริง เพื่อให้สิ่งที่ลองทุกคืนคือสิ่งที่ใช้จริง
 */
export async function restoreDump(
  dump: string,
  dir: string,
  target: Database,
  expected: RowCounts,
): Promise<void> {
  // กู้เฉพาะของที่ shiproom_migrate เป็นเจ้าของ ชื่อเจ้าของอยู่ท้ายบรรทัด
  // สิทธิ์ของ schema และค่าเริ่มต้นของผู้ให้บริการจึงถูกข้าม แต่ค่าที่ migration ตั้งไว้ยังอยู่ครบ
  const items = await stage("อ่านรายการในไฟล์สำรอง", async () => {
    const all = await runPostgresTool("pg_restore", ["--list", dump], { dir });
    return all.split("\n").filter((line) => !line.startsWith(";") && line.endsWith(` ${OWNER}`));
  });
  if (items.length === 0) throw new SafeError("ไฟล์สำรองไม่มีข้อมูลของระบบนี้");

  await stage("ตรวจฐานข้อมูลปลายทาง", () =>
    withClient(target.client, async (client) => {
      const { rows } = await client.query(`
        SELECT current_user = '${OWNER}' AS is_owner,
          (SELECT count(*) FROM pg_roles WHERE rolname IN ('shiproom_app', 'shiproom_backup')) = 2
            AS has_roles,
          NOT EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace)
            AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
            AS is_empty`);
      if (!rows[0].is_owner) throw new SafeError(`ที่อยู่ปลายทางต้องใช้บัญชี ${OWNER}`);
      if (!rows[0].has_roles) {
        throw new SafeError("ปลายทางยังไม่มีบัญชีครบ ให้รัน setup-roles.sql และ setup-backup-role.sql");
      }
      if (!rows[0].is_empty) throw new SafeError("ปลายทางมีข้อมูลอยู่แล้ว ให้ใช้ฐานข้อมูลเปล่า");
    }),
  );

  await stage("กู้ข้อมูล", async () => {
    const list = join(dir, "restore.list");
    await writeFile(list, items.join("\n"));
    await runPostgresTool(
      "pg_restore",
      [
        // transaction เดียว ถ้าพลาด ปลายทางจึงยังว่าง
        ...["--single-transaction", "--exit-on-error", "--no-owner"],
        ...["--use-list", list, "--dbname", target.client.database ?? "", dump],
      ],
      { dir, env: await target.toolEnv(dir) },
    );
  });

  const restored = await stage("นับแถวหลังกู้", () => withClient(target.client, countRows));
  if (!sameCounts(restored, expected)) {
    throw new SafeError("จำนวนแถวหลังกู้ไม่ตรงกับตอนสำรอง ห้ามใช้ฐานข้อมูลที่กู้นี้");
  }
}
