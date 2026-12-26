import { join } from "node:path";
import { DUMP, type Manifest, unseal } from "./archive.ts";
import { withTempDir } from "./clean-up.ts";
import { type Database, withClient } from "./database.ts";
import { restoreDump } from "./restore-dump.ts";
import { SafeError, stage } from "./stage.ts";
import { sha256 } from "./tools.ts";

// รหัสที่ทุกคนอ่านได้จาก repo นี้
const SAMPLE_LOGINS = [
  ["shiproom_migrate", "CHANGE_ME_MIGRATE"],
  ["shiproom_app", "CHANGE_ME_APP"],
  ["shiproom_backup", "CHANGE_ME_BACKUP"],
] as const;

export type RestoreRequest = {
  file: string;
  expectedSha256: string;
  identity: string;
  target: Database;
};

async function rejectSamplePasswords(target: Database): Promise<void> {
  for (const [user, password] of SAMPLE_LOGINS) {
    const accepted = await withClient({ ...target.client, user, password }, async () => true).catch(
      (error) => {
        // 28 คือกลุ่มรหัสของการล็อกอินไม่ผ่าน อย่างอื่นแปลว่ายังไม่ได้คำตอบ
        if (String(error?.code).startsWith("28")) return false;
        throw error;
      },
    );
    if (accepted) throw new SafeError(`บัญชี ${user} ของปลายทางยังใช้รหัสตัวอย่าง ให้เปลี่ยนก่อน`);
  }
}

/** ตรวจไฟล์ให้ครบก่อนแตะปลายทาง แล้วกู้ลงฐานข้อมูลเปล่า */
export async function restoreBackup(request: RestoreRequest): Promise<Manifest> {
  // ใครก็เข้ารหัสด้วยกุญแจสาธารณะได้ ค่านี้จึงเป็นสิ่งเดียวที่บอกว่าไฟล์มาจากงานสำรองจริง
  if (!/^[0-9a-f]{64}$/.test(request.expectedSha256)) {
    throw new SafeError("ต้องใส่ SHA-256 จาก log ของรอบที่สำรอง");
  }
  const actual = await stage("อ่านไฟล์", () => sha256(request.file));
  if (actual !== request.expectedSha256) throw new SafeError("SHA-256 ไม่ตรง ห้ามใช้ไฟล์นี้");

  return withTempDir(async (dir) => {
    const manifest = await stage("ถอดรหัส", () => unseal(request.file, request.identity, dir));
    await stage("ตรวจรหัสของปลายทาง", () => rejectSamplePasswords(request.target));
    await restoreDump(join(dir, DUMP), dir, request.target, manifest.rowCounts);
    return manifest;
  });
}
