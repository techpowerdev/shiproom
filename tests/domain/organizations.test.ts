import { expect, test } from "vitest";
import { createOrgBlock } from "../../src/domain/organizations.ts";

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
