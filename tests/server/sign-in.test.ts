import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, inject, test, vi } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { createOrg } from "../support/accounts.ts";
import { createTestApp } from "../support/app.ts";
import { Browser, location } from "../support/browser.ts";
import { type FakeGoogle, startFakeGoogle } from "../support/fake-google.ts";

const ORIGIN = "http://localhost:3000";
const PENDING = "__Host-sign-in";
const SESSION = "__Host-session";
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const owner = new pg.Pool({ connectionString: migrateUrl });

let google: FakeGoogle;
let app: ReturnType<typeof createTestApp>;
let log: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  google = await startFakeGoogle();
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
beforeEach(() => {
  google.reset();
  log.mockClear();
  app = newApp();
});
afterAll(() => Promise.all([pool.end(), owner.end(), google.close()]));

const newApp = () => createTestApp({ pool, env: { TEST_GOOGLE_ISSUER_URL: google.issuer } });
const newBrowser = () => new Browser(app, ORIGIN);
const accountRows = async (sub: string) =>
  (
    await owner.query(
      `SELECT u.id, u.email, (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id) AS sessions
       FROM users u WHERE google_sub = $1`,
      [sub],
    )
  ).rows;

async function signInWithOrg(browser: Browser) {
  await browser.signIn();
  const hash = createHash("sha256")
    .update(browser.cookies.get(SESSION) ?? "")
    .digest();
  await createOrg(pool, { hash });
}

test("คนใหม่ล็อกอินแล้วไปหน้าสร้างองค์กร และได้ session ที่ใช้ได้", async () => {
  const browser = newBrowser();
  const response = await browser.signIn("/o/abc");

  expect(response.status).toBe(302);
  expect(location(response)).toBe(`${ORIGIN}/welcome`);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const me = await browser.request("/api/v1/me");
  expect(await me.json()).toEqual({
    user: { id: expect.any(String), name: "คนทดสอบ", email: "person@example.com" },
    orgs: [],
    create_org_blocked_by: "not_allowed",
  });
  expect(me.headers.get("Cache-Control")).toBe("no-store");
});

test("คนไม่มีองค์กรกลับมาที่คำเชิญ โดย token ไม่อยู่ใน URL ใด (accounts/002 AC-3)", async () => {
  const browser = newBrowser();
  const response = await browser.signIn("/invite?openExternalBrowser=1#secret");
  expect(location(response)).toBe(`${ORIGIN}/invite`);

  const other = newBrowser();
  const state = new URL(await other.startSignIn("/invite#secret")).searchParams.get("state");
  const cancelled = await other.request(
    `/api/v1/auth/google/callback?error=access_denied&state=${state}`,
  );
  expect(location(cancelled)).toBe(`${ORIGIN}/sign-in?error=cancelled&next=%2Finvite`);
});

test.each(["/invite/x", "/invitex", "/o/abc"])(
  "คนไม่มีองค์กรที่เปิด %s ยังไป /welcome (accounts/002 AC-3)",
  async (next) => {
    expect(location(await newBrowser().signIn(next))).toBe(`${ORIGIN}/welcome`);
  },
);

test("คุกกี้อ่านจาก JavaScript ไม่ได้และผูกกับโดเมนนี้เท่านั้น", async () => {
  const browser = newBrowser();
  const start = await browser.request("/api/v1/auth/google");
  const [pending] = start.headers.getSetCookie();
  const [, session] = (await browser.signIn()).headers.getSetCookie();
  for (const [cookie, name, age] of [
    [pending, PENDING, 600],
    [session, SESSION, 7_776_000],
  ]) {
    expect(cookie).toContain(`${name}=`);
    expect(cookie).toContain(`Max-Age=${age};`);
    expect(cookie).toMatch(/Path=\/;.*HttpOnly; Secure; SameSite=Lax/);
    expect(cookie).not.toContain("Domain");
  }
});

