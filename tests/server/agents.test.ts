import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, expect, inject, test, vi } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { joinOrg, newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { DISCOVER, mcpHeaders, newAgent } from "../support/agents.ts";
import { createTestApp } from "../support/app.ts";
import { Browser } from "../support/browser.ts";
import { whileLocked } from "../support/locks.ts";
import { newProject } from "../support/projects.ts";

const ORIGIN = "http://localhost:3000";
const DAY_MS = 86_400_000;
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const db = new pg.Pool({ connectionString: migrateUrl });
const app = createTestApp({ pool });
afterAll(() => Promise.all([pool.end(), db.end()]));

type Issued = { agent: { id: string; name: string }; token: string; expires_at: string };
type Listed = {
  id: string;
  name: string;
  token_created_at: string | null;
  token_expires_at: string | null;
  last_used_at: string | null;
};

let bossUser: TestUser;
let memberUser: TestUser;
let boss: Browser;
let member: Browser;
let orgId: string;
let projectId: string;
beforeEach(async () => {
  bossUser = await signIn(pool);
  memberUser = await signIn(pool, { email: "member@example.com" });
  orgId = await newOrgId(pool, bossUser);
  await joinOrg(pool, bossUser, orgId, memberUser);
  projectId = (await newProject(pool, bossUser, orgId, "CAFE")).id;
  boss = new Browser(app, ORIGIN).as(bossUser);
  member = new Browser(app, ORIGIN).as(memberUser);
});

const pathOf = (project = projectId) => `/api/v1/orgs/${orgId}/projects/${project}/agents`;
const send = (browser: Browser, method: string, path: string, body?: unknown) =>
  browser.request(path, {
    method,
    headers: { Origin: ORIGIN, ...(body !== undefined && { "Content-Type": "application/json" }) },
    body: JSON.stringify(body),
  });
const add = (name: unknown, browser = boss, project = projectId) =>
  send(browser, "POST", pathOf(project), { name });
const reissue = (id: string, browser = boss, project = projectId) =>
  send(browser, "POST", `${pathOf(project)}/${id}/token`);
const remove = (id: string, browser = boss, project = projectId) =>
  send(browser, "DELETE", `${pathOf(project)}/${id}`);
async function issued(response: Response, status = 201): Promise<Issued> {
  expect(response.status).toBe(status);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return (await response.json()) as Issued;
}
async function list(browser = boss): Promise<Listed[]> {
  const response = await send(browser, "GET", pathOf());
  expect(response.status).toBe(200);
  return ((await response.json()) as { agents: Listed[] }).agents;
}
const reasonOf = async (response: Response) =>
  ((await response.json()) as { error: { details?: { reason: string }[] } }).error.details?.[0]
    ?.reason;
const connect = async (token: string) => {
  const init = { method: "POST", headers: mcpHeaders(token), body: JSON.stringify(DISCOVER) };
  return (await new Browser(app, ORIGIN).request("/mcp", init)).status;
};
const countTokens = async () =>
  (await db.query("SELECT 1 FROM agent_tokens WHERE project_id = $1", [projectId])).rowCount;
const snapshot = async () => {
  const read = (table: string) =>
    db.query(`SELECT t::text FROM ${table} t WHERE org_id = $1 ORDER BY 1`, [orgId]);
  return JSON.stringify([(await read("agents")).rows, (await read("agent_tokens")).rows]);
};

test("เพิ่มแล้วได้ token ครั้งเดียวที่ต่อได้ และไม่มีที่อื่น (AC-1)", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { agent, token, expires_at } = await issued(await add(" Claude เครื่องบ้าน "));
  expect(agent).toEqual({ id: expect.any(String), name: "Claude เครื่องบ้าน" });
  expect(await connect(token)).toBe(200);

  const [listed] = await list(member);
  expect(listed).toEqual({
    ...agent,
    token_created_at: expect.stringMatching(/Z$/),
    token_expires_at: expires_at,
    last_used_at: expect.stringMatching(/Z$/),
  });
  const { rows } = await db.query("SELECT token_hash FROM agent_tokens WHERE agent_id = $1", [
    agent.id,
  ]);
  expect(rows[0].token_hash).toEqual(createHash("sha256").update(token).digest());
  const texts = [await snapshot(), JSON.stringify(listed), await (await add(agent.name)).text()];
  texts.push(JSON.stringify(log.mock.calls));
  expect(texts.join("\n")).not.toContain(token);
  log.mockRestore();
});

test.each([undefined, null, 5, "", "  ", "ก".repeat(41), "สอง\nบรรทัด"])(
  "ชื่อ %j ได้ 400 และไม่มีอะไรเพิ่ม (AC-2)",
  async (name) => {
    expect((await add(name)).status).toBe(400);
    expect(await list()).toEqual([]);
  },
);

