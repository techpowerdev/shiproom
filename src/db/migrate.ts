import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const MIGRATIONS_DIR = fileURLToPath(new URL("./migrations", import.meta.url));
const FILE_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;
// เลขใดก็ได้ที่ใช้ร่วมกัน กันการรันพร้อมกันสองที่
const LOCK_ID = 7_201_001;

type Migration = { name: string; sql: string; checksum: string };

async function readMigrations(dir: string): Promise<Migration[]> {
  const names = (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort();
  const invalid = names.filter((name) => !FILE_NAME.test(name));
  if (invalid.length > 0) throw new Error(`ชื่อ migration ไม่ถูกต้อง: ${invalid.join(", ")}`);
  return Promise.all(
    names.map(async (name) => {
      // ตัด CR เพื่อให้ค่าแฮชเท่ากันทุกระบบปฏิบัติการ
      const sql = (await readFile(join(dir, name), "utf8")).replaceAll("\r\n", "\n");
      return { name, sql, checksum: createHash("sha256").update(sql).digest("hex") };
    }),
  );
}

/** รัน migration ที่ยังไม่เคยรันตามลำดับ คืนชื่อไฟล์ที่รันรอบนี้ */
export async function migrate(databaseUrl: string, dir = MIGRATIONS_DIR): Promise<string[]> {
  const migrations = await readMigrations(dir);
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    // ทั้งชุดอยู่ใน transaction เดียว ถ้าไฟล์ใดพลาดจะไม่เหลืออะไรค้างครึ่งทาง
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [LOCK_ID]);
    await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
      name text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query<{ name: string; checksum: string }>(
      "SELECT name, checksum FROM public.schema_migrations ORDER BY name",
    );
    const applied = new Map(rows.map((row) => [row.name, row.checksum]));
    const latest = rows.at(-1)?.name ?? "";

    const missing = [...applied.keys()].filter((name) => !migrations.some((m) => m.name === name));
    if (missing.length > 0) throw new Error(`ไม่พบไฟล์ที่เคยรัน: ${missing.join(", ")}`);

    const ran: string[] = [];
    for (const { name, sql, checksum } of migrations) {
      const previous = applied.get(name);
      if (previous === checksum) continue;
      if (previous) throw new Error(`${name} ถูกแก้หลังใช้งานไปแล้ว ให้สร้างไฟล์ใหม่`);
      if (name < latest) throw new Error(`${name} มาก่อน ${latest} ที่รันไปแล้ว ให้เปลี่ยนเลข`);
      await client.query(sql);
      await client.query("INSERT INTO public.schema_migrations (name, checksum) VALUES ($1, $2)", [
        name,
        checksum,
      ]);
      ran.push(name);
    }
    await client.query("COMMIT");
    return ran;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}
