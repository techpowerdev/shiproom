import { expect, test } from "vitest";
import { splitLinks } from "../../src/web/features/board/links.ts";

const linksIn = (text: string) =>
  splitLinks(text).flatMap(({ text: shown, href }) => (href ? [[shown, href]] : []));

test("ข้อความคงเดิมครบทุกตัวเมื่อที่อยู่เป็นแบบปกติ", () => {
  const text = "ดู (https://example.com/a?b=1). แล้ว\nhttps://example.com จบ";
  expect(
    splitLinks(text)
      .map((part) => part.text)
      .join(""),
  ).toBe(text);
  expect(linksIn(text)).toEqual([
    ["https://example.com/a?b=1", "https://example.com/a?b=1"],
    ["https://example.com", "https://example.com/"],
  ]);
});

test.each([
  ["ไม่ใช่ https", "http://a.example javascript:alert(1) data:text/html,x"],
  ["มีชื่อผู้ใช้หน้า @", "https://bank.example@evil.example/login"],
  ["มีรหัสผ่านหน้า @", "https://bank.example:443@evil.example"],
  ["ไม่ใช่ที่อยู่", "https:// https://."],
])("ไม่ทำเป็นลิงก์เมื่อ%s", (_, text) => {
  expect(linksIn(text)).toEqual([]);
});

test.each([
  ["https://exаmple.com/x", "https://xn--exmple-4nf.com/x"],
  ["https://good.example\\@evil.example", "https://good.example/@evil.example"],
  ["https://EXAMPLE.com/A", "https://example.com/A"],
])("%s แสดงที่อยู่ที่จะไปจริง", (text, real) => {
  expect(linksIn(text)).toEqual([[real, real]]);
});

test("พอร์ตที่ระบุเองยังแสดง", () => {
  expect(linksIn("https://example.com:8443/x")).toEqual([
    ["https://example.com:8443/x", "https://example.com:8443/x"],
  ]);
});