test("ชื่อซ้ำไม่ได้ในโปรเจกต์เดียวกัน แต่ใช้ชื่อของตัวที่เอาออกแล้วได้ (AC-2)", async () => {
  const both = await Promise.all([add("Claude"), add("cLAUDE")]);
  expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
  const again = await add("claude");
  expect(again.status).toBe(409);
  expect(await reasonOf(again)).toBe("name_taken");

  const other = await newProject(pool, bossUser, orgId, "TEA");
  expect((await add("Claude", boss, other.id)).status).toBe(201);
  const [first] = await list();
  expect((await remove(first?.id ?? "")).status).toBe(204);
  expect((await add("Claude")).status).toBe(201);
});

test("มีได้ 10 ตัวแม้เพิ่มพร้อมกัน และเอาออกแล้วเพิ่มได้ (AC-3)", async () => {
  for (let n = 1; n <= 9; n++) await newAgent(pool, bossUser, orgId, projectId, `ตัวที่ ${n}`);
  const last = await Promise.all([add("ก"), add("ข")]);
  expect(last.map(({ status }) => status).sort()).toEqual([201, 409]);
  const full = last.find(({ status }) => status === 409) as Response;
  expect(await reasonOf(full)).toBe("limit");
  // ชื่อซ้ำบอกทางออก token ใหม่ จึงต้องมาก่อนเพดาน
  expect(await reasonOf(await add("ตัวที่ 1"))).toBe("name_taken");

  const [first] = await list();
  await remove(first?.id ?? "");
  expect((await add("ค")).status).toBe(201);
});

test("ออก token ใหม่แล้วของเก่าใช้ไม่ได้ทันที และยังเป็น agent เดิม (AC-4, AC-12)", async () => {
  const old = await issued(await add("Claude"));
  expect((await list())[0]?.last_used_at).toBeNull();
  expect(await connect(old.token)).toBe(200);
  expect((await list())[0]?.last_used_at).not.toBeNull();

  const fresh = await issued(await reissue(old.agent.id), 200);
  expect(fresh.agent).toEqual(old.agent);
  expect((await list())[0]?.last_used_at).toBeNull();
  expect(await connect(old.token)).toBe(401);
  expect(await connect(fresh.token)).toBe(200);
});

test("ออก token ใหม่พร้อมกันเหลือตัวที่ใช้ได้ตัวเดียว (AC-4)", async () => {
  const { agent } = await issued(await add("Claude"));
  const responses = await Promise.all(Array.from({ length: 5 }, () => reissue(agent.id)));
  const tokens = await Promise.all(responses.map((response) => issued(response, 200)));
  const statuses = [];
  for (const { token } of tokens) statuses.push(await connect(token));
  expect(statuses.sort()).toEqual([200, 401, 401, 401, 401]);
});

test("เอาออกแล้วใช้ token ไม่ได้ หายจากรายการ และทำซ้ำได้ 404 (AC-5)", async () => {
  const { agent, token } = await issued(await add("Claude"));
  expect((await remove(agent.id)).status).toBe(204);
  expect(await connect(token)).toBe(401);
  expect(await list()).toEqual([]);
  expect((await reissue(agent.id)).status).toBe(404);
  expect((await remove(agent.id)).status).toBe(404);
  // ประวัติต้องรู้ว่าใครทำ
  const { rows } = await db.query("SELECT name, removed_at FROM agents WHERE id = $1", [agent.id]);
  expect(rows).toEqual([{ name: "Claude", removed_at: expect.any(Date) }]);
});

test.each(["ออกใหม่ก่อน", "เอาออกก่อน"])(
  "เอาออกพร้อมกับออก token ใหม่ ไม่เหลือ token (%s) (AC-5)",
  async (order) => {
    const { agent } = await issued(await add("Claude"));
    const { sent } = await whileLocked(db, projectId, async (waitForQueue) => {
      const actions = [() => reissue(agent.id), () => remove(agent.id)];
      if (order === "เอาออกก่อน") actions.reverse();
      const sent: Promise<Response>[] = [];
      for (const act of actions) {
        sent.push(act());
        await waitForQueue(sent.length);
      }
      return { sent: Promise.all(sent) };
    });
    const statuses = (await sent).map(({ status }) => status);
    expect(statuses).toEqual(order === "เอาออกก่อน" ? [204, 404] : [200, 204]);
    expect(await countTokens()).toBe(0);
    expect(await list()).toEqual([]);
  },
);

test("สมาชิกดูได้ แต่จัดการไม่ได้ แม้เรียกฐานข้อมูลตรง (AC-6)", async () => {
  const { agent } = await issued(await add("Claude"));
  const before = await snapshot();
  expect(await list(member)).toHaveLength(1);
  for (const response of [
    await add("ใหม่", member),
    await add("", member),
    await reissue(agent.id, member),
    await remove(agent.id, member),
  ]) {
    expect(response.status).toBe(403);
  }
  const hash = randomBytes(32);
  for (const [sql, values] of [
    ["create_agent($1, $2, $3, 'x', $4, 10)", [hash]],
    ["replace_agent_token($1, $2, $3, $4, $5)", [agent.id, hash]],
    ["remove_agent($1, $2, $3, $4)", [agent.id]],
  ] as const) {
    const { rows } = await pool.query(`SELECT result FROM ${sql}`, [
      memberUser.hash,
      orgId,
      projectId,
      ...values,
    ]);
    expect(rows, sql).toEqual([{ result: "forbidden" }]);
  }
  expect(await snapshot()).toBe(before);
});

