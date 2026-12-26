// อักขระควบคุม และอักขระกลับทิศข้อความที่ทำให้ข้อความแสดงผิดจากที่เก็บ
export const FORBIDDEN_IN_LINE = /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u;

// อักขระที่มองไม่เห็น ทำให้สองข้อความดูเหมือนกันทั้งที่ต่างกัน
// ลบทิ้งแทนการปฏิเสธ เพราะข้อความไทยที่คัดลอกจากเว็บมักมีตัวตัดคำติดมา
export const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;

/**
 * ข้อความบรรทัดเดียวที่พร้อมเก็บ หรือ null ถ้าใช้ไม่ได้
 * ลบอักขระที่มองไม่เห็นทุกตัว แม้อีโมจิแบบประกอบจะแยกกัน เพื่อให้ agent อ่านได้เท่าที่คนเห็น
 */
export function parseLine(raw: unknown, maxLength: number): string | null {
  if (typeof raw !== "string") return null;
  if (!isWellFormed(raw) || FORBIDDEN_IN_LINE.test(raw.trim())) return null;
  const line = raw.replace(INVISIBLE, "").trim().normalize("NFC");
  const length = [...line].length;
  return length >= 1 && length <= maxLength ? line : null;
}

/**
 * ข้อความหลายบรรทัดที่พร้อมเก็บ หรือ null ถ้าใช้ไม่ได้ ว่างได้
 * ใช้กฎเดียวกับ parseLine แต่รับการขึ้นบรรทัดและแท็บ และไม่ตัดช่องว่างหัวท้าย
 */
export function parseText(raw: unknown, maxLength: number): string | null {
  if (typeof raw !== "string" || !isWellFormed(raw)) return null;
  const lines = raw.replaceAll("\r\n", "\n");
  // ตรวจก่อนลบอักขระที่มองไม่เห็น เพราะอักขระกลับทิศข้อความอยู่ในกลุ่มนั้นด้วย
  if (FORBIDDEN_IN_LINE.test(lines.replace(/[\n\t]/g, ""))) return null;
  const text = lines.replace(INVISIBLE, "").normalize("NFC");
  return [...text].length <= maxLength ? text : null;
}

/** ไม่มีอะไรที่คนมองเห็น */
export const isBlank = (raw: string) => raw.replace(INVISIBLE, "").trim() === "";

/** ตัดทุกอักขระที่ parseLine ไม่รับและส่วนที่ยาวเกิน ใช้กับข้อความที่ปฏิเสธไม่ได้ */
export function toSafeLine(raw: string, maxLength: number): string {
  const shown = [...raw].filter((char) => isWellFormed(char) && !FORBIDDEN_IN_LINE.test(char));
  const line = shown.join("").replace(INVISIBLE, "").trim().normalize("NFC");
  return [...line].slice(0, maxLength).join("");
}

// ใช้ในเบราว์เซอร์ด้วย จึงเลี่ยง String.isWellFormed ที่ Safari รุ่นเก่ายังไม่มี
export function isWellFormed(text: string): boolean {
  return !/\p{Surrogate}/u.test(text);
}
