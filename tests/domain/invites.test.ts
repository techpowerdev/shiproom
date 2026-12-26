import { expect, test } from "vitest";
import { inviteUrl, parseInviteEmail, pathWithoutOrg } from "../../src/domain/invites.ts";

const LONGEST = `${"a".repeat(249)}@b.co`;

test.each([
  ["mani@example.com", "mani@example.com"],
  ["  Mani@Example.com\n", "Mani@Example.com"],
  [LONGEST, LONGEST],
])("อีเมล %j ใช้ได้", (raw, expected) => {
  expect(parseInviteEmail(raw)).toBe(expected);
});

test.each([
  undefined,
  null,
  5,
  "",
  "mani",
  "@example.com",
  "mani@",
  "a@b@c",
  "a b@example.com",
  "a\u0000@example.com",
  "a\u200b@example.com",
  "\ud800@example.com",
  `a${LONGEST}`,
])("อีเมล %j ใช้ไม่ได้", (raw) => {
  expect(parseInviteEmail(raw)).toBeNull();
});

test("token อยู่หลัง # เท่านั้น (AC-1)", () => {
  const url = new URL(inviteUrl(new URL("https://shiproom.example"), "secret"));
  expect(url.origin + url.pathname).toBe("https://shiproom.example/invite");
  expect(url.search).toBe("?openExternalBrowser=1");
  expect(url.hash).toBe("#secret");
});

test.each([
  ["/invite", "/invite"],
  ["/invite/x", "/welcome"],
  ["/invitex", "/welcome"],
  ["/o/abc", "/welcome"],
  ["/", "/welcome"],
])("คนไม่มีองค์กรที่เปิด %s ไป %s (AC-3)", (path, expected) => {
  expect(pathWithoutOrg(path)).toBe(expected);
});
