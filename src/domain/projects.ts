import { INVISIBLE, parseLine } from "./text.ts";

export const MAX_PROJECTS_PER_ORG = 50;

const MAX_NAME_LENGTH = 80;
const KEY = /^[A-Z][A-Z0-9]{1,7}$/;

export const parseProjectName = (raw: unknown) => parseLine(raw, MAX_NAME_LENGTH);

/** รหัสที่นำหน้าเลขการ์ด เช่น CAFE เป็นตัวใหญ่เสมอ หรือ null ถ้าใช้ไม่ได้ */
export function parseProjectKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.replace(INVISIBLE, "").trim();
  // ตรวจว่าเป็น ASCII ก่อน เพราะบางตัวอักษรอื่นกลายเป็น A-Z เมื่อแปลงเป็นตัวใหญ่
  return /^[a-z0-9]+$/i.test(key) && KEY.test(key.toUpperCase()) ? key.toUpperCase() : null;
}
