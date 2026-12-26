import pg from "pg";
import { afterAll, beforeEach, expect, inject, test, vi } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { newAgentToken } from "../../src/server/tokens.ts";
import { newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { DISCOVER, mcpHeaders, newAgent, type TestAgent } from "../support/agents.ts";
import { createTestApp } from "../support/app.ts";
import { Browser } from "../support/browser.ts";
import { newProject } from "../support/projects.ts";

const ORIGIN = "http://localhost:3000";
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const db = new pg.Pool({ connectionString: migrateUrl });
afterAll(() => Promise.all([pool.end(), db.end()]));

let app: ReturnType<typeof createTestApp>;
let owner: TestUser;
let orgId: string;
let projectId: string;
let agent: TestAgent;
let client: Browser;
beforeEach(async () => {
  app = createTestApp({ pool });
  owner = await signIn(pool);
  orgId = await newOrgId(pool, owner, "องค์กรลับ");
  projectId = (await newProject(pool, owner, orgId, "CAFE", "โปรเจกต์ลับ")).id;
  agent = await newAgent(pool, owner, orgId, projectId, "ชื่อลับ");
  client = new Browser(app, ORIGIN);
});

type CallOptions = {
  from?: Browser;
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
};
const call = (
  token: string | undefined,
  { from = client, method = "POST", body = DISCOVER, headers = {} }: CallOptions = {},
) =>
  from.request("/mcp", {
    method,
    headers: { ...mcpHeaders(token), ...headers },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });

test("รุ่น 2026-07-28 ต่อได้ ไม่มีเครื่องมือ และไม่บอกข้อมูลของลูกค้า (AC-9)", async () => {
  const response = await call(agent.token);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  const text = await response.text();
  expect(JSON.parse(text).result.capabilities).not.toHaveProperty("tools");
  expect(text).not.toMatch(/ลับ|CAFE/);
  for (const id of [orgId, projectId, agent.id]) expect(text).not.toContain(id);
});

test("รุ่นก่อนหน้าต่อได้ และไม่มีเครื่องมือ (AC-9)", async () => {
  const response = await client.request("/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${agent.token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    }),
  });
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text).toContain('"protocolVersion":"2025-11-25"');
  expect(text).not.toContain('"tools"');
  expect(text).not.toMatch(/ลับ|CAFE/);
});

test("token ที่ใช้ไม่ได้ทุกแบบได้ 401 เหมือนกัน (AC-8)", async () => {
  const replaced = await newAgent(pool, owner, orgId, projectId, "ถูกแทน");
  await db.query("UPDATE agent_tokens SET token_hash = $1 WHERE agent_id = $2", [
    newAgentToken().hash,
    replaced.id,
  ]);
  const expired = await newAgent(pool, owner, orgId, projectId, "หมดอายุ");
  await db.query("UPDATE agent_tokens SET expires_at = now() WHERE agent_id = $1", [expired.id]);
  const removed = await newAgent(pool, owner, orgId, projectId, "เอาออก");
  await pool.query("SELECT remove_agent($1, $2, $3, $4)", [
    owner.hash,
    orgId,
    projectId,
    removed.id,
  ]);
  // ด่านที่สอง เผื่อแถว token ค้างอยู่หลังเอาออก
  const leftover = await newAgent(pool, owner, orgId, projectId, "ค้าง");
  await db.query("UPDATE agents SET removed_at = now() WHERE id = $1", [leftover.id]);

  const answers = new Set<string>();
  for (const token of [
    undefined,
    "",
    "ab",
    owner.cookie,
    newAgentToken().token,
    replaced.token,
    expired.token,
    removed.token,
    leftover.token,
  ]) {
    const response = await call(token);
    expect(response.status, token).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
    const text = (await response.text()).replace(/"request_id":"[^"]*"/, "");
    answers.add(JSON.stringify([text, [...response.headers]]));
  }
  expect(answers.size).toBe(1);
  expect([...answers][0]).toContain("ขอคำสั่งต่อใหม่จากเจ้าขององค์กร");
});

test("คุกกี้ใช้กับ /mcp ไม่ได้ และ token ของ agent ใช้กับเว็บไม่ได้ (AC-8)", async () => {
  const browser = new Browser(app, ORIGIN).as(owner);
  expect((await browser.request("/api/v1/me")).status).toBe(200);
  expect((await call(undefined, { from: browser })).status).toBe(401);

  const authorization = { Authorization: `Bearer ${agent.token}` };
  expect((await client.request("/api/v1/me", { headers: authorization })).status).toBe(401);
  client.cookies.set("__Host-session", agent.token);
  expect((await client.request("/api/v1/me")).status).toBe(401);
});

