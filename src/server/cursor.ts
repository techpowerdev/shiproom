import type { PagePoint } from "../db/cards.ts";

const TIME = /^([1-9]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d)\.\d{6}Z$/;

export const writeCursor = (point: PagePoint | null): string | null =>
  point && Buffer.from(`${point.at}|${point.number}`).toString("base64url");

/** จุดที่อ่านถึง หรือ null ถ้าไม่ได้มาจาก writeCursor */
export function parseCursor(raw: string): PagePoint | null {
  const [at = "", number = "", ...rest] = Buffer.from(raw, "base64url").toString().split("|");
  const seconds = TIME.exec(at)?.[1];
  if (!seconds || !/^[1-9]\d{0,9}$/.test(number) || rest.length > 0) return null;
  // วันที่ที่ไม่มีจริง เช่น 30 กุมภาพันธ์ ทำให้ฐานข้อมูลผิดพลาด
  const time = new Date(`${seconds}Z`);
  if (Number.isNaN(time.getTime()) || !time.toISOString().startsWith(seconds)) return null;
  return Number(number) <= 2_147_483_647 ? { at, number: Number(number) } : null;
}
