import { expect, test } from "vitest";
import { readConfig } from "../../src/server/config.ts";

const valid = {
  APP_ENV: "staging",
  APP_URL: "https://staging.example.com",
  DATABASE_URL: "postgres://localhost/test",
  PORT: "8080",
};

test("อ่านค่าที่ถูกต้อง", () => {
  expect(readConfig(valid)).toEqual({
    appEnv: "staging",
    appUrl: new URL("https://staging.example.com"),
    databaseUrl: "postgres://localhost/test",
    port: 8080,
  });
});

test.each([
  ["APP_ENV ว่าง", { APP_ENV: "" }],
  ["APP_ENV ไม่รู้จัก", { APP_ENV: "prod" }],
  ["APP_URL ว่าง", { APP_URL: undefined }],
  ["APP_URL ไม่ใช่ URL", { APP_URL: "staging.example.com" }],
  ["APP_URL ไม่ใช่ https บนระบบจริง", { APP_URL: "http://staging.example.com" }],
  ["DATABASE_URL ว่าง", { DATABASE_URL: "" }],
  ["PORT ไม่ใช่ตัวเลข", { PORT: "abc" }],
  ["PORT เกินช่วง", { PORT: "70000" }],
])("ไม่ยอมเริ่มเมื่อ %s", (_name, change) => {
  expect(() => readConfig({ ...valid, ...change })).toThrow();
});
