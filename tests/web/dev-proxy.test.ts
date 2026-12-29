import { globSync } from "node:fs";
import { expect, test } from "vitest";
import config from "../../vite.config.ts";

// กติกาเดียวกับ Vite: ขึ้นต้นด้วย ^ คือ regex นอกนั้นเทียบคำขึ้นต้น
const isProxied = (path: string) =>
  Object.keys(config.server?.proxy ?? {}).some((rule) =>
    rule.startsWith("^") ? new RegExp(rule).test(path) : path.startsWith(rule),
  );

test("โหมด dev ไม่ส่งไฟล์ของหน้าเว็บไปหา API", () => {
  const files = globSync("**/*.{ts,tsx,css}", { cwd: "src/web" }).map((file) => `/${file}`);
  expect(files).toContain("/api.ts");
  expect(files.filter(isProxied)).toEqual([]);
});

test("โหมด dev ส่งคำขอของ API ไปหาเซิร์ฟเวอร์", () => {
  for (const path of [
    "/api/v1/me",
    "/api/v1/auth/google/callback",
    "/healthz",
    "/mcp",
    "/.well-known/x",
  ]) {
    expect(isProxied(path), path).toBe(true);
  }
});
