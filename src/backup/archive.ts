import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { RowCounts } from "./database.ts";
import { SafeError } from "./stage.ts";
import { run } from "./tools.ts";

const MANIFEST = "manifest.json";
export const DUMP = "database.dump";

export type Manifest = { createdAt: string; commit: string; rowCounts: RowCounts };

/** รวม database.dump ในโฟลเดอร์กับ manifest แล้วเข้ารหัสด้วยกุญแจสาธารณะ */
export async function seal(dir: string, manifest: Manifest, recipient: string): Promise<string> {
  await writeFile(join(dir, MANIFEST), JSON.stringify(manifest));
  const plain = join(dir, "backup.tar");
  await run("tar", ["-cf", plain, "-C", dir, MANIFEST, DUMP]);
  const sealed = `${plain}.age`;
  await run("age", ["--encrypt", "--recipient", recipient, "--output", sealed, plain]);
  return sealed;
}

/** ถอดรหัสลงโฟลเดอร์ที่ให้ ถ้ากุญแจผิดหรือไฟล์ถูกแก้ age จะหยุดเอง */
export async function unseal(file: string, identity: string, dir: string): Promise<Manifest> {
  const plain = join(dir, "backup.tar");
  await run("age", ["--decrypt", "--identity", identity, "--output", plain, file]);
  await run("tar", ["-xf", plain, "-C", dir, MANIFEST, DUMP]);
  const manifest: Partial<Manifest> = JSON.parse(await readFile(join(dir, MANIFEST), "utf8"));
  if (!manifest.rowCounts?.schema_migrations || !manifest.createdAt || !manifest.commit) {
    throw new SafeError("ไฟล์สำรองไม่มีรายละเอียดที่ต้องใช้");
  }
  return manifest as Manifest;
}
