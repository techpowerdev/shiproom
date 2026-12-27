import type { Rejection } from "./card-rules.ts";
import { isBlank, parseLine } from "./text.ts";

// กติกาของสปรินต์ ใช้ชุดเดียวกันทั้งหน้าเว็บ แดชบอร์ด และ agent
// วันที่เป็นข้อความ YYYY-MM-DD เสมอ และเทียบก่อนหลังได้ตรงๆ

export type SprintStatus = "planned" | "running" | "done";

export const MAX_PLANNED_SPRINTS = 20;
export const MAX_SPRINT_DAYS = 90;
export const DEFAULT_SPRINT_DAYS = 14;

const MAX_NAME_LENGTH = 80;
const MAX_GOAL_LENGTH = 200;

export const parseSprintName = (raw: unknown) => parseLine(raw, MAX_NAME_LENGTH);

/** เป้าหมายว่างได้ หรือ null ถ้าใช้ไม่ได้ */
export const parseSprintGoal = (raw: unknown): string | null =>
  typeof raw === "string" && isBlank(raw) ? "" : parseLine(raw, MAX_GOAL_LENGTH);

const DATE = /^(20\d\d|2100)-(\d\d)-(\d\d)$/;
const DAY_MS = 24 * 60 * 60 * 1000;

// คิดเป็น UTC ทั้งสองด้าน เขตเวลาของเครื่องจึงไม่ทำให้เลื่อนวัน
const toDayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;

/** วันที่มีจริงระหว่างปี 2000 ถึง 2100 หรือ null */
export function parseSprintDate(raw: unknown): string | null {
  if (typeof raw !== "string" || !DATE.test(raw)) return null;
  const day = toDayNumber(raw);
  // บางเครื่องเลื่อน 31 ก.พ. ไปเป็นเดือนถัดไปแทนการบอกว่าผิด
  return !Number.isNaN(day) && new Date(day * DAY_MS).toISOString().startsWith(raw) ? raw : null;
}

/** จำนวนวันนับทั้งวันเริ่มและวันจบ */
export const countDays = (startsOn: string, endsOn: string) =>
  toDayNumber(endsOn) - toDayNumber(startsOn) + 1;

/** วันที่หลังจากวันนี้ไปตามจำนวนวัน */
export const addDays = (date: string, days: number): string =>
  new Date((toDayNumber(date) + days) * DAY_MS).toISOString().slice(0, 10);

export function isSprintPeriod(startsOn: string, endsOn: string): boolean {
  const days = countDays(startsOn, endsOn);
  return days >= 1 && days <= MAX_SPRINT_DAYS;
}

type Period = { starts_on: string; ends_on: string };

export const SPRINT_DONE: Rejection = {
  reason: "sprint_done",
  message: "สปรินต์นี้จบแล้ว แก้ไม่ได้ ให้เลือกสปรินต์อื่น",
};

/** เหตุผลที่แก้สปรินต์แบบนี้ไม่ได้ หรือ null ถ้าแก้ได้ */
export function checkSprintEdit(
  current: Period & { status: SprintStatus },
  next: Period,
  today: string,
): Rejection | null {
  if (current.status === "done") return SPRINT_DONE;
  if (current.status === "planned") return null;
  if (next.starts_on !== current.starts_on) {
    return {
      reason: "start_date_fixed",
      message: "สปรินต์เริ่มแล้ว เปลี่ยนวันเริ่มไม่ได้ แต่เปลี่ยนวันจบได้",
    };
  }
  // สปรินต์ที่เลยกำหนดแล้วยังแก้ชื่อได้โดยไม่ต้องเลื่อนวันจบ
  if (next.ends_on !== current.ends_on && next.ends_on < today) {
    return { reason: "ends_before_today", message: "วันจบใหม่ต้องเป็นวันนี้หรือหลังจากนี้" };
  }
  return null;
}

/** เหตุผลที่เริ่มสปรินต์ที่วางไว้ไม่ได้ หรือ null ถ้าเริ่มได้ (BR-09) */
export function checkSprintStart({
  runningName,
  hasCard,
}: {
  runningName: string | undefined;
  hasCard: boolean;
}): Rejection | null {
  if (runningName !== undefined) {
    return {
      reason: "another_sprint_running",
      rule: "BR-09",
      message: `${runningName} กำลังรันอยู่ แต่ละโปรเจกต์รันได้ทีละสปรินต์ ต้องจบอันนั้นก่อน`,
    };
  }
  return hasCard ? null : { reason: "sprint_empty", message: "เพิ่มการ์ดอย่างน้อยหนึ่งใบก่อนเริ่ม" };
}

/** เหตุผลที่ลบสปรินต์ไม่ได้ หรือ null ถ้าลบได้ */
export function checkSprintDelete(status: SprintStatus): Rejection | null {
  if (status === "done") return SPRINT_DONE;
  if (status === "planned") return null;
  return {
    reason: "sprint_running",
    message: "สปรินต์กำลังรันอยู่ ลบไม่ได้ แต่ย้ายการ์ดออกได้",
  };
}

export type SprintPace = {
  state: "empty" | "complete" | "overdue" | "behind" | "on_track";
  /** 0 คือวันสุดท้าย ติดลบคือเลยกำหนดมาแล้ว */
  daysLeft: number;
};

/** สปรินต์ที่กำลังรันทันหรือไม่ ตามเกณฑ์ BR-19 */
export function readSprintPace({
  total,
  done,
  starts_on,
  ends_on,
  today,
}: Period & { total: number; done: number; today: string }): SprintPace {
  const days = countDays(starts_on, ends_on);
  const daysLeft = toDayNumber(ends_on) - toDayNumber(today);
  if (total === 0) return { state: "empty", daysLeft };
  if (done >= total) return { state: "complete", daysLeft };
  if (daysLeft < 0) return { state: "overdue", daysLeft };
  // นับเฉพาะวันที่ผ่านไปครบแล้ว และคูณเป็นจำนวนเต็มเพื่อไม่ให้ขอบ 20% เพี้ยนจากทศนิยม
  const elapsed = toDayNumber(today) - toDayNumber(starts_on);
  const isBehind = 5 * (total * elapsed - done * days) >= Math.max(total * days, 5 * days);
  return { state: isBehind ? "behind" : "on_track", daysLeft };
}
