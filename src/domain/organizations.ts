import { FORBIDDEN_IN_LINE, INVISIBLE, isWellFormed } from "./text.ts";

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
const EMOJI = /\p{Extended_Pictographic}/u;
const EMOJI_PART = /\u200d|\ufe0f|[\u{e0020}-\u{e007f}]/u;

/** ชื่อที่พร้อมเก็บ หรือ null ถ้าใช้ไม่ได้ */
export function parseOrgName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (!isWellFormed(raw) || FORBIDDEN_IN_LINE.test(raw.trim())) return null;
  const hasEmoji = EMOJI.test(raw);
  const visible = raw.replace(INVISIBLE, (char) => (hasEmoji && EMOJI_PART.test(char) ? char : ""));
  const name = visible.trim().normalize("NFC");
  const length = [...name].length;
  return length >= 1 && length <= MAX_NAME_LENGTH ? name : null;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
