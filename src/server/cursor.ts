import type { HistoryPoint } from "../db/card-history.ts";
import type { PagePoint } from "../db/cards.ts";
import { isUuid } from "../db/with-org.ts";

const TIME = /^([1-9]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d)\.\d{6}Z$/;

export const writeCursor = (point: PagePoint | null): string | null =>
  point && encode(point.at, String(point.number));

/** จุดที่อ่านถึง หรือ null ถ้าไม่ได้มาจาก writeCursor */
export function parseCursor(raw: string): PagePoint | null {
  const [at, number] = decode(raw) ?? [];
  if (!at || !number || !/^[1-9]\d{0,9}$/.test(number)) return null;
  return Number(number) <= 2_147_483_647 ? { at, number: Number(number) } : null;
}

export const writeHistoryCursor = (point: HistoryPoint | null): string | null =>
  point && encode(point.at, point.id);

/** จุดที่อ่านถึง หรือ null ถ้าไม่ได้มาจาก writeHistoryCursor */
export function parseHistoryCursor(raw: string): HistoryPoint | null {
  const [at, id] = decode(raw) ?? [];
  return at && id && isUuid(id) ? { at, id } : null;
}

const encode = (at: string, key: string) => Buffer.from(`${at}|${key}`).toString("base64url");

/** เวลาที่ใช้ได้และตัวระบุแถว ซึ่งผู้เรียกต้องตรวจเอง */
function decode(raw: string): [at: string, key: string] | null {
  const [at = "", key = "", ...rest] = Buffer.from(raw, "base64url").toString().split("|");
  const seconds = TIME.exec(at)?.[1];
  if (!seconds || rest.length > 0) return null;
  // วันที่ที่ไม่มีจริง เช่น 30 กุมภาพันธ์ ทำให้ฐานข้อมูลผิดพลาด
  const time = new Date(`${seconds}Z`);
  if (Number.isNaN(time.getTime()) || !time.toISOString().startsWith(seconds)) return null;
  return [at, key];
}
