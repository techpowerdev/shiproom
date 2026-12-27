import { expect, test } from "vitest";
import type { CardChange } from "../../src/domain/card-events.ts";
import type { HistoryPage } from "../../src/web/features/board/api.ts";
import { addNewest, addOlder } from "../../src/web/features/board/history-pages.ts";
import { describeChange } from "../../src/web/features/board/history-text.ts";

const textOf = (change: CardChange | null) =>
  describeChange(change, "CAFE").map((line) =>
    line.map((part) => (typeof part === "string" ? part : part.text)).join(""),
  );
const moved = { action: "card_moved", from: "todo", to: "in_progress" } as const;

test.each<[CardChange | null, string[]]>([
  [{ action: "card_created", title: "ทำเมนู" }, ['สร้างการ์ด "ทำเมนู"']],
  [{ action: "card_created", title: "ทำเมนู", sprint: "สปรินต์ 2" }, ['สร้างการ์ด "ทำเมนู" ใน สปรินต์ 2']],
  [
    { action: "card_scheduled", from: null, to: "สปรินต์ 2", cause: "user" },
    ["ย้ายจาก Backlog ไป สปรินต์ 2"],
  ],
  [
    { action: "card_scheduled", from: "สปรินต์ 1", to: null, cause: "user" },
    ["ย้ายจาก สปรินต์ 1 ไป Backlog"],
  ],
  [
    { action: "card_scheduled", from: "สปรินต์ 2", to: null, cause: "sprint_deleted" },
    ["ย้ายไป Backlog เพราะ สปรินต์ 2 ถูกลบ"],
  ],
  [
    { action: "card_updated", title: { from: "ก", to: "ข" }, detail_changed: false },
    ['เปลี่ยนชื่อจาก "ก" เป็น "ข"'],
  ],
  [{ action: "card_updated", detail_changed: true }, ["แก้รายละเอียด"]],
  [
    { action: "card_updated", title: { from: "ก", to: "ข" }, detail_changed: true },
    ['เปลี่ยนชื่อจาก "ก" เป็น "ข"', "แก้รายละเอียด"],
  ],
  [{ ...moved, cause: "user" }, ["ย้ายจากรอทำไปกำลังทำ"]],
  [{ ...moved, cause: "subtask_ticked" }, ["การ์ดย้ายจากรอทำไปกำลังทำเอง เพราะติ๊กงานย่อย"]],
  [
    { action: "card_moved", from: "review", to: "in_progress", cause: "subtask_unticked" },
    ["การ์ดย้ายจากรอตรวจไปกำลังทำเอง เพราะเอาติ๊กงานย่อยออก"],
  ],
  [
    { action: "card_moved", from: "review", to: "in_progress", cause: "subtasks_added" },
    ["การ์ดย้ายจากรอตรวจไปกำลังทำเอง เพราะเพิ่มงานย่อย"],
  ],
  [{ action: "card_assigned", name: "สมชาย" }, ["มอบหมายให้ สมชาย"]],
  [{ action: "card_unassigned", name: "สมชาย", cause: "user" }, ["เอา สมชาย ออกจากผู้รับผิดชอบ"]],
  [
    { action: "card_unassigned", name: "สมชาย", cause: "member_removed" },
    ["เอา สมชาย ออกจากผู้รับผิดชอบ เพราะไม่ได้อยู่ในองค์กรแล้ว"],
  ],
  [{ action: "subtasks_added", titles: ["ก", "ข"] }, ["เพิ่มงานย่อย 2 ข้อ"]],
  [{ action: "subtask_ticked", title: "ก" }, ['ติ๊กงานย่อย "ก"']],
  [{ action: "subtask_unticked", title: "ก" }, ['เอาติ๊กออกจากงานย่อย "ก"']],
  [{ action: "subtask_removed", title: "ก" }, ['ลบงานย่อย "ก"']],
  [{ action: "card_created", title: "ตรวจ: ก", checks: 7 }, ['สร้างการ์ด "ตรวจ: ก" เพื่อตรวจ CAFE-7']],
  [
    { action: "card_created", title: "ตรวจ: ก", sprint: "สปรินต์ 2", checks: 7 },
    ['สร้างการ์ด "ตรวจ: ก" ใน สปรินต์ 2 เพื่อตรวจ CAFE-7'],
  ],
  [{ action: "qa_added", card: 8 }, ["สร้างการ์ด QA CAFE-8"]],
  [{ action: "qa_removed", card: 8 }, ["ลบการ์ด QA CAFE-8"]],
  [{ action: "qa_restored", card: 8 }, ["กู้คืนการ์ด QA CAFE-8"]],
  [
    { action: "qa_checks_cleared", titles: ["ก", "ข", "ค"], cause: "build_left_review" },
    ["ล้างติ๊ก 3 ข้อ เพราะงานสร้างออกจากรอตรวจ"],
  ],
  [{ action: "qa_checks_cleared", titles: ["ก"], cause: "restored" }, ["ล้างติ๊ก 1 ข้อ เพราะกู้คืนการ์ด"]],
  [
    { action: "card_moved", from: "in_progress", to: "todo", cause: "build_left_review" },
    ["การ์ดย้ายจากกำลังทำไปรอทำเอง เพราะงานสร้างออกจากรอตรวจ"],
  ],
  [
    { action: "card_moved", from: "in_progress", to: "todo", cause: "restored" },
    ["การ์ดย้ายจากกำลังทำไปรอทำเอง เพราะกู้คืนการ์ด"],
  ],
  [{ action: "card_deleted" }, ["ลบการ์ด"]],
  [{ action: "card_restored" }, ["กู้คืนการ์ด"]],
  [null, ["มีการเปลี่ยนแปลงที่หน้านี้ยังแสดงไม่ได้"]],
])("ข้อความของ %j (AC-2, AC-12)", (change, expected) => {
  expect(textOf(change)).toEqual(expected);
});

const page = (ids: number[], next_cursor: string | null): HistoryPage => ({
  events: ids.map((id) => ({
    id: String(id),
    at: "2026-12-27T00:00:00.000000Z",
    actor: { kind: "user", name: "ก" },
    change: null,
  })),
  next_cursor,
});
const idsOf = ({ events }: HistoryPage) => events.map(({ id }) => Number(id));

test("ต่อเฉพาะรายการใหม่ด้านบน และยังดูเพิ่มต่อจากจุดเดิม (AC-4)", () => {
  const merged = addNewest(page([5, 4, 3, 2], "after-2"), page([7, 6, 5], "after-5"));
  expect(idsOf(merged)).toEqual([7, 6, 5, 4, 3, 2]);
  expect(merged.next_cursor).toBe("after-2");
  // แสดงครบแล้วต้องไม่มีปุ่มดูเพิ่มกลับมา
  expect(addNewest(page([2, 1], null), page([3, 2], "after-2")).next_cursor).toBeNull();
});

test("มีช่วงขาดแล้วเริ่มจากหน้าแรกใหม่ (AC-4)", () => {
  const newest = page([9, 8, 7], "after-7");
  expect(addNewest(page([3, 2], "after-2"), newest)).toBe(newest);
  expect(addNewest(undefined, newest)).toBe(newest);
});

test("ดูเพิ่มที่ตอบกลับหลังรายการถูกแทนแล้วต้องถูกทิ้ง (AC-4)", () => {
  const shown = page([9, 8, 7], "after-7");
  expect(addOlder(shown, "after-2", page([1], null))).toBe(shown);
  const older = addOlder(shown, "after-7", page([6, 5], null));
  expect(idsOf(older)).toEqual([9, 8, 7, 6, 5]);
  expect(older.next_cursor).toBeNull();
});
