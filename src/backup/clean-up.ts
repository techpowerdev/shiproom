import { rmSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const pending = new Set<() => void>();
let listening = false;

function runAll() {
  for (const cleanUp of [...pending].reverse()) {
    try {
      cleanUp();
    } catch {
      // ทำตัวที่เหลือต่อ
    }
  }
  pending.clear();
}

/** ลงทะเบียนสิ่งที่ต้องเก็บกวาดแม้ถูกสั่งหยุดกลางทาง คืนฟังก์ชันที่เก็บกวาดทันที */
export function onExit(cleanUp: () => void): () => void {
  if (!listening) {
    listening = true;
    process.on("exit", runAll);
    // SIGHUP คือปิดหน้าต่าง terminal หรือ SSH หลุด
    process.on("SIGHUP", () => process.exit(129));
    process.on("SIGINT", () => process.exit(130));
    process.on("SIGTERM", () => process.exit(143));
  }
  pending.add(cleanUp);
  return () => {
    if (pending.delete(cleanUp)) cleanUp();
  };
}

/** โฟลเดอร์ชั่วคราวที่เจ้าของเครื่องอ่านได้คนเดียว (mkdtemp สร้างด้วยสิทธิ์ 0700) */
export async function withTempDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "shiproom-backup-"));
  const remove = onExit(() => rmSync(dir, { recursive: true, force: true }));
  try {
    return await work(dir);
  } finally {
    remove();
  }
}
