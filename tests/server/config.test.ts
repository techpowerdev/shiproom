import { expect, test } from "vitest";
import { readConfig } from "../../src/server/config.ts";

const valid = {
  APP_ENV: "staging",
  APP_URL: "https://staging.example.com",
  DATABASE_URL: "postgres://localhost/test",
  PORT: "8080",
  GOOGLE_CLIENT_ID: "id",
  GOOGLE_CLIENT_SECRET: "secret",
  ALLOWED_OWNER_EMAILS: " Owner@Example.com, ,b@example.com",
  CLIENT_IP_HEADER: "cf-connecting-ip",
};

test("อ่านค่าที่ถูกต้อง", () => {
  expect(readConfig(valid)).toEqual({
    appEnv: "staging",
    appUrl: new URL("https://staging.example.com"),
    databaseUrl: "postgres://localhost/test",
    port: 8080,
    google: {
      issuer: new URL("https://accounts.google.com"),
      clientId: "id",
      clientSecret: "secret",
    },
    allowedOwnerEmails: new Set(["owner@example.com", "b@example.com"]),
    clientIpHeader: "cf-connecting-ip",
  });
});

test.each([
  ["APP_ENV ว่าง", { APP_ENV: "" }],
  ["APP_ENV ไม่รู้จัก", { APP_ENV: "prod" }],
  ["APP_URL ว่าง", { APP_URL: undefined }],
  ["APP_URL ไม่ใช่ URL", { APP_URL: "staging.example.com" }],
  ["APP_URL ไม่ใช่ https บนระบบจริง", { APP_URL: "http://staging.example.com" }],
  ["DATABASE_URL ว่าง", { DATABASE_URL: "" }],
  ["CLIENT_IP_HEADER ว่างบนระบบจริง", { CLIENT_IP_HEADER: "" }],
  ["GOOGLE_CLIENT_ID ว่าง", { GOOGLE_CLIENT_ID: "" }],
  ["GOOGLE_CLIENT_SECRET ว่าง", { GOOGLE_CLIENT_SECRET: " " }],
  ["PORT ไม่ใช่ตัวเลข", { PORT: "abc" }],
  ["PORT เกินช่วง", { PORT: "70000" }],
])("ไม่ยอมเริ่มเมื่อ %s", (_name, change) => {
  expect(() => readConfig({ ...valid, ...change })).toThrow();
});

test("รายการอีเมลว่างแปลว่าไม่มีใครสร้างองค์กรได้", () => {
  const { allowedOwnerEmails } = readConfig({ ...valid, ALLOWED_OWNER_EMAILS: undefined });
  expect(allowedOwnerEmails.size).toBe(0);
});

test.each([
  ["staging", "https://localhost"],
  ["production", "https://localhost"],
  ["development", "http://localhost:3000"],
  ["test", "https://staging.example.com"],
  ["test", "http://localhost.evil.example"],
])("ไม่ยอมเปิดตัวแทนของ Google เมื่อ APP_ENV=%s ที่ %s (AC-17)", (APP_ENV, APP_URL) => {
  const env = { ...valid, APP_ENV, APP_URL };
  expect(readConfig(env).google.issuer.href).toBe("https://accounts.google.com/");
  const TEST_GOOGLE_ISSUER_URL = "http://127.0.0.1:9";
  expect(() => readConfig({ ...env, TEST_GOOGLE_ISSUER_URL })).toThrow("TEST_GOOGLE_ISSUER_URL");
});