test("agent ของโปรเจกต์อื่นและรหัสที่ไม่มีได้ 404 เหมือนกัน (AC-7)", async () => {
  const { agent } = await issued(await add("Claude"));
  const other = await newProject(pool, bossUser, orgId, "TEA");
  const before = await snapshot();
  for (const id of [agent.id, "00000000-0000-4000-8000-000000000000", "ไม่ใช่รหัส"]) {
    expect((await reissue(id, boss, other.id)).status, id).toBe(404);
    expect((await remove(id, boss, other.id)).status, id).toBe(404);
  }
  expect((await add("x", boss, "ไม่ใช่รหัส")).status).toBe(404);
  expect(await snapshot()).toBe(before);
});

test("เวลาที่ใช้ล่าสุดเขียนใหม่เมื่อเก่ากว่า 5 นาที (AC-12)", async () => {
  const { agent, token } = await issued(await add("Claude"));
  for (const [minutes, isUpdated] of [
    [4, false],
    [6, true],
  ] as const) {
    const { rows } = await db.query(
      `UPDATE agent_tokens SET last_used_at = now() - make_interval(mins => $2)
       WHERE agent_id = $1 RETURNING last_used_at`,
      [agent.id, minutes],
    );
    expect(await connect(token)).toBe(200);
    const [listed] = await list();
    const usedAt = new Date(listed?.last_used_at ?? 0).getTime();
    expect(usedAt > rows[0].last_used_at.getTime(), `${minutes} นาที`).toBe(isUpdated);
  }
});

test("token หมดอายุ 90 วันหลังออก การใช้งานไม่ต่ออายุ และออกใหม่ได้ (AC-21)", async () => {
  const { agent, token, expires_at } = await issued(await add("Claude"));
  const [listed] = await list();
  const lifetime =
    new Date(expires_at).getTime() - new Date(listed?.token_created_at ?? 0).getTime();
  expect(lifetime).toBe(90 * DAY_MS);

  const expireIn = async (seconds: number) => {
    const { rows } = await db.query(
      `UPDATE agent_tokens SET expires_at = now() + make_interval(secs => $2), last_used_at = NULL
       WHERE agent_id = $1 RETURNING expires_at`,
      [agent.id, seconds],
    );
    return rows[0].expires_at.toISOString();
  };
  const almost = await expireIn(60);
  expect(await connect(token)).toBe(200);
  expect((await list())[0]?.token_expires_at).toBe(almost);

  const passed = await expireIn(0);
  expect(await connect(token)).toBe(401);
  // ยังอยู่ในรายการพร้อมเวลา หน้าทีมจึงบอกได้ว่าหมดอายุ
  expect(await list()).toMatchObject([{ token_expires_at: passed, last_used_at: null }]);

  const fresh = await issued(await reissue(agent.id), 200);
  expect(new Date(fresh.expires_at).getTime()).toBeGreaterThan(Date.now() + 89 * DAY_MS);
  expect(await connect(fresh.token)).toBe(200);
});

test("รอล็อกนานเกินได้ 503 และไม่มีอะไรเปลี่ยน (AC-18)", { timeout: 20_000 }, async () => {
  const { agent } = await issued(await add("Claude"));
  const before = await snapshot();
  const responses = await whileLocked(db, projectId, () =>
    Promise.all([add("ใหม่"), reissue(agent.id), remove(agent.id)]),
  );
  for (const response of responses) {
    expect(response.status).toBe(503);
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
  }
  expect(await snapshot()).toBe(before);
});

test("ออกจากระบบระหว่างรอล็อกได้ 401 และไม่มีอะไรเปลี่ยน (AC-18)", async () => {
  const { agent } = await issued(await add("Claude"));
  const before = await snapshot();
  const { sent } = await whileLocked(db, projectId, async (waitForQueue) => {
    const sent = Promise.all([add("ใหม่"), reissue(agent.id), remove(agent.id)]);
    await waitForQueue(3);
    await db.query("DELETE FROM sessions WHERE user_id = $1", [bossUser.id]);
    return { sent };
  });
  expect((await sent).map(({ status }) => status)).toEqual([401, 401, 401]);
  expect(await snapshot()).toBe(before);
});

test("คนไม่มีสิทธิ์ไม่ต้องรอล็อก จึงทำให้บอร์ดรอไม่ได้ (AC-6)", async () => {
  const response = await whileLocked(db, projectId, () => add("ใหม่", member));
  expect(response.status).toBe(403);
});
