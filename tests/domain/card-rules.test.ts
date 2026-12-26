import { expect, test } from "vitest";
import {
  checkMove,
  checkSubtaskChange,
  isReturned,
  statusAfterSubtaskChange,
} from "../../src/domain/card-rules.ts";
import {
  CARD_STATUSES,
  type CardStatus,
  type CardType,
  parseCardDetail,
  parseCardStatus,
  parseSubtaskTitles,
} from "../../src/domain/cards.ts";

const TYPES: CardType[] = ["build", "general", "qa"];
const everyState = TYPES.flatMap((type) => CARD_STATUSES.map((status) => ({ type, status })));

// ตารางตาม "ค่าที่เสนอ" ในสเปก เขียนแยกจากโค้ด ช่องเดิมย้ายได้เสมอ
const ALLOWED: Record<CardType, Record<CardStatus, CardStatus[]>> = {
  build: {
    todo: ["in_progress", "review"],
    in_progress: ["todo", "review"],
    review: ["todo", "in_progress", "done"],
    done: ["in_progress"],
  },
  general: {
    todo: ["in_progress", "done"],
    in_progress: ["todo", "done"],
    review: ["todo", "in_progress", "done"],
    done: ["in_progress"],
  },
  qa: { todo: [], in_progress: [], review: [], done: [] },
};

test.each(everyState)("ย้าย $type จาก $status ได้เฉพาะตามตาราง (AC-9)", (card) => {
  const allowed = CARD_STATUSES.filter((to) => to !== card.status && !checkMove(card, to));
  expect(allowed).toEqual(
    CARD_STATUSES.filter((to) => ALLOWED[card.type][card.status].includes(to)),
  );
  expect(checkMove(card, card.status)).toBeNull();
});

test("BR-04 บอกกติกาและทางที่ทำได้เมื่อย้ายงานสร้างไปเสร็จก่อนรอตรวจ (AC-9)", () => {
  expect(checkMove({ type: "build", status: "in_progress" }, "done")).toEqual({
    reason: "build_needs_review",
    rule: "BR-04",
    message: expect.stringContaining("รอตรวจ"),
  });
});

test("นับว่าถูกส่งกลับเฉพาะเมื่อเปิดการ์ดที่เสร็จใหม่ (AC-22)", () => {
  for (const from of CARD_STATUSES) {
    for (const to of CARD_STATUSES) {
      expect(isReturned(from, to), `${from} ${to}`).toBe(from === "done" && to !== "done");
    }
  }
});

test.each(everyState)("แก้งานย่อยของ $type ที่ $status ได้หรือไม่ (AC-8, AC-9)", (card) => {
  for (const kind of ["added", "ticked", "unticked", "removed"] as const) {
    const isTick = kind === "ticked" || kind === "unticked";
    const isBlocked = card.status === "done" || (card.type === "qa" && isTick);
    expect(checkSubtaskChange(card, kind) !== null, kind).toBe(isBlocked);
  }
});

test.each(["build", "general"] as const)("สถานะของ %s หลังแก้งานย่อย (AC-5, AC-6, AC-8)", (type) => {
  const complete = type === "build" ? "review" : "done";
  const after = (status: CardStatus) => ({
    ticked: statusAfterSubtaskChange({ type, status }, { kind: "ticked", left: 1 }),
    lastTicked: statusAfterSubtaskChange({ type, status }, { kind: "ticked", left: 0 }),
    unticked: statusAfterSubtaskChange({ type, status }, { kind: "unticked" }),
    added: statusAfterSubtaskChange({ type, status }, { kind: "added" }),
    removed: statusAfterSubtaskChange({ type, status }, { kind: "removed" }),
  });
  expect(after("todo")).toEqual({
    ticked: "in_progress",
    lastTicked: complete,
    unticked: "todo",
    added: "todo",
    removed: "todo",
  });
  expect(after("in_progress")).toEqual({
    ticked: "in_progress",
    lastTicked: complete,
    unticked: "in_progress",
    added: "in_progress",
    removed: "in_progress",
  });
  expect(after("review")).toEqual({
    ticked: "review",
    lastTicked: complete,
    unticked: "in_progress",
    added: "in_progress",
    removed: "review",
  });
});

test("รายละเอียดเก็บการขึ้นบรรทัดและแท็บ และตัดอักขระที่มองไม่เห็น (AC-2)", () => {
  expect(parseCardDetail(" ก\r\n\tข\n\n")).toBe(" ก\n\tข\n\n");
  expect(parseCardDetail("")).toBe("");
  expect(parseCardDetail("ร้าน\u200bกาแฟ\u{e0041}")).toBe("ร้านกาแฟ");
  expect(parseCardDetail("<b>x</b>")).toBe("<b>x</b>");
  expect(parseCardDetail("🚀".repeat(10_000))).toBe("🚀".repeat(10_000));
});

test.each([
  undefined,
  null,
  5,
  ["ก"],
  "ก".repeat(10_001),
  "a\u0000b",
  "a\rb",
  "a\u001bb",
  "\u202eabc",
  "a\u2066b",
  "\ud800",
])("รายละเอียดที่ใช้ไม่ได้ กรณีที่ %# (AC-2)", (raw) => {
  expect(parseCardDetail(raw)).toBeNull();
});

test("งานย่อยข้ามบรรทัดว่างและคงลำดับ (AC-4)", () => {
  expect(parseSubtaskTitles([" ข ", "", "  ", "\u200b", "ก"])).toEqual(["ข", "ก"]);
  const fifty = Array.from({ length: 50 }, (_, i) => `ข้อ ${i}`);
  expect(parseSubtaskTitles([...fifty, ""])).toEqual(fifty);
  for (const raw of [
    undefined,
    "ก",
    [],
    ["", " "],
    [...fifty, "เกิน"],
    ["ก", 5],
    ["ก", null],
    ["ก\nข"],
    ["ก".repeat(201)],
  ]) {
    expect(parseSubtaskTitles(raw), JSON.stringify(raw)?.slice(0, 40)).toBeNull();
  }
});

test("ช่องปลายทางต้องเป็นหนึ่งในสี่ช่อง (AC-19)", () => {
  expect(["todo", "done", "DONE", "toString", null, 1].map(parseCardStatus)).toEqual([
    "todo",
    "done",
    null,
    null,
    null,
    null,
  ]);
});
