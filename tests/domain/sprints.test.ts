import { expect, test } from "vitest";
import {
  addDays,
  checkSprintDelete,
  checkSprintEdit,
  checkSprintStart,
  countDays,
  isSprintPeriod,
  parseSprintDate,
  parseSprintGoal,
  parseSprintName,
  readSprintPace,
} from "../../src/domain/sprints.ts";

test("ชื่อต้องมี 1–80 ตัวอักษร เป้าหมายว่างได้และไม่เกิน 200 (AC-2, AC-3)", () => {
  expect(parseSprintName(" สปรินต์ 1 ")).toBe("สปรินต์ 1");
  expect(parseSprintName("ก".repeat(80))).toHaveLength(80);
  for (const raw of ["", "\u200b", "ก".repeat(81), "ก\nข", 1, null]) {
    expect(parseSprintName(raw)).toBeNull();
  }
  for (const raw of ["", "  ", "\u200b"]) expect(parseSprintGoal(raw)).toBe("");
  expect(parseSprintGoal(" ขายได้ ")).toBe("ขายได้");
  for (const raw of ["ก".repeat(201), "ก\nข", undefined, null, 1]) {
    expect(parseSprintGoal(raw)).toBeNull();
  }
});

test("วันที่ต้องมีจริงและอยู่ระหว่างปี 2000 ถึง 2100 (AC-3)", () => {
  for (const date of ["2000-01-01", "2028-02-29", "2100-12-31"]) {
    expect(parseSprintDate(date)).toBe(date);
  }
  for (const raw of [
    "2027-02-29",
    "2026-02-31",
    "2026-13-01",
    "2026-00-10",
    "2026-1-1",
    "1999-12-31",
    "2101-01-01",
    "2026-01-01T00:00:00Z",
    " 2026-01-01",
    "",
    20260101,
    null,
  ]) {
    expect(parseSprintDate(raw), String(raw)).toBeNull();
  }
});

test("บวกวันข้ามเดือน ข้ามปี และปีอธิกสุรทิน", () => {
  expect(addDays("2026-12-20", 13)).toBe("2027-01-02");
  expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  expect(addDays("2026-03-01", 0)).toBe("2026-03-01");
});

test("ความยาว 1–90 วัน นับทั้งวันเริ่มและวันจบ (AC-3)", () => {
  expect(countDays("2026-12-20", "2027-01-02")).toBe(14);
  expect(isSprintPeriod("2026-01-01", "2026-01-01")).toBe(true);
  expect(isSprintPeriod("2026-01-01", "2026-03-31")).toBe(true);
  expect(isSprintPeriod("2026-01-01", "2026-04-01")).toBe(false);
  expect(isSprintPeriod("2026-01-02", "2026-01-01")).toBe(false);
});

test("เริ่มได้เมื่อมีการ์ดและไม่มีสปรินต์อื่นรันอยู่ (AC-11, BR-09)", () => {
  expect(checkSprintStart({ runningName: undefined, hasCard: true })).toBeNull();
  expect(checkSprintStart({ runningName: undefined, hasCard: false })?.reason).toBe("sprint_empty");
  const busy = checkSprintStart({ runningName: "รอบแรก", hasCard: false });
  expect(busy).toMatchObject({ reason: "another_sprint_running", rule: "BR-09" });
  expect(busy?.message).toContain("รอบแรก");
});

const PERIOD = { starts_on: "2026-01-01", ends_on: "2026-01-10" };

test("สปรินต์ที่วางไว้แก้ได้ทุกช่อง ที่กำลังรันแก้วันเริ่มหรือย้อนวันจบไม่ได้ (AC-5)", () => {
  const today = "2026-01-05";
  const edit = (status: "planned" | "running" | "done", change = {}, day = today) =>
    checkSprintEdit({ ...PERIOD, status }, { ...PERIOD, ...change }, day)?.reason;
  expect(edit("planned", { starts_on: "2025-12-01", ends_on: "2025-12-02" })).toBeUndefined();
  expect(edit("running", { starts_on: "2026-01-02" })).toBe("start_date_fixed");
  expect(edit("running", { ends_on: "2026-01-04" })).toBe("ends_before_today");
  expect(edit("running", { ends_on: "2026-01-05" })).toBeUndefined();
  expect(edit("running", {}, "2026-02-01")).toBeUndefined();
  expect(edit("done")).toBe("sprint_done");
});

test("ลบได้เฉพาะสปรินต์ที่วางไว้ (AC-7)", () => {
  expect(checkSprintDelete("planned")).toBeNull();
  expect(checkSprintDelete("running")?.reason).toBe("sprint_running");
  expect(checkSprintDelete("done")?.reason).toBe("sprint_done");
});

test.each([
  // 10 ใบ 10 วัน เช้าวันที่ 6 ควรเสร็จ 5 ใบ
  [10, 3, "2026-01-06", "behind", 4],
  [10, 4, "2026-01-06", "on_track", 4],
  // วันแรกยังไม่มีวันที่ผ่านไปครบ
  [10, 0, "2026-01-01", "on_track", 9],
  [10, 0, "2026-01-02", "on_track", 8],
  [10, 0, "2026-01-03", "behind", 7],
  // ช้าเกิน 20% แต่ยังไม่ถึง 1 การ์ด
  [2, 0, "2026-01-05", "on_track", 5],
  [2, 0, "2026-01-06", "behind", 4],
  [10, 9, "2026-01-10", "on_track", 0],
  [10, 9, "2026-01-11", "overdue", -1],
  [10, 10, "2026-01-20", "complete", -10],
  [0, 0, "2026-01-20", "empty", -10],
] as const)("BR-19 %i ใบ เสร็จ %i ใบ วันที่ %s เป็น %s (AC-15)", (total, done, today, state, left) => {
  expect(readSprintPace({ ...PERIOD, total, done, today })).toEqual({ state, daysLeft: left });
});
