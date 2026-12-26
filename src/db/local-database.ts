import { readFile } from "node:fs/promises";
import pg from "pg";
import { migrate } from "./migrate.ts";

// ใช้กับ Postgres ในเครื่องเท่านั้น จึงไม่ใช่ความลับ
const LOCAL_PASSWORD = "local-only";
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export const LOCAL_ADMIN_URL =
  process.env.LOCAL_ADMIN_DATABASE_URL ?? "postgres://postgres:test@localhost:5432/postgres";

export type LocalDatabase = { appUrl: string; migrateUrl: string };

function withDatabase(url: URL, database: string, user?: string): string {
  const copy = new URL(url);
  copy.pathname = `/${database}`;
  if (user) {
    copy.username = user;
    copy.password = LOCAL_PASSWORD;
  }
  return copy.href;
}

async function runAs(url: string, work: (client: pg.Client) => Promise<void>) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

export function parseLocalUrl(adminUrl: string): URL {
  const url = new URL(adminUrl);
  // ค่าท้าย URL เช่น ?host= เปลี่ยนเครื่องปลายทางได้ จึงไม่รับเลย
  if (!LOCAL_HOSTS.includes(url.hostname) || url.search) {
    throw new Error("คำสั่งนี้ใช้กับ Postgres ในเครื่องเท่านั้น");
  }
  return url;
}

/** สร้างฐานข้อมูลในเครื่องพร้อมบัญชีและ migration ถ้า reset จะลบของเดิมก่อน */
export async function prepareLocalDatabase(
  adminUrl: string,
  database:
    | "shiproom_dev"
    | "shiproom_test"
    | "shiproom_test_migrate"
    | "shiproom_test_backup"
    | "shiproom_test_e2e",
  { reset }: { reset: boolean },
): Promise<LocalDatabase> {
  const url = parseLocalUrl(adminUrl);

  await runAs(adminUrl, async (client) => {
    if (reset) await client.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    const found = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [database]);
    if (found.rowCount === 0) await client.query(`CREATE DATABASE ${database}`);
  });

  const setup = await readFile(new URL("./setup-roles.sql", import.meta.url), "utf8");
  await runAs(withDatabase(url, database), async (client) => {
    const { rows } = await client.query<{ rolname: string }>(
      "SELECT rolname FROM pg_roles WHERE rolname IN ('shiproom_app', 'shiproom_migrate')",
    );
    // บัญชีใช้ร่วมกันทั้งเครื่อง ฐานข้อมูลที่สองจึงข้ามการสร้าง แต่ยังต้องให้สิทธิ์
    const statements = setup
      .replace(/CHANGE_ME_\w+/g, LOCAL_PASSWORD)
      .split("\n")
      .filter((line) => !rows.some((row) => line.startsWith(`CREATE ROLE ${row.rolname} `)));
    await client.query(statements.join("\n"));
  });

  const migrateUrl = withDatabase(url, database, "shiproom_migrate");
  await migrate(migrateUrl);
  return { appUrl: withDatabase(url, database, "shiproom_app"), migrateUrl };
}
