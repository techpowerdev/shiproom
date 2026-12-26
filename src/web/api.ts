import type { CreateOrgBlock } from "../domain/organizations.ts";

export type Role = "owner" | "member";
export type Me = {
  user: { id: string; name: string; email: string };
  orgs: { id: string; name: string; role: Role }[];
  create_org_blocked_by: CreateOrgBlock | null;
};
export type Project = { id: string; key: string; name: string };
export type Org = {
  id: string;
  name: string;
  time_zone: string;
  role: Role;
  projects: Project[];
};
export type OrgRef = { id: string; name: string };
export type Member = { id: string; name: string; email: string; role: Role };
export type Invite = { id: string; email: string; expires_at: string };
export type CreatedInvite = { invite: Invite; url: string };
export type OpenedInvite = { status: "ok" | "joined"; org: OrgRef; invited_by: string | null };

export const ROLE_NAMES: Record<Role, string> = { owner: "เจ้าของ", member: "สมาชิก" };

/** status เป็น 0 เมื่อต่อเซิร์ฟเวอร์ไม่ได้ */
export class RequestError extends Error {
  readonly status: number;
  readonly details: unknown[];
  /** ข้อความจากเซิร์ฟเวอร์ที่บอกเหตุผลและทางแก้ */
  readonly explanation: string | undefined;

  constructor(status: number, details: unknown[] = [], explanation?: string) {
    super(`คำขอไม่สำเร็จ (${status})`);
    this.status = status;
    this.details = details;
    this.explanation = explanation;
  }
}

export async function send<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/v1${path}`, init).catch(() => {
    throw new RequestError(0);
  });
  const body = response.status === 204 ? null : await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new RequestError(response.status, body?.error?.details, body?.error?.message);
  }
  // เน็ตหลุดกลางคำตอบ จึงไม่รู้ผล ห้ามถือว่าสำเร็จ
  if (body === undefined) throw new RequestError(0);
  return body as T;
}

export const getMe = () => send<Me>("/me");
/** false เมื่อเปลี่ยนบัญชีจากหน้าต่างอื่นแล้ว ถ้าส่งคำสั่งต่อ งานจะไปอยู่ในชื่อของอีกคน */
export const isStillSignedInAs = async (userId: string) => (await getMe()).user.id === userId;
export const getOrg = (id: string) => send<Org>(`/orgs/${encodeURIComponent(id)}`);
export const signOut = () => send<null>("/auth/sign-out", { method: "POST" });

export function post<T>(path: string, body: unknown, headers?: Record<string, string>): Promise<T> {
  return send(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

export const createOrg = (name: string, createKey: string) =>
  post<{ org: OrgRef }>("/orgs", { name }, { "Idempotency-Key": createKey });

export const orgPath = (orgId: string, rest: string) =>
  `/orgs/${encodeURIComponent(orgId)}/${rest}`;

export const getMembers = async (orgId: string) =>
  (await send<{ members: Member[] }>(orgPath(orgId, "members"))).members;
export const removeMember = (orgId: string, userId: string) =>
  send<null>(orgPath(orgId, `members/${userId}`), { method: "DELETE" });

export const getInvites = async (orgId: string) =>
  (await send<{ invites: Invite[] }>(orgPath(orgId, "invites"))).invites;
export const createInvite = (orgId: string, email: string) =>
  post<CreatedInvite>(orgPath(orgId, "invites"), { email });
export const cancelInvite = (orgId: string, inviteId: string) =>
  send<null>(orgPath(orgId, `invites/${inviteId}`), { method: "DELETE" });

export const readInvite = (token: string) => post<OpenedInvite>("/invites/read", { token });
export const acceptInvite = (token: string) => post<{ org: OrgRef }>("/invites/accept", { token });

/** ข้อความที่บอกว่าต้องทำอะไรต่อ สำหรับข้อผิดพลาดที่หน้าจอไม่ได้จัดการเอง */
export function describeError(error: unknown): string {
  const status = error instanceof RequestError ? error.status : undefined;
  if (status === 0) return "ต่ออินเทอร์เน็ตหรือเซิร์ฟเวอร์ไม่ได้ ตรวจการเชื่อมต่อแล้วลองใหม่";
  if (status === 429) return "เรียกถี่เกินไป รอหนึ่งนาทีแล้วลองใหม่";
  // ไม่มีคำอธิบายคือคำตอบของตัวกลาง จึงไม่รู้ว่าคำสั่งทำไปแล้วหรือยัง
  if (status === 503 && (error as RequestError).explanation)
    return "มีคำสั่งอื่นกำลังทำงานอยู่ ยังไม่มีอะไรเปลี่ยน รอสักครู่แล้วลองใหม่";
  if (error instanceof RequestError && (status === 409 || status === 422) && error.explanation) {
    return error.explanation;
  }
  return "ระบบผิดพลาด ลองใหม่อีกครั้ง";
}
