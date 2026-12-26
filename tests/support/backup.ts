import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { LOCAL_ADMIN_URL, prepareLocalDatabase } from "../../src/db/local-database.ts";

export const BACKUP_PASSWORD = "local-only-backup-password-0123456789";

export const backupRoleSql = () =>
  readFile(new URL("../../src/db/setup-backup-role.sql", import.meta.url), "utf8");

/** ฐานข้อมูลต้นทางที่มีบัญชีสำรอง แยกจากเทสต์อื่นเพราะมีการเพิ่มตาราง */
export async function prepareBackupSource() {
  const urls = await prepareLocalDatabase(LOCAL_ADMIN_URL, "shiproom_test_backup", { reset: true });
  const adminUrl = new URL(LOCAL_ADMIN_URL);
  adminUrl.pathname = "/shiproom_test_backup";
  const admin = new pg.Client({ connectionString: adminUrl.href });
  await admin.connect();
  await admin.query((await backupRoleSql()).replace("'CHANGE_ME_BACKUP'", `'${BACKUP_PASSWORD}'`));
  const backupUrl = new URL(urls.appUrl);
  backupUrl.username = "shiproom_backup";
  backupUrl.password = BACKUP_PASSWORD;
  return { ...urls, backupUrl: backupUrl.href, admin };
}

export async function newWorkDir() {
  const dir = await mkdtemp(join(tmpdir(), "shiproom-test-"));
  return { dir, remove: () => rm(dir, { recursive: true, force: true }) };
}

export function newKey(dir: string, name: string) {
  const identity = join(dir, `${name}.key`);
  execFileSync("age-keygen", ["-o", identity], { stdio: "ignore" });
  const recipient = execFileSync("age-keygen", ["-y", identity], { encoding: "utf8" }).trim();
  return { identity, recipient };
}

/** รันคำสั่งแบบเดียวกับของจริง คืนรหัสจบและทุกอย่างที่พิมพ์ */
export function startCli(script: string, args: string[], env: Record<string, string>) {
  const child = spawn(process.execPath, [`src/backup/${script}`, ...args], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  const done = new Promise<{ code: number | null; output: string }>((resolve) => {
    child.on("close", (code) => resolve({ code, output }));
  });
  return { child, done };
}
