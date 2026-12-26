import { expect, test } from "vitest";
import { safeNextPath } from "../../src/domain/next-path.ts";

const appUrl = new URL("https://shiproom.example");

test.each([
  ["/o/abc?tab=1#card", "/o/abc?tab=1#card"],
  ["/o/../x", "/x"],
  ["/apiary", "/apiary"],
  ["/%2F%2Fevil.example", "/%2F%2Fevil.example"],
  ["/%5Cevil.example", "/%5Cevil.example"],
  ["/?q=\\", "/?q=%5C"],
  ["/invite?openExternalBrowser=1#secret", "/invite"],
  ["/x/../invite#secret", "/invite"],
  ["/invite/#secret", "/invite/"],
  ["/%69nvite?a#secret", "/%69nvite"],
  ["/invitex?a#b", "/invitex?a#b"],
  ["/งาน", "/%E0%B8%87%E0%B8%B2%E0%B8%99"],
])("%j ไปที่ %j", (raw, expected) => {
  expect(safeNextPath(raw, appUrl)).toBe(expected);
  expect(safeNextPath(expected, appUrl)).toBe(expected);
});

test.each([
  undefined,
  "",
  "o/abc",
  "https://evil.example",
  "https://shiproom.example/o",
  "javascript:alert(1)",
  "//evil.example",
  "/\\evil.example",
  "/\t/evil.example",
  "/a\r\nSet-Cookie: x=1",
  "/.//evil.example",
  "/a/..//evil.example",
  "/api/v1/auth/google",
  "/API/v1/me",
  "/x/../api/v1/me",
  "/%61pi/v1/me",
  "/%",
  `/${"a".repeat(2000)}`,
  `/${"ก".repeat(300)}`,
  `/?${"\\".repeat(1990)}`,
])("%j กลายเป็นหน้าแรก", (raw) => {
  expect(safeNextPath(raw, appUrl)).toBe("/");
});
