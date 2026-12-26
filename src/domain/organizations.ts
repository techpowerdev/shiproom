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

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
