import { Hono } from "hono";
import pg from "pg";
import { afterAll, beforeAll, expect, inject, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { joinOrg, newInvite, newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { newAgent } from "../support/agents.ts";
import { createTestApp } from "../support/app.ts";
import { Browser } from "../support/browser.ts";
import { findOrgLeaks, listEndpoints, takesOrg } from "../support/org-leaks.ts";
import { addCard, newProject, putOnBoard } from "../support/projects.ts";

const ORIGIN = "http://localhost:3000";
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const owner = new pg.Pool({ connectionString: migrateUrl });
const app = createTestApp({ pool });
let userA: TestUser;
let userB: TestUser;
let orgA: string;
let orgB: string;

beforeAll(async () => {
  userA = await signIn(pool);
  userB = await signIn(pool);
  orgA = await newOrgId(pool, userA);
  orgB = await newOrgId(pool, userB, "ความลับของ B");
});
afterAll(() => Promise.all([pool.end(), owner.end()]));

function probe(target: Pick<Hono, "routes" | "request">, ids: Record<string, string> = {}) {
  const as = (user: TestUser) => new Browser(target as typeof app, ORIGIN).as(user);
  return findOrgLeaks({
    app: target,
    outsider: as(userA),
    outsiderOrgId: orgA,
    insider: as(userB),
    ids: { org: orgB, ...ids },
    owner,
  });
}

test("สมาชิกของ A เข้าถึงองค์กร B ไม่ได้ในทุก endpoint (AC-4)", async () => {
  const member = await signIn(pool, { email: "member-of-b@example.com" });
  await joinOrg(pool, userB, orgB, member);
  const invite = await newInvite(pool, userB, orgB, "waiting-for-b@example.com");
  const project = await newProject(pool, userB, orgB, "BBB");
  await addCard(pool, userB, orgB, project.id);
  // การอ่านบอร์ดต้องไปถึงส่วนที่อ่านสปรินต์และการ์ด
  await putOnBoard(owner, project.id);
  const agent = await newAgent(pool, userB, orgB, project.id);
  const ids = {
    user: member.id,
    invite: invite.id,
    project: project.id,
    no: "1",
    agent: agent.id,
  };
  expect(await probe(app, ids)).toEqual([]);
});

// ถ้าเพิ่ม endpoint ที่รับรหัสขององค์กรทางอื่น เทสต์ข้างบนจะมองไม่เห็น จึงต้องตั้งใจเพิ่มชื่อที่นี่
test("endpoint ที่ไม่มีพารามิเตอร์มีเท่าที่ตั้งใจ (AC-4)", () => {
  const others = listEndpoints(app)
    .filter((route) => !takesOrg(route))
    .map(({ method, path }) => `${method} ${path}`);
  expect(others.sort()).toEqual([
    // middleware และคำตอบ 404 ของ /api/*
    "ALL /*",
    "ALL /.well-known/*",
    "ALL /api/*",
    "ALL /api/v1/*",
    "ALL /api/v1/auth/google/*",
    "ALL /assets/*",
    // องค์กรมาจาก token เท่านั้น เทสต์อยู่ที่ tests/server/mcp.test.ts
    "ALL /mcp",
    "ALL /mcp/*",
    "GET /*",
    "GET /api/v1/auth/google",
    "GET /api/v1/auth/google/callback",
    "GET /api/v1/me",
    "GET /assets/*",
    "GET /healthz",
    "POST /api/v1/auth/sign-out",
    "POST /api/v1/invites/accept",
    "POST /api/v1/invites/read",
    "POST /api/v1/orgs",
    "POST /mcp",
  ]);
});

const SECRET_CARD = "card-of-b";

test.each<[string, string, (leaky: Hono) => void]>([
  [
    "คืนข้อมูลของ B",
    "คนนอกไม่ได้ 404",
    (leaky) =>
      leaky.get("/orgs/:org/leak", async (c) => {
        const sql = "SELECT name FROM organizations WHERE id::text = $1";
        const { rows } = await owner.query(sql, [c.req.param("org")]);
        return rows[0] ? c.json(rows[0]) : c.json({}, 404);
      }),
  ],
  [
    "ตอบ 404 แต่แก้ข้อมูลไปแล้ว",
    "ข้อมูลเปลี่ยน",
    (leaky) =>
      leaky.post("/orgs/:org/leak", async (c) => {
        const sql = "UPDATE organizations SET name = name || '!' WHERE id::text = $1";
        await owner.query(sql, [c.req.param("org")]);
        return c.json({}, 404);
      }),
  ],
  [
    "บอกใบ้ในเนื้อหา",
    "บอกใบ้",
    (leaky) =>
      leaky.get("/orgs/:org/leak", (c) => c.json({ hint: c.req.param("org") === orgB }, 404)),
  ],
  [
    "บอกใบ้ใน header",
    "บอกใบ้",
    (leaky) =>
      leaky.get("/orgs/:org/leak", (c) =>
        c.json({}, 404, { "X-Hint": String(c.req.param("org") === orgB) }),
      ),
  ],
  [
    "เปิดทุก method แต่รั่วเฉพาะ POST",
    "POST /orgs/:org/leak: คนนอกไม่ได้ 404",
    (leaky) => leaky.all("/orgs/:org/leak", (c) => c.json({}, c.req.method === "POST" ? 200 : 404)),
  ],
  [
    "ตรวจองค์กรแต่ไม่ตรวจว่าการ์ดเป็นขององค์กรนั้น",
    "คนนอกไม่ได้ 404",
    (leaky) =>
      leaky.get("/orgs/:org/cards/:card", (c) => {
        const isLeak = c.req.param("org") === orgA && c.req.param("card") === SECRET_CARD;
        return c.json({}, isLeak ? 200 : 404);
      }),
  ],
  [
    "ไม่มีใครเข้าถึงได้เลย",
    "ยังไม่ได้ตรวจจริง",
    (leaky) => leaky.get("/orgs/:org/leak", (c) => c.json({}, 404)),
  ],
])("ชุดตรวจจับ endpoint ที่%s (AC-4)", async (_name, reason, addLeak) => {
  const leaky = new Hono();
  addLeak(leaky);
  expect((await probe(leaky, { card: SECRET_CARD })).join("\n")).toContain(reason);
});

test.each(["/orgs/:orgId", "/orgs/:org{[a-z0-9-]+}", "/orgs/:org/x/:unknown"])(
  "ชุดตรวจไม่ยอมผ่านเมื่อไม่รู้จักพารามิเตอร์ใน %s",
  async (path) => {
    const leaky = new Hono();
    leaky.get(path, (c) => c.json({}));
    await expect(probe(leaky)).rejects.toThrow("ไม่รู้จัก");
  },
);

test("ชุดตรวจไม่ผ่านเมื่อไม่พบ endpoint เลย", async () => {
  await expect(probe(new Hono())).rejects.toThrow("ไม่พบ endpoint");
});
