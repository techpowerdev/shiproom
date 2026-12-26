import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createApp } from "../../src/server/app.ts";

let webRoot: string;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  webRoot = await mkdtemp(join(tmpdir(), "shiproom-web-"));
  await mkdir(join(webRoot, "assets"));
  await writeFile(join(webRoot, "index.html"), "<h1>หน้าเว็บ</h1>");
  await writeFile(join(webRoot, "assets/main-abc.js"), "console.log(1)");
  app = createApp(webRoot);
});
afterAll(() => rm(webRoot, { recursive: true }));

test("/healthz ตอบได้โดยไม่ต้องมีฐานข้อมูล", async () => {
  const response = await app.request("/healthz");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
});

test.each(["GET", "POST"])("%s API ที่ไม่มีตอบ 404 เป็น JSON ไม่ใช่หน้าเว็บ", async (method) => {
  const response = await app.request("/api/v1/nothing", { method });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({
    error: { code: "NOT_FOUND", message: expect.any(String), request_id: expect.any(String) },
  });
});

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
  const broken = createApp("/missing-web-root");
  const response = await broken.request("/");
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain("missing-web-root");
});