test("เว็บอื่นเรียกไม่ได้ ส่วนคำขอที่ไม่มี Origin และหน้าเว็บของเราเรียกได้ (AC-10)", async () => {
  for (const origin of ["https://evil.example", "null"]) {
    const response = await call(agent.token, { headers: { Origin: origin } });
    expect(response.status, origin).toBe(403);
  }
  expect((await call(agent.token, { headers: { Origin: ORIGIN } })).status).toBe(200);
  expect((await call(agent.token)).status).toBe(200);
  // ด่านเดิมของหน้าเว็บยังปฏิเสธคำขอที่ไม่มี Origin
  const browser = new Browser(app, ORIGIN).as(owner);
  expect((await browser.request("/api/v1/orgs", { method: "POST" })).status).toBe(403);
});

test("ไม่เปิดการเชื่อมต่อค้าง (AC-10)", async () => {
  for (const method of ["GET", "DELETE"]) {
    const response = await call(agent.token, { method });
    expect(response.status, method).toBe(405);
    expect(response.headers.get("Allow")).toBe("POST");
    expect((await call(undefined, { method })).status, method).toBe(401);
  }
  const listen = {
    ...DISCOVER,
    method: "subscriptions/listen",
    params: { ...DISCOVER.params, notifications: { toolsListChanged: true } },
  };
  const headers = { "Mcp-Method": "subscriptions/listen" };
  const response = await call(agent.token, { body: listen, headers });
  // อ่านจนจบได้ แปลว่าเซิร์ฟเวอร์ปิดการเชื่อมต่อเอง
  expect(await response.text()).toContain('"error"');
});

test("หลายคำสั่งในคำขอเดียว JSON เสีย และเนื้อหาใหญ่เกินได้ 400 (AC-11)", async () => {
  expect((await call(agent.token, { body: [DISCOVER, DISCOVER] })).status).toBe(400);
  expect((await call(agent.token, { body: [] })).status).toBe(400);
  const large = { ...DISCOVER, padding: "x".repeat(65 * 1024) };
  const tooLarge = await call(agent.token, { body: large });
  expect(tooLarge.status).toBe(400);
  expect(await tooLarge.text()).toContain("ใหญ่เกินไป");
  const broken = await client.request("/mcp", {
    method: "POST",
    headers: mcpHeaders(agent.token),
    body: "{",
  });
  expect(broken.status).toBe(400);
});

test("agent เรียกได้ 120 ครั้งต่อนาที โดยไม่กระทบตัวอื่น (AC-11)", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const other = await newAgent(pool, owner, orgId, projectId, "อีกตัว");
    for (let n = 0; n < 120; n++) expect((await call(agent.token)).status).toBe(200);
    const query = vi.spyOn(pool, "connect");
    const response = await call(agent.token);
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(query).not.toHaveBeenCalled();
    query.mockRestore();
    expect((await call(agent.token, { from: new Browser(app, ORIGIN) })).status).toBe(429);
    expect((await call(other.token)).status).toBe(200);
    vi.advanceTimersByTime(60_000);
    expect((await call(agent.token)).status).toBe(200);
  } finally {
    vi.useRealTimers();
  }
});

test("token เสียจาก IP เดียวเกิน 60 ครั้ง หยุดเฉพาะ /mcp ของ IP นั้น (AC-11)", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    for (let n = 0; n < 60; n++) {
      const token = n % 2 ? undefined : newAgentToken().token;
      expect((await call(token)).status).toBe(401);
    }
    const query = vi.spyOn(pool, "connect");
    for (const token of [undefined, newAgentToken().token, agent.token]) {
      const response = await call(token);
      expect(response.status).toBe(429);
      expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    }
    expect(query).not.toHaveBeenCalled();
    query.mockRestore();
    expect((await call(agent.token, { from: new Browser(app, ORIGIN) })).status).toBe(200);
    expect((await client.as(owner).request("/api/v1/me")).status).toBe(200);
    vi.advanceTimersByTime(60_000);
    expect((await call(agent.token)).status).toBe(200);
  } finally {
    vi.useRealTimers();
  }
});

test("token และเนื้อหาของคำขอไม่อยู่ใน log (AC-1)", async () => {
  const methods = ["error", "warn", "info", "log", "debug"] as const;
  const spies = methods.map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
  await call(agent.token, { body: { jsonrpc: "2.0", id: 1, method: "ความลับ", params: 5 } });
  await call(agent.token, { body: { secret: "ความลับ" } });
  await call(agent.token, { headers: { "MCP-Protocol-Version": "ผิด".length.toString() } });
  await call(newAgentToken().token);
  const logged = JSON.stringify(spies.map((spy) => spy.mock.calls));
  for (const spy of spies) spy.mockRestore();
  expect(logged).not.toContain("shiproom_agent_");
  expect(logged).not.toContain("ความลับ");
});

test("ที่หาข้อมูล OAuth ได้ 404 ไม่ใช่หน้าเว็บ", async () => {
  for (const name of ["oauth-protected-resource", "oauth-authorization-server/mcp"]) {
    const response = await client.request(`/.well-known/${name}`);
    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toContain("application/json");
  }
});