test("คำขอไป Google มี PKCE, state และ nonce ที่ไม่ซ้ำกัน", async () => {
  const urls = [];
  for (let i = 0; i < 2; i++) {
    urls.push(new URL(location(await newBrowser().request("/api/v1/auth/google"))).searchParams);
  }
  const [first, second] = urls;
  expect(first?.get("code_challenge_method")).toBe("S256");
  expect(first?.get("redirect_uri")).toBe(`${ORIGIN}/api/v1/auth/google/callback`);
  for (const name of ["state", "nonce", "code_challenge"]) {
    expect(first?.get(name)).toMatch(/^[\w-]{43}$/);
    expect(first?.get(name)).not.toBe(second?.get(name));
  }
});

test("คนที่มีองค์กรแล้วกลับไปหน้าที่เปิดไว้ (AC-1)", async () => {
  const browser = newBrowser();
  await signInWithOrg(browser);
  expect(location(await browser.signIn("/o/abc/p/CAFE?tab=งาน#การ์ด"))).toBe(
    new URL("/o/abc/p/CAFE?tab=งาน#การ์ด", ORIGIN).href,
  );
  expect(location(await browser.signIn())).toBe(`${ORIGIN}/`);
});

test.each(["https://evil.example/", "//evil.example", "/\\evil.example", "/.//evil.example"])(
  "ลิงก์ที่ถูกแก้เป็น %s ไม่พาไปเว็บอื่น (AC-1)",
  async (next) => {
    const browser = newBrowser();
    await signInWithOrg(browser);
    expect(location(await browser.signIn(next))).toBe(`${ORIGIN}/`);
  },
);

test("ค่า next ที่ถูกแก้ในคุกกี้ก็ไม่พาไปเว็บอื่น (AC-1)", async () => {
  const browser = newBrowser();
  await signInWithOrg(browser);
  const callback = await browser.startSignIn();
  const pending = JSON.parse(
    Buffer.from(browser.cookies.get(PENDING) ?? "", "base64url").toString(),
  );
  const forged = JSON.stringify({ ...pending, next: "//evil.example" });
  browser.cookies.set(PENDING, Buffer.from(forged).toString("base64url"));
  expect(location(await browser.request(callback))).toBe(`${ORIGIN}/`);
});

test("callback ที่ไม่มีคุกกี้ชั่วคราวไม่ล็อกอินให้ (AC-7)", async () => {
  const callback = await newBrowser().startSignIn("/o/abc");
  const other = newBrowser();
  const response = await other.request(callback);
  expect(location(response)).toBe(`${ORIGIN}/sign-in?error=expired`);
  expect(other.cookies.size).toBe(0);
  expect(await accountRows(google.account.sub)).toEqual([]);
});

test("state ที่ไม่ตรงถูกปฏิเสธโดยไม่ล้มการล็อกอินที่ค้างอยู่ (AC-7)", async () => {
  const browser = newBrowser();
  const oldTab = await browser.startSignIn("/o/old");
  const newTab = await browser.startSignIn("/o/new");
  expect(location(await browser.request(oldTab))).toBe(`${ORIGIN}/sign-in?error=expired`);
  expect(location(await browser.request(newTab))).toBe(`${ORIGIN}/welcome`);
});

test("คุกกี้ชั่วคราวใช้ได้ 10 นาที แม้เบราว์เซอร์ไม่ลบ (AC-7)", async () => {
  const browser = newBrowser();
  const callback = await browser.startSignIn();
  const later = Date.now() + 10 * 60 * 1000;
  const now = vi.spyOn(Date, "now").mockReturnValue(later);
  const response = await browser.request(callback).finally(() => now.mockRestore());
  expect(location(response)).toBe(`${ORIGIN}/sign-in?error=expired`);
});

