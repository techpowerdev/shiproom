import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, expect, inject, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { createTestApp } from "../support/app.ts";
import { Browser } from "../support/browser.ts";
import { findOrgLeaks, listEndpoints } from "../support/org-leaks.ts";

const ORIGIN = "http://localhost:3000";
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const owner = new pg.Pool({ connectionString: migrateUrl });
const app = createTestApp({ pool });
let memberUser: TestUser;
let ownOrgId: string;
let otherOrgId: string;
let probe: (target: Pick<Hono, "routes" | "request">) => Promise<string[]>;

beforeAll(async () => {
  memberUser = await signIn(pool);
  const otherUser = await signIn(pool);
  ownOrgId = await newOrgId(pool, memberUser);
  otherOrgId = await newOrgId(pool, otherUser, "ความลับของ B");
  probe = (target) => {
    const member = new Browser(target as typeof app, ORIGIN).as(memberUser);
    return findOrgLeaks({ app: target, member, otherOrgId, owner });
  };
});
afterAll(() => Promise.all([pool.end(), owner.end()]));

test("สมาชิกของ A เข้าถึงองค์กร B ไม่ได้ในทุก endpoint (AC-4)", async () => {
  expect(await probe(app)).toEqual([]);
});

// ถ้าเพิ่ม endpoint ที่รับรหัสขององค์กรทางอื่น เทสต์ข้างบนจะมองไม่เห็น จึงต้องตั้งใจเพิ่มชื่อที่นี่
test("endpoint ที่ไม่มี :org มีเท่าที่ตั้งใจ (AC-4)", () => {
  const others = listEndpoints(app)
    .map(({ method, path }) => `${method} ${path}`)
    .filter((name) => !name.includes("/:org"));
  expect(others.sort()).toEqual([
    "GET /*",
    "GET /api/v1/auth/google",
    "GET /api/v1/auth/google/callback",
    "GET /api/v1/me",
    "GET /assets/*",
    "GET /healthz",
    "POST /api/v1/auth/sign-out",
    "POST /api/v1/orgs",
  ]);
});

test.each<[string, (leaky: Hono) => void]>([
  [
    "คืนข้อมูลของ B",
    (leaky) =>
      leaky.get("/api/v1/orgs/:org/leak", async (c) => {
        const sql = "SELECT name FROM organizations WHERE id::text = $1";
        const { rows } = await owner.query(sql, [c.req.param("org")]);
        return rows[0] ? c.json(rows[0]) : c.json({}, 404);
      }),
  ],
  [
    "ตอบ 404 แต่แก้ข้อมูลไปแล้ว",
    (leaky) =>
      leaky.post("/api/v1/orgs/:org/leak", async (c) => {
        const sql = "UPDATE organizations SET name = name || '!' WHERE id::text = $1";
        await owner.query(sql, [c.req.param("org")]);
        return c.json({}, 404);
      }),
  ],
  [
    "บอกใบ้ว่า B มีอยู่จริง",
    (leaky) =>
      leaky.get("/api/v1/orgs/:org/leak", (c) =>
        c.json({ hint: c.req.param("org") === otherOrgId }, 404),
      ),
  ],
])("ชุดตรวจจับ endpoint ที่%sได้ (AC-4)", async (_name, addLeak) => {
  const leaky = new Hono();
  addLeak(leaky);
  expect(await probe(leaky)).toHaveLength(1);
});

test("ชุดตรวจไม่ผ่านเมื่อไม่พบ endpoint เลย", async () => {
  await expect(probe(new Hono())).rejects.toThrow("ไม่พบ endpoint");
});

test("สมาชิกยังอ่านองค์กรของตัวเองได้", async () => {
  const member = new Browser(app, ORIGIN).as(memberUser);
  expect((await member.request(`/api/v1/orgs/${ownOrgId}`)).status).toBe(200);
});
