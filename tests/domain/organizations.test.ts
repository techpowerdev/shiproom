import { expect, test } from "vitest";
import { createOrgBlock, parseOrgName } from "../../src/domain/organizations.ts";

const allowed = new Set(["owner@example.com"]);

test.each([
  ["Owner@example.com ", 0, null],
  ["owner@example.com", 4, null],
  ["owner@example.com", 5, "limit"],
  ["other@example.com", 0, "not_allowed"],
  ["other@example.com", 5, "not_allowed"],
])("%j ที่สร้างแล้ว %i องค์กร ได้ผล %j (AC-3)", (email, createdOrgCount, expected) => {
  expect(createOrgBlock({ email, createdOrgCount }, allowed)).toBe(expected);
});

test.each([
  ["  ทีม  แมว ", "ทีม  แมว"],
  ["AC\u200bME\u200d", "ACME"],
  ["ทีม\u200bแมว\ufe0f", "ทีมแมว"],
  ["ACME 1\ufe0f", "ACME 1"],
  ["อังกฤษ 🏴󠁧󠁢󠁥󠁮󠁧󠁿", "อังกฤษ 🏴󠁧󠁢󠁥󠁮󠁧󠁿"],
  ["e\u0301", "\u00e9"],
  ["👩‍💻❤️👍🏽", "👩‍💻❤️👍🏽"],
])("ชื่อ %j เก็บเป็น %j", (raw, expected) => {
  expect(parseOrgName(raw)).toBe(expected);
});

test.each(["\u200b", "\u2060", "\u00ad", "\u2800", "\u3164", "\u200d", "\ufe0f", " \u200b "])(
  "ชื่อที่มองไม่เห็น %j ใช้ไม่ได้",
  (raw) => {
    expect(parseOrgName(raw)).toBeNull();
  },
);