test("code ที่ใช้แล้วใช้ซ้ำไม่ได้ แม้มีคุกกี้เดิม (AC-7)", async () => {
  const browser = newBrowser();
  const callback = await browser.startSignIn("/o/abc");
  const pending = browser.cookies.get(PENDING) ?? "";
  await browser.request(callback);
  expect(browser.cookies.has(PENDING)).toBe(false);

  const replay = newBrowser();
  replay.cookies.set(PENDING, pending);
  expect(location(await replay.request(callback))).toBe(
    `${ORIGIN}/sign-in?error=expired&next=%2Fo%2Fabc`,
  );
  expect(replay.cookies.size).toBe(0);
});

test.each([
  ["ลายเซ็นจากกุญแจอื่น", { signature: "wrong_key" }, "failed"],
  ["ไม่มีลายเซ็น", { signature: "none" }, "failed"],
  ["iss ผิด", { claims: { iss: "https://evil.example" } }, "failed"],
  ["aud เป็นแอปอื่น", { claims: { aud: "other-client" } }, "failed"],
  ["หมดอายุ", { claims: { exp: 1_700_000_000 } }, "failed"],
  ["nonce ผิด", { claims: { nonce: "wrong" } }, "failed"],
  ["ไม่มีอีเมล", { claims: { email: undefined } }, "failed"],
  ["อีเมลยังไม่ยืนยัน", { claims: { email_verified: false } }, "email_unverified"],
  ["ไม่บอกว่ายืนยันอีเมลแล้ว", { claims: { email_verified: undefined } }, "email_unverified"],
  ["email_verified เป็นข้อความ", { claims: { email_verified: "true" } }, "email_unverified"],
])("ตัวตนที่%s ไม่สร้างบัญชีและ session (AC-9)", async (_name, change, error) => {
  Object.assign(google, change);
  const browser = newBrowser();
  expect(location(await browser.signIn())).toBe(`${ORIGIN}/sign-in?error=${error}&next=%2F`);
  expect(browser.cookies.size).toBe(0);
  expect(await accountRows(google.account.sub)).toEqual([]);
});

test("บัญชี Google เดิมที่เปลี่ยนอีเมลได้บัญชีเดิม (AC-10)", async () => {
  const browser = newBrowser();
  await signInWithOrg(browser);
  const [before] = await accountRows(google.account.sub);
  google.account.email = "new@example.com";
  await browser.signIn();

  expect(await accountRows(google.account.sub)).toEqual([{ ...before, email: "new@example.com" }]);
  const me = await (await browser.request("/api/v1/me")).json();
  expect(me).toMatchObject({ user: { email: "new@example.com" }, orgs: [{ role: "owner" }] });
});

test("ล็อกอินใหม่ได้ session ใหม่ และ session เดิมของเบราว์เซอร์นั้นใช้ไม่ได้", async () => {
  const browser = newBrowser();
  await browser.signIn();
  const old = newBrowser();
  old.cookies.set(SESSION, browser.cookies.get(SESSION) ?? "");
  await browser.signIn();
  expect((await old.request("/api/v1/me")).status).toBe(401);
  expect((await browser.request("/api/v1/me")).status).toBe(200);
});

test("ยกเลิกที่ Google แล้วลองใหม่กลับหน้าเดิมได้ คนที่ล็อกอินอยู่ไม่หลุด (AC-14)", async () => {
  const browser = newBrowser();
  await browser.signIn();
  const state = new URL(await browser.startSignIn("/o/abc")).searchParams.get("state");
  const response = await browser.request(
    `/api/v1/auth/google/callback?error=access_denied&state=${state}`,
  );
  expect(location(response)).toBe(`${ORIGIN}/sign-in?error=cancelled&next=%2Fo%2Fabc`);
  expect(browser.cookies.has(PENDING)).toBe(false);
  expect((await browser.request("/api/v1/me")).status).toBe(200);
});

