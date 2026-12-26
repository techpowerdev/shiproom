import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, inject, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { createTestApp } from "../support/app.ts";
import { Browser } from "../support/browser.ts";
import { type FakeGoogle, startFakeGoogle } from "../support/fake-google.ts";

const ORIGIN = "http://localhost:3000";
const SESSION = "__Host-session";
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const owner = new pg.Pool({ connectionString: migrateUrl });

let google: FakeGoogle;
let browser: Browser;

beforeAll(async () => {
  google = await startFakeGoogle();
});
beforeEach(async () => {
  google.reset();
  const app = createTestApp({ pool, env: { TEST_GOOGLE_ISSUER_URL: google.issuer } });
  browser = new Browser(app, ORIGIN);
  await browser.signIn();
});
afterAll(() => Promise.all([pool.end(), owner.end(), google.close()]));

const me = () => browser.request("/api/v1/me");
const moveSession = (created: string, expires: string) =>
  owner.query(
    `UPDATE sessions SET created_at = now() - $2::interval, expires_at = now() + $3::interval
     WHERE user_id = (SELECT id FROM users WHERE google_sub = $1)`,
    [google.account.sub, created, expires],
  );

test("ออกจากระบบแล้วคุกกี้เดิมใช้ไม่ได้ (AC-6)", async () => {
  const cookie = browser.cookies.get(SESSION) ?? "";
  expect((await browser.post("/api/v1/auth/sign-out")).status).toBe(204);
  expect(browser.cookies.has(SESSION)).toBe(false);

  browser.cookies.set(SESSION, cookie);
  expect((await me()).status).toBe(401);
  expect((await browser.post("/api/v1/auth/sign-out")).status).toBe(401);
});

test.each([
  ["ไม่ถูกใช้ครบ 30 วัน", "30 days", "0 days"],
  ["ครบ 90 วันนับจากล็อกอิน", "90 days", "0 days"],
])("session ที่%s ตอบ 401 (AC-12)", async (_name, created, expires) => {
  expect((await me()).status).toBe(200);
  await moveSession(created, expires);
  const response = await me();
  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
});

test.each(["", "short", "ก", randomBytes(32).toString("base64url")])(
  "คุกกี้ที่ไม่ใช่ของจริง %j ตอบ 401",
  async (cookie) => {
    browser.cookies.set(SESSION, encodeURIComponent(cookie));
    expect((await me()).status).toBe(401);
  },
);

test("อีเมลในรายการอนุญาตสร้างองค์กรได้ ไม่สนตัวพิมพ์", async () => {
  google.account.email = "Owner@Example.com";
  await browser.signIn();
  expect(await (await me()).json()).toMatchObject({ create_org_blocked_by: null });
});

test.each([
  ["ไม่มี Origin", {}],
  ["Origin อื่น", { Origin: "https://evil.example" }],
  ["Origin เป็น null", { Origin: "null" }],
  ["Origin พอร์ตอื่น", { Origin: "http://localhost:3001" }],
])("คำสั่งที่%s ถูกปฏิเสธและ session ยังอยู่ (AC-15)", async (_name, headers) => {
  const response = await browser.post("/api/v1/auth/sign-out", headers as Record<string, string>);
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
  expect((await me()).status).toBe(200);
});

test("body ที่ไม่ใช่ JSON ถูกปฏิเสธ (AC-15)", async () => {
  const response = await browser.request("/api/v1/auth/sign-out", {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "text/plain" },
    body: "{}",
  });
  expect(response.status).toBe(400);
  expect((await me()).status).toBe(200);
});
