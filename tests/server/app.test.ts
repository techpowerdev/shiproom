import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { createTestApp } from "../support/app.ts";

let webRoot: string;
let app: ReturnType<typeof createTestApp>;
// ชี้ไปที่ที่ไม่มีฐานข้อมูล ทุกเทสต์ในไฟล์นี้จึงพิสูจน์ด้วยว่าไม่ต้องใช้
const pool = createPool("postgres://127.0.0.1:1/none");

beforeAll(async () => {
  webRoot = await mkdtemp(join(tmpdir(), "shiproom-web-"));
  await mkdir(join(webRoot, "assets"));
  await writeFile(join(webRoot, "index.html"), "<h1>หน้าเว็บ</h1>");
  await writeFile(join(webRoot, "assets/main-abc.js"), "console.log(1)");
  app = createTestApp({ pool, webRoot });
});
afterAll(() => rm(webRoot, { recursive: true }));

test("/healthz ตอบได้โดยไม่ต้องมีฐานข้อมูล", async () => {
  const response = await app.request("/healthz");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
});

test.each(["GET", "POST"])("%s API ที่ไม่มีตอบ 404 เป็น JSON ไม่ใช่หน้าเว็บ", async (method) => {
  const headers = { Origin: "http://localhost:3000" };
  const response = await app.request("/api/nothing", { method, headers });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({
    error: { code: "NOT_FOUND", message: expect.any(String), request_id: expect.any(String) },
  });
});

test("API ที่ไม่ได้เปิดไว้ให้คนนอกต้องล็อกอินก่อน แม้ path นั้นไม่มีอยู่", async () => {
  expect((await app.request("/api/v1/nothing")).status).toBe(401);
});

test.each(["/", "/healthz", "/api/v1/me", "/assets/main-abc.js"])(
  "%s มี header ความปลอดภัย",
  async (path) => {
    const { headers } = await app.request(path);
    expect(headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(headers.get("Referrer-Policy")).toBe("same-origin");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
  },
);

test("path ของหน้าเว็บได้ index.html ที่ไม่ถูกเก็บไว้", async () => {
  const response = await app.request("/o/abc/p/CAFE");
  expect(await response.text()).toContain("หน้าเว็บ");
  expect(response.headers.get("cache-control")).toBe("no-cache");
});

test("ไฟล์ใน assets เก็บได้ตลอด ส่วนไฟล์ที่ไม่มีตอบ 404", async () => {
  const found = await app.request("/assets/main-abc.js");
  expect(found.status).toBe(200);
  expect(found.headers.get("cache-control")).toContain("immutable");
  expect((await app.request("/assets/old.js")).status).toBe(404);
});

test("อ่านไฟล์นอกโฟลเดอร์หน้าเว็บไม่ได้", async () => {
  const response = await app.request("/assets/..%2f..%2f..%2fetc%2fpasswd");
  expect(await response.text()).not.toContain("root:");
});

test("ข้อผิดพลาดที่ไม่คาดคิดไม่เปิดเผยรายละเอียด", async () => {
  const broken = createTestApp({ pool, webRoot: "/missing-web-root" });
  const response = await broken.request("/");
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain("missing-web-root");
});
