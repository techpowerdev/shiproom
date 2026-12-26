import { spawn } from "node:child_process";
import { once } from "node:events";
import pg from "pg";
import { afterAll, beforeAll, expect, inject, test } from "vitest";
import { assertSafeRole } from "../../src/db/assert-safe-role.ts";
import { LOCAL_ADMIN_URL } from "../../src/db/local-database.ts";
import { TEST_ENV } from "../support/app.ts";

const { appUrl, migrateUrl } = inject("database");
const admin = new pg.Client({ connectionString: LOCAL_ADMIN_URL });

const as = (user: string) => {
  const url = new URL(appUrl);
  url.username = user;
  return url.href;
};
const adminUrl = () => {
  const url = new URL(LOCAL_ADMIN_URL);
  url.pathname = new URL(appUrl).pathname;
  return url.href;
};
const check = async (connectionString: string) => {
  const pool = new pg.Pool({ connectionString });
  try {
    await assertSafeRole(pool);
  } finally {
    await pool.end();
  }
};

const DROP =
  "DROP ROLE IF EXISTS shiproom_test_bypass, shiproom_test_member, shiproom_test_indirect";
beforeAll(async () => {
  await admin.connect();
  await admin.query(`${DROP};
    CREATE ROLE shiproom_test_bypass LOGIN BYPASSRLS PASSWORD 'local-only';
    CREATE ROLE shiproom_test_member LOGIN PASSWORD 'local-only' IN ROLE shiproom_migrate;
    CREATE ROLE shiproom_test_indirect LOGIN PASSWORD 'local-only' IN ROLE shiproom_test_bypass;`);
});
afterAll(async () => {
  await admin.query(DROP);
  await admin.end();
});

test("AC-17 บัญชีของแอปผ่าน", async () => {
  await expect(check(appUrl)).resolves.toBeUndefined();
});

test.each([
  ["superuser", adminUrl, "ข้าม RLS"],
  ["BYPASSRLS", () => as("shiproom_test_bypass"), "ข้าม RLS"],
  ["สมาชิกของบัญชีที่มี BYPASSRLS", () => as("shiproom_test_indirect"), "ข้าม RLS"],
  ["เจ้าของตาราง", () => migrateUrl, "เจ้าของตาราง"],
  ["สมาชิกของเจ้าของตาราง", () => as("shiproom_test_member"), "เจ้าของตาราง"],
])("AC-17 ไม่ยอมรับ %s", async (_name, url, message) => {
  await expect(check(url())).rejects.toThrow(message);
});

test("AC-17 เซิร์ฟเวอร์ปิดตัวเมื่อบัญชีผิด", async () => {
  const server = spawn(process.execPath, ["src/server/main.ts"], {
    env: { ...TEST_ENV, PORT: "3199", DATABASE_URL: migrateUrl },
  });
  let stderr = "";
  server.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  try {
    const [code] = await once(server, "close");
    expect(code).not.toBe(0);
    expect(stderr).toContain("เป็นเจ้าของตาราง");
  } finally {
    server.kill();
  }
});
