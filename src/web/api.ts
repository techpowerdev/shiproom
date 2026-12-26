import type { CreateOrgBlock } from "../domain/organizations.ts";

export type Role = "owner" | "member";
export type Me = {
  user: { id: string; name: string; email: string };
  orgs: { id: string; name: string; role: Role }[];
  create_org_blocked_by: CreateOrgBlock | null;
};
export type Org = { id: string; name: string; time_zone: string; role: Role };
export type OrgRef = { id: string; name: string };

/** status เป็น 0 เมื่อต่อเซิร์ฟเวอร์ไม่ได้ */
export class RequestError extends Error {
  readonly status: number;
  readonly details: unknown[];

  constructor(status: number, details: unknown[] = []) {
    super(`คำขอไม่สำเร็จ (${status})`);
    this.status = status;
    this.details = details;
  }
}

async function send<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/v1${path}`, init).catch(() => {
    throw new RequestError(0);
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new RequestError(response.status, body?.error?.details);
  return body as T;
}

export const getMe = () => send<Me>("/me");
export const getOrg = (id: string) => send<Org>(`/orgs/${encodeURIComponent(id)}`);
export const signOut = () => send<null>("/auth/sign-out", { method: "POST" });

export function createOrg(name: string, createKey: string): Promise<{ org: OrgRef }> {
  return send("/orgs", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": createKey },
    body: JSON.stringify({ name }),
  });
}

/** ข้อความที่บอกว่าต้องทำอะไรต่อ สำหรับข้อผิดพลาดที่หน้าจอไม่ได้จัดการเอง */
export function describeError(error: unknown): string {
  const status = error instanceof RequestError ? error.status : undefined;
  if (status === 0) return "ต่ออินเทอร์เน็ตหรือเซิร์ฟเวอร์ไม่ได้ ตรวจการเชื่อมต่อแล้วลองใหม่";
  if (status === 429) return "เรียกถี่เกินไป รอหนึ่งนาทีแล้วลองใหม่";
  return "ระบบผิดพลาด ลองใหม่อีกครั้ง";
}