test("Google ใช้งานไม่ได้ตอนเริ่ม แล้วกลับมาใช้ได้โดยไม่ต้องเริ่มเซิร์ฟเวอร์ใหม่ (AC-14)", async () => {
  google.discoveryStatus = 503;
  const browser = newBrowser();
  const response = await browser.request("/api/v1/auth/google?next=/o/abc");
  expect(location(response)).toBe(`${ORIGIN}/sign-in?error=google_unavailable&next=%2Fo%2Fabc`);

  google.discoveryStatus = 200;
  expect(location(await browser.signIn())).toBe(`${ORIGIN}/welcome`);
});

test("Google ใช้งานไม่ได้ตอนแลก code คนที่ล็อกอินอยู่ไม่หลุด (AC-14)", async () => {
  const browser = newBrowser();
  await browser.signIn();
  google.tokenStatus = 503;
  expect(location(await browser.signIn("/o/abc"))).toBe(
    `${ORIGIN}/sign-in?error=google_unavailable&next=%2Fo%2Fabc`,
  );
  expect((await browser.request("/api/v1/me")).status).toBe(200);
});

test("ต่อ Google ไม่ติดเลย (AC-14)", async () => {
  const closed = createTestApp({ pool, env: { TEST_GOOGLE_ISSUER_URL: "http://127.0.0.1:1" } });
  const response = await new Browser(closed, ORIGIN).request("/api/v1/auth/google");
  expect(location(response)).toBe(`${ORIGIN}/sign-in?error=google_unavailable&next=%2F`);
});

test("Google รับการเชื่อมต่อแล้วเงียบ ไม่ทำให้หน้าล็อกอินค้าง (AC-14)", async () => {
  const silent = createServer(() => {}).listen(0, "127.0.0.1");
  await once(silent, "listening");
  const issuer = `http://127.0.0.1:${(silent.address() as AddressInfo).port}`;
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(50));
  try {
    const waiting = createTestApp({ pool, env: { TEST_GOOGLE_ISSUER_URL: issuer } });
    const response = await new Browser(waiting, ORIGIN).request("/api/v1/auth/google");
    expect(location(response)).toBe(`${ORIGIN}/sign-in?error=google_unavailable&next=%2F`);
    expect(spy).toHaveBeenCalledWith(10_000);
  } finally {
    spy.mockRestore();
    silent.closeAllConnections();
    silent.close();
  }
});

test("ล็อกอินสำเร็จแล้วแต่อ่านองค์กรไม่ได้ ไม่บอกว่าล็อกอินล้มเหลว", async () => {
  const browser = newBrowser();
  const callback = await browser.startSignIn("/o/abc");
  const connect = pool.connect.bind(pool);
  let calls = 0;
  const spy = vi.spyOn(pool, "connect").mockImplementation(() => {
    // ครั้งแรกคือการสร้าง session
    if (++calls > 1) throw new Error("ต่อไม่ได้");
    return connect();
  });
  const response = await browser.request(callback).finally(() => spy.mockRestore());
  expect(location(response)).toBe(`${ORIGIN}/o/abc`);
  expect((await browser.request("/api/v1/me")).status).toBe(200);
});

test("log ของการล็อกอินที่ไม่สำเร็จไม่มีข้อมูลลับหรือข้อมูลส่วนตัว", async () => {
  google.claims = { nonce: "wrong" };
  const browser = newBrowser();
  const callback = await browser.startSignIn("/o/private-page");
  const pending = JSON.parse(
    Buffer.from(browser.cookies.get(PENDING) ?? "", "base64url").toString(),
  );
  await browser.request(callback);

  const lines = log.mock.calls.flat().join("\n");
  expect(lines).toContain("sign_in_failed");
  const secrets = [
    pending.state,
    pending.nonce,
    pending.verifier,
    pending.next,
    new URL(callback).searchParams.get("code"),
    google.account.sub,
    google.account.email,
  ];
  for (const secret of secrets) expect(lines).not.toContain(secret);
});
