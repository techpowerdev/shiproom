import { expect, test } from "vitest";
import {
  actorNameInHistory,
  parseCardTitle,
  parseCreatableCardType,
} from "../../src/domain/cards.ts";
import { parseProjectKey, parseProjectName } from "../../src/domain/projects.ts";

test.each([
  ["CAFE", "CAFE"],
  [" cafe ", "CAFE"],
  ["CA\u200bFE\u200b", "CAFE"],
  ["A1", "A1"],
  ["ABCDEFG8", "ABCDEFG8"],
])("รหัส %j เก็บเป็น %j (AC-1, AC-3)", (raw, expected) => {
  expect(parseProjectKey(raw)).toBe(expected);
});

test.each([
  undefined,
  null,
  5,
  ["CAFE"],
  "",
  "A",
  "ABCDEFGH9",
  "1AB",
  "กาแฟ",
  "A-B",
  "A B",
  "ſab",
  "ıab",
])("รหัส %j ใช้ไม่ได้ (AC-3)", (raw) => {
  expect(parseProjectKey(raw)).toBeNull();
});

test("ชื่อโปรเจกต์ยาวได้ 80 ชื่อการ์ดยาวได้ 200 ตัวอักษร (AC-3, AC-9)", () => {
  expect(parseProjectName("ก".repeat(80))).toBe("ก".repeat(80));
  expect(parseProjectName("ก".repeat(81))).toBeNull();
  expect(parseCardTitle("🚀".repeat(200))).toBe("🚀".repeat(200));
  expect(parseCardTitle("ก".repeat(201))).toBeNull();
});

test.each([parseProjectName, parseCardTitle])(
  "อักขระที่มองไม่เห็นถูกตัดก่อนตรวจความยาวและก่อนเก็บ (AC-3, AC-9)",
  (parse) => {
    expect(parse(` ร้าน\u200bกาแฟ${"\u2060".repeat(300)} `)).toBe("ร้านกาแฟ");
    expect(parse("เสร็จ 🏴\u{e0067}\u{e0062}\u{e007f}")).toBe("เสร็จ 🏴");
    for (const raw of [
      "",
      "  ",
      "\u200b",
      "\ufe0f \u200d",
      "a\nb",
      "\u202eabc",
      "\ud800",
      null,
      5,
    ]) {
      expect(parse(raw), JSON.stringify(raw)).toBeNull();
    }
  },
);

test("สร้างได้เฉพาะงานสร้างและทั่วไป (AC-9)", () => {
  expect(
    ["build", "general", "qa", "BUILD", "", null, ["build"]].map(parseCreatableCardType),
  ).toEqual(["build", "general", null, null, null, null, null]);
});

test("BR-08 ชื่อที่เป็นอีเมลไม่ถูกเก็บในประวัติ (AC-10)", () => {
  expect(actorNameInHistory("สมชาย")).toBe("สมชาย");
  expect(actorNameInHistory("som@example.com")).toBe("สมาชิก");
  expect(actorNameInHistory("som\u200b@example.com")).toBe("สมาชิก");
  expect(actorNameInHistory("\u200b\u202e")).toBe("สมาชิก");
  expect(actorNameInHistory(" สม\u202e\nชาย\u{e0041}\ud800 ")).toBe("สมชาย");
  expect(actorNameInHistory("ก".repeat(300))).toBe("ก".repeat(200));
});
