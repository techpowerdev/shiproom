// ค่าที่จำในเบราว์เซอร์เพื่อความสะดวกเท่านั้น ไม่ใช้ตัดสินสิทธิ์
// บางเบราว์เซอร์ปิดที่เก็บนี้ ทุกฟังก์ชันจึงต้องทำงานต่อได้แม้จำไม่ได้

const DRAFT = "org-draft";
const lastOrgKey = (userId: string) => `last-org:${userId}`;

export type OrgDraft = { userId: string; name: string; createKey: string };

export function readLastOrg(userId: string): string | null {
  return attempt(() => localStorage.getItem(lastOrgKey(userId))) ?? null;
}

export function saveLastOrg(userId: string, orgId: string): void {
  attempt(() => localStorage.setItem(lastOrgKey(userId), orgId));
}

/** ร่างของคนนี้ ถ้าเป็นของคนอื่นจะลบทิ้ง */
export function readDraft(userId: string): OrgDraft | null {
  const draft = attempt(() => JSON.parse(sessionStorage.getItem(DRAFT) ?? "null")) as OrgDraft;
  if (draft?.userId === userId) return draft;
  clearDraft();
  return null;
}

export function saveDraft(draft: OrgDraft): void {
  attempt(() => sessionStorage.setItem(DRAFT, JSON.stringify(draft)));
}

export function clearDraft(): void {
  attempt(() => sessionStorage.removeItem(DRAFT));
}

export function attempt<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch {
    return undefined;
  }
}
