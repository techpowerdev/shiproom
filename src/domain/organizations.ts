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

/** ชื่อที่ตัดช่องว่างแล้ว หรือ null ถ้าใช้ไม่ได้ */
export function parseOrgName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim();
  const length = [...name].length;
  if (length < 1 || length > MAX_NAME_LENGTH || FORBIDDEN_IN_NAME.test(name)) return null;
  return name.isWellFormed() ? name : null;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
