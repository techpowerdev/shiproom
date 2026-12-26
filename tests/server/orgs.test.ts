import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, expect, inject, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { createTestApp } from "../support/app.ts";
import { Browser } from "../support/browser.ts";

const ORIGIN = "http://localhost:3000";
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const owner = new pg.Pool({ connectionString: migrateUrl });
const app = createTestApp({ pool });
afterAll(() => Promise.all([pool.end(), owner.end()]));

let user: TestUser;
let browser: Browser;
beforeEach(async () => {
  user = await signIn(pool, { email: "owner@example.com" });
  browser = new Browser(app, ORIGIN).as(user);
});

const create = (
  name: unknown,
  { key = randomUUID() as string, headers = {}, from = browser } = {},
) =>
  from.request("/api/v1/orgs", {
    method: "POST",
    headers: {
      Origin: ORIGIN,
      "Content-Type": "application/json",
      "Idempotency-Key": key,
      ...headers,
    },
    body: JSON.stringify({ name }),
  });
const readOrg = async (response: Response) =>
  ((await response.json()) as { org: { id: string; name: string } }).org;
const createdCount = async () =>
  (await owner.query("SELECT 1 FROM organizations WHERE created_by = $1", [user.id])).rowCount;

test("อีเมลที่อนุญาตสร้างองค์กรได้และเป็นเจ้าของ (AC-2)", async () => {
  const response = await create("  ทีมของฉัน ");
  expect(response.status).toBe(201);
  const org = await readOrg(response);
  expect(org).toEqual({ id: expect.any(String), name: "ทีมของฉัน" });

  const read = await browser.request(`/api/v1/orgs/${org.id}`);
  expect(await read.json()).toEqual({
    ...org,
    time_zone: "Asia/Bangkok",
    role: "owner",
    projects: [],
  });
  expect(read.headers.get("Cache-Control")).toBe("no-store");
});

test("อีเมลที่ไม่อยู่ในรายการสร้างไม่ได้ (AC-3)", async () => {
  user = await signIn(pool, { email: "other@example.com" });
  const response = await create("ทีม", { from: new Browser(app, ORIGIN).as(user) });
  expect(response.status).toBe(403);
  expect(await createdCount()).toBe(0);
});

test("รายการว่างไม่มีใครสร้างได้ (AC-3)", async () => {
  const closed = createTestApp({ pool, env: { ALLOWED_OWNER_EMAILS: "" } });
  const response = await create("ทีม", { from: new Browser(closed, ORIGIN).as(user) });
  expect(response.status).toBe(403);
});

test("ครบ 5 องค์กรแล้วสร้างเพิ่มไม่ได้ แต่ส่งคำขอเดิมซ้ำได้ผลเดิม (AC-3, AC-11)", async () => {
  const key = randomUUID();
  const responses = await Promise.all(
    [key, ...Array.from({ length: 7 }, () => randomUUID())].map((k) => create("ทีม", { key: k })),
  );
  expect(responses.filter(({ status }) => status === 201)).toHaveLength(5);
  expect(responses.filter(({ status }) => status === 403)).toHaveLength(3);
  expect(await createdCount()).toBe(5);

  const { rows } = await owner.query(
    "SELECT id, create_key FROM organizations WHERE created_by = $1 LIMIT 1",
    [user.id],
  );
  const again = await create("ทีม", { key: rows[0].create_key });
  expect(again.status).toBe(200);
  expect(await again.json()).toEqual({ org: { id: rows[0].id, name: "ทีม" } });
});

test("ส่งคำขอเดิมพร้อมกันได้องค์กรเดียว (AC-11)", async () => {
  const key = randomUUID();
  const responses = await Promise.all(Array.from({ length: 5 }, () => create("ทีม", { key })));
  expect(responses.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 201]);
  const orgs = await Promise.all(responses.map(readOrg));
  expect(new Set(orgs.map(({ id }) => id)).size).toBe(1);
  expect(await createdCount()).toBe(1);
});

test("คีย์เดิมแต่ชื่อใหม่บอกองค์กรที่สร้างไว้แล้ว (AC-11)", async () => {
  const key = randomUUID();
  const org = await readOrg(await create("ชื่อแรก", { key }));
  const response = await create("ชื่อใหม่", { key });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: { code: "CONFLICT", details: [{ org }] } });
  expect(await createdCount()).toBe(1);
});

test("คีย์ของคนอื่นไม่ทำให้เห็นองค์กรของเขา (AC-11)", async () => {
  const key = randomUUID();
  const org = await readOrg(await create("ทีม", { key }));
  const other = await signIn(pool, { email: "owner@example.com" });
  const response = await create("ทีม", { key, from: new Browser(app, ORIGIN).as(other) });
  expect(response.status).toBe(201);
  expect((await readOrg(response)).id).not.toBe(org.id);
});

test.each([
  undefined,
  null,
  5,
  ["ทีม"],
  "",
  "   ",
  "ก".repeat(81),
  "a\u0000b",
  "a\nb",
  "\u202egnp.exe",
  "\ud800",
])("ชื่อ %j ใช้ไม่ได้", async (name) => {
  expect((await create(name)).status).toBe(400);
  expect(await createdCount()).toBe(0);
});

test("ชื่อ 80 ตัวอักษรและอีโมจิใช้ได้", async () => {
  expect((await create("🚀".repeat(80))).status).toBe(201);
});

test.each(["", "ก", "a b", "x".repeat(101)])("Idempotency-Key %j ใช้ไม่ได้", async (key) => {
  const headers: Record<string, string> = { "Idempotency-Key": encodeURI(key) };
  if (key === "a b") headers["Idempotency-Key"] = key;
  if (key === "ก") headers["Idempotency-Key"] = "\u00e9";
  expect((await create("ทีม", { headers })).status).toBe(400);
});

test.each(["", "{", "null", "[]", '"ทีม"'])("body %j ตอบ 400", async (body) => {
  const response = await browser.request("/api/v1/orgs", {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json", "Idempotency-Key": "k" },
    body,
  });
  expect(response.status).toBe(400);
});

test("body ใหญ่เกินไปถูกปฏิเสธ", async () => {
  expect((await create("ก".repeat(70_000))).status).toBe(400);
});

test("เว็บอื่นสั่งสร้างองค์กรแทนไม่ได้ (AC-15)", async () => {
  const response = await create("ทีม", { headers: { Origin: "https://evil.example" } });
  expect(response.status).toBe(403);
  expect(await createdCount()).toBe(0);
});

test("ยังไม่ล็อกอินสร้างหรืออ่านองค์กรไม่ได้", async () => {
  const orgId = await newOrgId(pool, user);
  const stranger = new Browser(app, ORIGIN);
  expect((await create("ทีม", { from: stranger })).status).toBe(401);
  expect((await stranger.request(`/api/v1/orgs/${orgId}`)).status).toBe(401);
});
