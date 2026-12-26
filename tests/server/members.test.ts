import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, expect, inject, test, vi } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { createTestApp } from "../support/app.ts";
import { Browser } from "../support/browser.ts";

const ORIGIN = "http://localhost:3000";
const MISSING_ID = "00000000-0000-4000-8000-000000000000";
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const owner = new pg.Pool({ connectionString: migrateUrl });
const app = createTestApp({ pool });
afterAll(() => Promise.all([pool.end(), owner.end()]));

let bossUser: TestUser;
let maniUser: TestUser;
let boss: Browser;
let mani: Browser;
let orgId: string;
beforeEach(async () => {
  bossUser = await signIn(pool, { email: "boss@example.com" });
  maniUser = await signIn(pool, { email: "mani@example.com" });
  boss = new Browser(app, ORIGIN).as(bossUser);
  mani = new Browser(app, ORIGIN).as(maniUser);
  orgId = await newOrgId(pool, bossUser, "ทีมลับ");
});

const send = (browser: Browser, method: string, path: string, body?: unknown) =>
  browser.request(`/api/v1${path}`, {
    method,
    headers: { Origin: ORIGIN, ...(body !== undefined && { "Content-Type": "application/json" }) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const createInvite = (email: unknown, browser = boss) =>
  send(browser, "POST", `/orgs/${orgId}/invites`, { email });
async function invite(email: string) {
  const response = await createInvite(email);
  expect(response.status).toBe(201);
  const body = (await response.json()) as { invite: { id: string }; url: string };
  return { ...body, token: new URL(body.url).hash.slice(1) };
}
const accept = (browser: Browser, token: unknown) =>
  send(browser, "POST", "/invites/accept", { token });
const read = (browser: Browser, token: unknown) =>
  send(browser, "POST", "/invites/read", { token });
const errorOf = async (response: Response) =>
  ((await response.json()) as { error: { code: string; details?: unknown } }).error;
async function join() {
  const { token } = await invite("mani@example.com");
  expect((await accept(mani, token)).status).toBe(200);
  return token;
}

test("เชิญจนเข้าร่วม และทุกคนเห็นรายชื่อ (AC-1, AC-2)", async () => {
  const created = await createInvite(" Mani@Example.com ");
  expect(created.headers.get("Cache-Control")).toBe("no-store");
  const body = (await created.json()) as { invite: object; url: string };
  expect(body.invite).toEqual({
    id: expect.any(String),
    email: "mani@example.com",
    expires_at: expect.stringMatching(/Z$/),
  });
  expect(body.url).toMatch(/^http:\/\/localhost:3000\/invite\?openExternalBrowser=1#[\w-]{43}$/);
  const list = await send(boss, "GET", `/orgs/${orgId}/invites`);
  expect(await list.json()).toEqual({ invites: [body.invite] });

  const token = new URL(body.url).hash.slice(1);
  const opened = await read(mani, token);
  const org = { id: orgId, name: "ทีมลับ" };
  expect(await opened.json()).toEqual({ status: "ok", org, invited_by: "ทดสอบ" });
  expect((await send(mani, "GET", `/orgs/${orgId}`)).status).toBe(404);
  expect(await (await accept(mani, token)).json()).toEqual({ org });

  const members = await send(mani, "GET", `/orgs/${orgId}/members`);
  expect(members.headers.get("Cache-Control")).toBe("no-store");
  expect(await members.json()).toEqual({
    members: [
      { id: bossUser.id, name: "ทดสอบ", email: "boss@example.com", role: "owner" },
      { id: maniUser.id, name: "ทดสอบ", email: "mani@example.com", role: "member" },
    ],
  });
});

test("token ไม่อยู่ในฐานข้อมูล log หรือคำตอบอื่น (AC-1)", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { token } = await invite("mani@example.com");
  const { rows } = await owner.query(
    "SELECT i::text AS row, token_hash FROM invites i WHERE org_id = $1",
    [orgId],
  );
  expect(rows[0].token_hash).toEqual(createHash("sha256").update(token).digest());
  const texts = [rows[0].row, await (await send(boss, "GET", `/orgs/${orgId}/invites`)).text()];
  for (const path of ["read", "accept"]) {
    const broken = await send(mani, "POST", `/invites/${path}`, `{"token":"${token}`);
    expect(broken.status).toBe(404);
    texts.push(await broken.text());
  }
  await createInvite("ผิด@รูป@แบบ");
  texts.push(JSON.stringify(log.mock.calls));
  expect(texts.join("\n")).not.toContain(token);
  expect(texts.at(-1)).not.toContain("ผิด@รูป");
  log.mockRestore();
});

test.each([undefined, null, 5, "", "mani", "a@b@c"])("อีเมล %j เชิญไม่ได้ (AC-1)", async (email) => {
  expect((await createInvite(email)).status).toBe(400);
});

test("บัญชีอื่นได้ 403 ที่ไม่บอกอะไร และคำเชิญยังใช้ได้ (AC-4)", async () => {
  const { token } = await invite("mani@example.com");
  const other = new Browser(app, ORIGIN).as(await signIn(pool, { email: "other@example.com" }));
  for (const response of [await read(other, token), await accept(other, token)]) {
    expect(response.status).toBe(403);
    expect(await response.text()).not.toMatch(/ทีมลับ|mani@|boss@|ทดสอบ/);
  }
  expect((await accept(mani, token)).status).toBe(200);
});

test("ลิงก์ที่ใช้ไม่ได้ทุกแบบตอบเหมือนกัน (AC-5)", async () => {
  const cancelled = await invite("mani@example.com");
  await send(boss, "DELETE", `/orgs/${orgId}/invites/${cancelled.invite.id}`);
  const replaced = await invite("mani@example.com");
  const expired = await invite("mani@example.com");
  await owner.query("UPDATE invites SET expires_at = now() WHERE org_id = $1", [orgId]);
  const answers = new Set<string>();
  const tokens = [cancelled.token, replaced.token, expired.token, "x".repeat(43), "x", null];
  for (const token of tokens) {
    for (const response of [await read(mani, token), await accept(mani, token)]) {
      expect(response.status).toBe(404);
      answers.add((await response.text()).replace(/"request_id":"[^"]*"/, ""));
    }
  }
  expect(answers.size).toBe(1);
});

test("สมาชิกทำแทนเจ้าของไม่ได้ และรหัสที่ลองไม่เปลี่ยนคำตอบ (AC-7)", async () => {
  await join();
  const { invite: pending } = await invite("b@example.com");
  const responses = [
    await createInvite("c@example.com", mani),
    await createInvite("ผิดรูปแบบ", mani),
    await send(mani, "GET", `/orgs/${orgId}/invites`),
    ...(await Promise.all(
      [pending.id, MISSING_ID, "x"].map((id) =>
        send(mani, "DELETE", `/orgs/${orgId}/invites/${id}`),
      ),
    )),
    ...(await Promise.all(
      [bossUser.id, MISSING_ID, "x"].map((id) =>
        send(mani, "DELETE", `/orgs/${orgId}/members/${id}`),
      ),
    )),
  ];
  expect(responses.map(({ status }) => status)).toEqual(Array(9).fill(403));
  const list = await send(boss, "GET", `/orgs/${orgId}/invites`);
  expect(((await list.json()) as { invites: unknown[] }).invites).toHaveLength(1);
});

test("เอาสมาชิกออกแล้วเข้าไม่ได้ทันที แต่ยังใช้องค์กรอื่นได้ (AC-8)", async () => {
  const token = await join();
  const otherOrg = await newOrgId(pool, maniUser, "ทีมของมานี");
  const path = `/orgs/${orgId}/members/${maniUser.id}`;
  expect((await send(boss, "DELETE", path)).status).toBe(204);
  expect((await send(mani, "GET", `/orgs/${orgId}`)).status).toBe(404);
  expect((await send(mani, "GET", `/orgs/${orgId}/members`)).status).toBe(404);
  expect((await send(mani, "GET", `/orgs/${otherOrg}`)).status).toBe(200);
  expect((await accept(mani, token)).status).toBe(404);
  expect((await send(boss, "DELETE", path)).status).toBe(404);
});

test("สมาชิกออกเองได้ เจ้าของออกไม่ได้ (AC-9, AC-10)", async () => {
  await join();
  const leave = (browser: Browser, id: string) =>
    send(browser, "DELETE", `/orgs/${orgId}/members/${id}`);
  expect((await leave(mani, maniUser.id.toUpperCase())).status).toBe(204);
  expect((await send(mani, "GET", `/orgs/${orgId}`)).status).toBe(404);
  const refused = await leave(boss, bossUser.id);
  expect(refused.status).toBe(409);
  expect((await errorOf(refused)).details).toEqual([{ reason: "is_owner" }]);
  expect((await send(boss, "GET", `/orgs/${orgId}`)).status).toBe(200);
});

test("เชิญสมาชิกอยู่แล้วหรือครบ 20 ได้ 409 พร้อมเหตุผล (AC-11, AC-12)", async () => {
  await join();
  const member = await createInvite("mani@example.com");
  expect(member.status).toBe(409);
  expect((await errorOf(member)).details).toEqual([{ reason: "already_member" }]);
  const responses = await Promise.all(
    Array.from({ length: 21 }, (_, index) => createInvite(`p${index}@example.com`)),
  );
  const refused = responses.filter(({ status }) => status === 409);
  expect(responses.filter(({ status }) => status === 201)).toHaveLength(20);
  expect(refused).toHaveLength(1);
  const [full] = refused;
  expect(full && (await errorOf(full)).details).toEqual([{ reason: "limit" }]);
});

test("เจ้าของใช้รหัสขององค์กรอื่น รหัสสุ่ม หรือผิดรูปแบบได้ 404 (AC-13)", async () => {
  const otherOrg = await newOrgId(pool, maniUser);
  const created = await send(mani, "POST", `/orgs/${otherOrg}/invites`, { email: "b@example.com" });
  const { invite: foreign } = (await created.json()) as { invite: { id: string } };
  const paths = [foreign.id, MISSING_ID, "x"].map((id) => `invites/${id}`);
  paths.push(...[maniUser.id, MISSING_ID, "x"].map((id) => `members/${id}`));
  for (const path of paths) {
    expect((await send(boss, "DELETE", `/orgs/${orgId}/${path}`)).status, path).toBe(404);
  }
  const list = await send(mani, "GET", `/orgs/${otherOrg}/invites`);
  expect(((await list.json()) as { invites: unknown[] }).invites).toHaveLength(1);
});

test("เว็บอื่นสั่งแทนไม่ได้ และต้องล็อกอินก่อน", async () => {
  const { token } = await invite("mani@example.com");
  const crossSite = await mani.request("/api/v1/invites/accept", {
    method: "POST",
    headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  expect(crossSite.status).toBe(403);
  expect((await read(new Browser(app, ORIGIN), token)).status).toBe(401);
  expect((await send(mani, "GET", `/orgs/${orgId}`)).status).toBe(404);
});

// แทรกก่อนคำสั่งที่มีคำนี้ ถ้าคืนค่า จะใช้แทนผลจากฐานข้อมูล
function interceptQuery(text: string, before: () => Promise<unknown>) {
  const query = pg.Client.prototype.query;
  return vi.spyOn(pg.Client.prototype, "query").mockImplementation(async function (
    this: pg.Client,
    ...args: unknown[]
  ) {
    const replaced = String(args[0]).includes(text) ? await before() : undefined;
    return replaced ?? Reflect.apply(query, this, args);
  } as never);
}

test("session จบระหว่างคำขอได้ 401 ไม่ใช่สำเร็จ", async () => {
  const spy = interceptQuery("list_members", async () => {
    await owner.query("DELETE FROM sessions WHERE user_id = $1", [bossUser.id]);
  });
  const response = await send(boss, "GET", `/orgs/${orgId}/members`);
  spy.mockRestore();
  expect(response.status).toBe(401);
});

test("ผลที่ไม่รู้จักจากฐานข้อมูลเป็นข้อผิดพลาด ไม่ใช่สำเร็จ", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const spy = interceptQuery("cancel_invite", async () => ({ rows: [{ result: "surprise" }] }));
  const response = await send(boss, "DELETE", `/orgs/${orgId}/invites/${MISSING_ID}`);
  spy.mockRestore();
  log.mockRestore();
  expect(response.status).toBe(500);
});
