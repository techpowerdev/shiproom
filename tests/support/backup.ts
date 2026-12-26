import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecureContext, TLSSocket } from "node:tls";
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

/** เซิร์ฟเวอร์ที่รับ TLS แบบ Postgres ด้วยใบรับรองที่ออกเอง และจำว่าได้ข้อมูลหลัง TLS หรือไม่ */
export async function startSelfSignedPostgres(dir: string) {
  const [keyFile, certFile] = [join(dir, "tls-key.pem"), join(dir, "tls-cert.pem")];
  const subject = ["-subj", "/CN=127.0.0.2", "-addext", "subjectAltName=IP:127.0.0.2"];
  execFileSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", ...subject].concat([
      "-keyout",
      keyFile,
      "-out",
      certFile,
    ]),
    { stdio: "ignore" },
  );
  const secureContext = createSecureContext({
    key: await readFile(keyFile),
    cert: await readFile(certFile),
  });
  const fake = { port: 0, handshakes: 0, received: 0, close: () => server.close() };
  const server = createServer((socket) => {
    socket.on("error", () => {});
    // ข้อความแรกคือคำขอเปิด TLS ตอบ S แล้วจึงเริ่ม
    socket.once("data", () => {
      fake.handshakes += 1;
      socket.write("S");
      const secure = new TLSSocket(socket, { isServer: true, secureContext });
      secure.on("error", () => {});
      secure.on("data", (chunk) => {
        fake.received += chunk.length;
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.2", resolve));
  fake.port = (server.address() as AddressInfo).port;
  return fake;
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
