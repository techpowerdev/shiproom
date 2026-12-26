import { expect, test } from "vitest";
import type { Card } from "../../src/web/features/board/api.ts";
import { ANYONE, filterCards, NOBODY } from "../../src/web/features/board/card-filter.ts";
import { isSamePlace, placeCard } from "../../src/web/features/board/card-order.ts";

const card = (number: number, fields: Partial<Card> = {}): Card => ({
  number,
  type: "build",
  title: `การ์ด ${number}`,
  status: "todo",
  assignee_id: null,
  subtasks: { total: 0, done: 0 },
  ...fields,
});
const numbers = (cards: Card[]) => cards.map(({ number }) => number);

const cards = [
  card(1, { title: "ทำ Menu", assignee_id: "a" }),
  card(2, { title: "น้ำ", status: "review" }),
  card(11, { title: "cafe-1 ต่อ" }),
];

test.each([
  ["", ANYONE, [1, 2, 11]],
  ["  mENU ", ANYONE, [1]],
  ["CAFE-1", ANYONE, [1, 11]],
  ["cafe-11", ANYONE, [11]],
  ["น้ำ", ANYONE, [2]],
  ["", NOBODY, [2, 11]],
  ["", "a", [1]],
  ["ต่อ", "a", []],
])("ค้น %j กรอง %j", (text, assignee, expected) => {
  expect(numbers(filterCards(cards, { text, assignee }, "CAFE"))).toEqual(expected);
});

test("วางการ์ดก่อนใบอื่น ท้ายช่อง และช่องเสร็จ", () => {
  const board = [card(1), card(2), card(3), card(4, { status: "done" })];
  expect(numbers(placeCard(board, 3, { status: "todo", before: 1 }))).toEqual([3, 1, 2, 4]);
  expect(numbers(placeCard(board, 3, { status: "review", before: null }))).toEqual([1, 2, 4, 3]);
  const done = placeCard(board, 3, { status: "done" }).filter(({ status }) => status === "done");
  expect(numbers(done)).toEqual([3, 4]);
});

test("วางที่เดิมไม่นับว่าย้าย", () => {
  const board = [card(1), card(2), card(3, { status: "done" })];
  expect(isSamePlace(board, 1, { status: "todo", before: 2 })).toBe(true);
  expect(isSamePlace(board, 2, { status: "todo", before: null })).toBe(true);
  expect(isSamePlace(board, 2, { status: "todo", before: 1 })).toBe(false);
  expect(isSamePlace(board, 2, { status: "review", before: null })).toBe(false);
  expect(isSamePlace(board, 3, { status: "done" })).toBe(true);
});

test("การ์ดที่ไม่อยู่บนบอร์ดแล้วไม่โผล่กลับมา และไม่นับว่าอยู่ที่เดิม", () => {
  const board = [card(1), card(2, { status: "review" })];
  expect(placeCard(board, 9, { status: "todo", before: null })).toEqual(board);
  expect(isSamePlace(board, 2, { status: "todo", before: 1 })).toBe(false);
});
