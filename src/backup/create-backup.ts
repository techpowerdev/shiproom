import { join } from "node:path";
import { DUMP, seal } from "./archive.ts";
import { withTempDir } from "./clean-up.ts";
import {
  countRows,
  type Database,
  EMPTY_TABLES,
  expectedCounts,
  parseDatabaseUrl,
  type RowCounts,
  withClient,
} from "./database.ts";
import { restoreDump } from "./restore-dump.ts";
import { withScratchDatabase } from "./scratch-database.ts";
import { SafeError, stage } from "./stage.ts";
import { type Storage, upload } from "./storage.ts";
import { POSTGRES_MAJOR, runPostgresTool, sha256 } from "./tools.ts";

export type BackupConfig = {
  source: Database;
  storage: Storage;
  recipient: string;
  commit: string;
};

export function readBackupConfig(env: NodeJS.ProcessEnv): BackupConfig {
  const names = [
    "BACKUP_DATABASE_URL",
    "BACKUP_S3_ENDPOINT",
    "BACKUP_S3_BUCKET",
    "BACKUP_S3_ACCESS_KEY_ID",
    "BACKUP_S3_SECRET_ACCESS_KEY",
    "BACKUP_AGE_RECIPIENT",
  ];
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length > 0) throw new SafeError(`ยังไม่ได้ตั้ง ${missing.join(", ")}`);
  const value = (name: string) => env[name]?.trim() ?? "";

  const recipient = value("BACKUP_AGE_RECIPIENT");
  if (!/^age1[a-z0-9]+$/.test(recipient)) {
    throw new SafeError("BACKUP_AGE_RECIPIENT ต้องเป็นกุญแจสาธารณะที่ขึ้นต้นด้วย age1");
  }
  const endpoint = URL.parse(value("BACKUP_S3_ENDPOINT"));
  if (endpoint?.protocol !== "https:" && endpoint?.hostname !== "127.0.0.1") {
    throw new SafeError("BACKUP_S3_ENDPOINT ต้องเป็น https");
  }
  return {
    source: parseDatabaseUrl("BACKUP_DATABASE_URL", env.BACKUP_DATABASE_URL),
    storage: {
      endpoint: endpoint.origin,
      bucket: value("BACKUP_S3_BUCKET"),
      accessKeyId: value("BACKUP_S3_ACCESS_KEY_ID"),
      secretAccessKey: value("BACKUP_S3_SECRET_ACCESS_KEY"),
    },
    recipient,
    commit: env.GITHUB_SHA ?? "local",
  };
}

/** สำรองและนับแถวจาก snapshot เดียวกัน จึงเทียบกันได้แม้มีคนใช้ระบบอยู่ */
export async function dumpDatabase(
  source: Database,
  dir: string,
  toolMajor = POSTGRES_MAJOR,
): Promise<RowCounts> {
  return withClient(source.client, async (client) => {
    const { rows: about } = await client.query<{ major: number; reads_all: boolean }>(
      `SELECT current_setting('server_version_num')::int / 10000 AS major,
         rolsuper OR rolbypassrls AS reads_all
       FROM pg_roles WHERE rolname = current_user`,
    );
    if ((about[0]?.major ?? 0) > toolMajor) {
      throw new SafeError(`ฐานข้อมูลใหม่กว่าเครื่องมือสำรองรุ่น ${toolMajor} ให้อัปเดต POSTGRES_IMAGE`);
    }
    if (!about[0]?.reads_all) throw new SafeError("บัญชีสำรองอ่านไม่ครบทุกองค์กร ต้องมี BYPASSRLS");

    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows } = await client.query<{ id: string }>("SELECT pg_export_snapshot() AS id");
    const counts = await countRows(client);
    if (!counts.schema_migrations) throw new SafeError("ไม่พบประวัติ migration อาจต่อผิดฐานข้อมูล");
    await runPostgresTool(
      "pg_dump",
      [
        ...["--format", "custom", "--snapshot", rows[0]?.id ?? ""],
        ...EMPTY_TABLES.map((table) => `--exclude-table-data=public.${table}`),
      ],
      { dir, env: await source.toolEnv(dir), outputFile: join(dir, DUMP) },
    );
    return counts;
  });
}

const KEY_TIME = (time: Date) => time.toISOString().replace(/:|\.\d+/g, "");

/** สำรอง ลองกู้ เข้ารหัส แล้วส่ง ถ้าขั้นใดพลาดจะไม่มีไฟล์ในที่เก็บ */
export async function createBackup(config: BackupConfig): Promise<{ key: string; sha256: string }> {
  return withTempDir(async (dir) => {
    const now = new Date();
    const counts = await stage("สำรองข้อมูล", () => dumpDatabase(config.source, dir));
    const rowCounts = expectedCounts(counts);
    await stage("ลองกู้ข้อมูล", () =>
      withScratchDatabase((scratch) => restoreDump(join(dir, DUMP), dir, scratch, rowCounts)),
    );
    const manifest = { createdAt: now.toISOString(), commit: config.commit, rowCounts };
    const sealed = await stage("เข้ารหัส", () => seal(dir, manifest, config.recipient));
    const key = `daily/${KEY_TIME(now)}.tar.age`;
    const digest = await sha256(sealed);
    await stage("ส่งไฟล์", () => upload(config.storage, key, sealed, dir));
    return { key, sha256: digest };
  });
}
