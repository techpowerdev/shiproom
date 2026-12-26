import { expect, test } from "vitest";
import { parseAgentName } from "../../src/domain/agents.ts";

test.each([
  [" Claude เครื่องบ้าน ", "Claude เครื่องบ้าน"],
  ["ก".repeat(40), "ก".repeat(40)],
  ["ก".repeat(41), null],
  ["", null],
  ["   ", null],
  ["สอง\nบรรทัด", null],
  ["กลับทิศ\u202e", null],
  // ลบทิ้งแบบเดียวกับชื่อการ์ด ชื่อที่ดูเหมือนกันจึงซ้ำกัน
  ["ซ่อน\u{E0041}", "ซ่อน"],
  [undefined, null],
  [5, null],
])("ชื่อ agent %j ได้ %j (AC-2)", (raw, expected) => {
  expect(parseAgentName(raw)).toBe(expected);
});
