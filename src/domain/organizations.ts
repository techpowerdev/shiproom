export const MAX_CREATED_ORGS = 5;

export type CreateOrgBlock = "not_allowed" | "limit";

/** เหตุผลที่คนนี้สร้างองค์กรไม่ได้ หรือ null ถ้าสร้างได้ */
export function createOrgBlock(
  user: { email: string; createdOrgCount: number },
  allowedEmails: ReadonlySet<string>,
): CreateOrgBlock | null {
  if (!allowedEmails.has(normalizeEmail(user.email))) return "not_allowed";
  return user.createdOrgCount >= MAX_CREATED_ORGS ? "limit" : null;
}

const MAX_NAME_LENGTH = 80;
// อักขระควบคุม และอักขระกลับทิศข้อความที่ทำให้ชื่อแสดงผิดจากที่เก็บ
const FORBIDDEN_IN_NAME = /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u;

// อักขระที่มองไม่เห็น ทำให้สองชื่อดูเหมือนกันทั้งที่ต่างกัน
// ลบทิ้งแทนการปฏิเสธ เพราะข้อความไทยที่คัดลอกจากเว็บมักมีตัวตัดคำติดมา
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;
const EMOJI = /\p{Extended_Pictographic}/u;
const EMOJI_PART = /\u200d|\ufe0f|[\u{e0020}-\u{e007f}]/u;

/** ชื่อที่พร้อมเก็บ หรือ null ถ้าใช้ไม่ได้ */
export function parseOrgName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (!isWellFormed(raw) || FORBIDDEN_IN_NAME.test(raw.trim())) return null;
  const hasEmoji = EMOJI.test(raw);
  const visible = raw.replace(INVISIBLE, (char) => (hasEmoji && EMOJI_PART.test(char) ? char : ""));
  const name = visible.trim().normalize("NFC");
  const length = [...name].length;
  return length >= 1 && length <= MAX_NAME_LENGTH ? name : null;
}

// ใช้ในเบราว์เซอร์ด้วย จึงเลี่ยง String.isWellFormed ที่ Safari รุ่นเก่ายังไม่มี
function isWellFormed(text: string): boolean {
  return !/\p{Surrogate}/u.test(text);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
