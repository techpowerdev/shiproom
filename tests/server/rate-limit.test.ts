import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { afterAll, afterEach, beforeEach, expect, inject, test, vi } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { createTestApp } from "../support/app.ts";
import { Browser, TEST_IP_HEADER } from "../support/browser.ts";

const ORIGIN = "http://localhost:3000";
const SESSION = "__Host-session";
const pool = createPool(inject("database").appUrl);
let app: ReturnType<typeof createTestApp>;

beforeEach(() => {
  app = createTestApp({ pool });
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => pool.end());

async function statuses(count: number, send: (index: number) => Promise<Response>) {
  const result = [];
  for (let i = 0; i < count; i++) result.push((await send(i)).status);
  return result;
}

async function signedInBrowser() {
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token).digest();
  await pool.query("SELECT sign_in_with_google($1, 'a@example.com', 'ทดสอบ', $2, NULL)", [
    token,
    hash,
  ]);
  const browser = new Browser(app, ORIGIN);
  browser.cookies.set(SESSION, token);
  return browser;
}

test("เส้นทางล็อกอินได้ 20 ครั้งต่อนาทีต่อ IP แล้วกลับมาใช้ได้ (AC-16)", async () => {
  const browser = new Browser(app, ORIGIN);
  const callback = () => browser.request("/api/v1/auth/google/callback");
  expect(new Set(await statuses(20, callback))).toEqual(new Set([302]));

  const blocked = await callback();
  expect(blocked.status).toBe(429);
  expect(await blocked.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
  const retryAfter = Number(blocked.headers.get("Retry-After"));
  expect(retryAfter).toBeGreaterThan(0);
  expect(retryAfter).toBeLessThanOrEqual(60);

  expect((await new Browser(app, ORIGIN).request("/api/v1/auth/google/callback")).status).toBe(302);
  const later = Date.now() + 60_000;
  vi.spyOn(Date, "now").mockReturnValue(later);
  expect((await callback()).status).toBe(302);
});

test("ปลอม IP ใน header อื่นไม่ช่วยให้เลี่ยงได้ (AC-16)", async () => {
  const browser = new Browser(app, ORIGIN);
  const result = await statuses(21, (i) =>
    browser.request("/api/v1/auth/google/callback", {
      headers: { "X-Forwarded-For": `1.1.1.${i}`, "X-Real-IP": `1.1.1.${i}` },
    }),
  );
  expect(result.at(-1)).toBe(429);
});

test("เมื่อไม่ได้ตั้ง header ที่เชื่อได้ ใช้ที่อยู่ของการเชื่อมต่อจริง (AC-16)", async () => {
  const direct = createTestApp({ pool, env: { CLIENT_IP_HEADER: "" } });
  const server = serve({ fetch: direct.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    const result = await statuses(21, (i) =>
      fetch(`http://127.0.0.1:${port}/api/v1/auth/google/callback`, {
        redirect: "manual",
        headers: { "CF-Connecting-IP": `1.1.1.${i}`, "X-Forwarded-For": `1.1.1.${i}` },
      }),
    );
    expect(result.at(-1)).toBe(429);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("IPv6 ในช่วง /64 เดียวกันนับรวมกัน (AC-16)", async () => {
  const browser = new Browser(app, ORIGIN);
  const from = (ip: string) =>
    browser.request("/api/v1/auth/google/callback", { headers: { [TEST_IP_HEADER]: ip } });
  const result = await statuses(21, (i) => from(`2001:db8:0:1::${i.toString(16)}`));
  expect(result.at(-1)).toBe(429);
  expect((await from("2001:0db8:0000:0001:ffff:0:0:1")).status).toBe(429);
  expect((await from("2001:db8:0:2::1")).status).toBe(302);
});

test("ผู้ใช้หนึ่งคนเรียกได้ 300 ครั้งต่อนาที คนอื่นไม่กระทบ (AC-16)", async () => {
  const [browser, other] = [await signedInBrowser(), await signedInBrowser()];
  const result = await statuses(301, (i) =>
    browser.request("/api/v1/me", { headers: { [TEST_IP_HEADER]: `10.9.${i % 5}.1` } }),
  );
  expect(new Set(result.slice(0, 300))).toEqual(new Set([200]));
  expect(result[300]).toBe(429);
  expect((await other.request("/api/v1/me")).status).toBe(200);
});

test("คุกกี้มั่ว 60 ครั้งแล้วทั้ง IP ถูกหยุดก่อนถึงฐานข้อมูล (AC-16)", async () => {
  const signedIn = await signedInBrowser();
  const ip = { [TEST_IP_HEADER]: "10.8.0.1" };
  const guess = () => {
    const attacker = new Browser(app, ORIGIN);
    attacker.cookies.set(SESSION, randomBytes(32).toString("base64url"));
    return attacker.request("/api/v1/me", { headers: ip });
  };
  expect(new Set(await statuses(60, guess))).toEqual(new Set([401]));

  const connect = vi.spyOn(pool, "connect");
  expect((await guess()).status).toBe(429);
  expect((await signedIn.request("/api/v1/me", { headers: ip })).status).toBe(429);
  expect(connect).not.toHaveBeenCalled();
  expect((await signedIn.request("/api/v1/me")).status).toBe(200);
});

test("คุกกี้มั่วที่ส่งพร้อมกันก็ไม่ทะลุโควตา (AC-16)", async () => {
  const connect = vi.spyOn(pool, "connect");
  const attacker = new Browser(app, ORIGIN);
  attacker.cookies.set(SESSION, randomBytes(32).toString("base64url"));
  const responses = await Promise.all(
    Array.from({ length: 200 }, () => attacker.request("/api/v1/me")),
  );
  expect(responses.filter(({ status }) => status === 401)).toHaveLength(60);
  expect(responses.filter(({ status }) => status === 429)).toHaveLength(140);
  expect(connect).toHaveBeenCalledTimes(60);
});

test("session ที่ใช้เกินโควตาแล้วไม่ถึงฐานข้อมูล (AC-16)", async () => {
  const browser = await signedInBrowser();
  await statuses(300, () => browser.request("/api/v1/me"));
  const connect = vi.spyOn(pool, "connect");
  expect((await browser.request("/api/v1/me")).status).toBe(429);
  expect(connect).not.toHaveBeenCalled();
});

test("ฐานข้อมูลล้มไม่ถูกนับเป็นคุกกี้มั่ว", async () => {
  const browser = await signedInBrowser();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const connect = vi.spyOn(pool, "connect").mockImplementation(() => {
    throw new Error("ต่อไม่ได้");
  });
  expect(new Set(await statuses(61, () => browser.request("/api/v1/me")))).toEqual(new Set([500]));
  connect.mockRestore();
  expect((await browser.request("/api/v1/me")).status).toBe(200);
});

test("เว็บอื่นใช้โควตาล็อกอินของผู้ใช้ผ่านรูปไม่ได้ และออกจากระบบได้เสมอ", async () => {
  const browser = await signedInBrowser();
  const image = { headers: { "Sec-Fetch-Dest": "image" } };
  const start = "/api/v1/auth/google/callback";
  expect(new Set(await statuses(30, () => browser.request(start, image)))).toEqual(new Set([403]));
  expect((await browser.request(start)).status).toBe(302);
  await statuses(20, () => browser.request(start));
  expect((await browser.request(start)).status).toBe(429);
  expect((await browser.post("/api/v1/auth/sign-out")).status).toBe(204);
});

test("คำขอที่ไม่มีคุกกี้ไม่ถึงฐานข้อมูลและไม่ถูกนับ (AC-16)", async () => {
  const browser = new Browser(app, ORIGIN);
  const connect = vi.spyOn(pool, "connect");
  const result = await statuses(70, () => browser.request("/api/v1/me"));
  expect(new Set(result)).toEqual(new Set([401]));
  expect(connect).not.toHaveBeenCalled();
});
