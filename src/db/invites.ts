import type pg from "pg";
import { inTransaction } from "./pool.ts";
import type { Role } from "./with-org.ts";

const DENIALS = ["signed_out", "not_found", "forbidden"] as const;
export type Denial = (typeof DENIALS)[number];

/** ฐานข้อมูลไม่ยอมให้คนนี้ทำ และไม่มีอะไรเปลี่ยน */
export class AccessDeniedError extends Error {
  readonly reason: Denial;

  constructor(reason: Denial) {
    super(reason);
    this.reason = reason;
  }
}

export type Member = { id: string; name: string; email: string; role: Role };
export type Invite = { id: string; email: string; expires_at: Date };
export type InvitedOrg = { id: string; name: string };

type OrgCaller = { client: pg.PoolClient; hash: Buffer; orgId: string };

export async function listMembers({ client, hash, orgId }: OrgCaller): Promise<Member[]> {
  const row = await call<{ result: "ok"; members: Member[] }>(
    client,
    "SELECT * FROM public.list_members($1, $2)",
    [hash, orgId],
    ["ok"],
  );
  return row.members;
}

export async function listInvites({ client, hash, orgId }: OrgCaller): Promise<Invite[]> {
  const row = await call<{
    result: "ok";
    invites: { id: string; email: string; expires_at: string }[];
  }>(client, "SELECT * FROM public.list_invites($1, $2)", [hash, orgId], ["ok"]);
  return row.invites.map((invite) => ({ ...invite, expires_at: new Date(invite.expires_at) }));
}

export type CreateInviteResult =
  { result: "created"; invite: Invite } | { result: "already_member" | "limit" };

export async function createInvite(
  { client, hash, orgId }: OrgCaller,
  { email, tokenHash, limit }: { email: string; tokenHash: Buffer; limit: number },
): Promise<CreateInviteResult> {
  const row = await call<{
    result: CreateInviteResult["result"];
    invite_id: string;
    invite_email: string;
    invite_expires_at: Date;
  }>(
    client,
    "SELECT * FROM public.create_invite($1, $2, $3, $4, $5)",
    [hash, orgId, email, tokenHash, limit],
    ["created", "already_member", "limit"],
  );
  if (row.result !== "created") return { result: row.result };
  const invite = { id: row.invite_id, email: row.invite_email, expires_at: row.invite_expires_at };
  return { result: row.result, invite };
}

export async function cancelInvite(caller: OrgCaller, inviteId: string): Promise<void> {
  await call<{ result: "cancelled" }>(
    caller.client,
    "SELECT * FROM public.cancel_invite($1, $2, $3)",
    [caller.hash, caller.orgId, inviteId],
    ["cancelled"],
  );
}

/** ลบแค่ความเป็นสมาชิกและคำเชิญ ให้เรียกผ่าน member-removal.ts ซึ่งจัดการการ์ดของคนนั้นด้วย */
export async function deleteMembership(
  caller: OrgCaller,
  userId: string,
): Promise<"removed" | "is_owner"> {
  const row = await call<{ result: "removed" | "is_owner" }>(
    caller.client,
    "SELECT * FROM public.remove_member($1, $2, $3)",
    [caller.hash, caller.orgId, userId],
    ["removed", "is_owner"],
  );
  return row.result;
}

export type ReadInviteResult =
  | { result: "ok" | "joined"; org: InvitedOrg; invitedBy: string | null }
  | { result: "wrong_email" };

export async function readInvite(
  pool: pg.Pool,
  hash: Buffer,
  tokenHash: Buffer,
): Promise<ReadInviteResult> {
  const row = await inTransaction(pool, (client) =>
    call<{
      result: ReadInviteResult["result"];
      org_id: string;
      org_name: string;
      invited_by: string | null;
    }>(
      client,
      "SELECT * FROM public.read_invite($1, $2)",
      [hash, tokenHash],
      ["ok", "joined", "wrong_email"],
    ),
  );
  if (row.result === "wrong_email") return { result: row.result };
  const org = { id: row.org_id, name: row.org_name };
  return { result: row.result, org, invitedBy: row.invited_by };
}

export type AcceptInviteResult = { result: "joined"; org: InvitedOrg } | { result: "wrong_email" };

export async function acceptInvite(
  pool: pg.Pool,
  hash: Buffer,
  tokenHash: Buffer,
): Promise<AcceptInviteResult> {
  const row = await inTransaction(pool, (client) =>
    call<{ result: AcceptInviteResult["result"]; org_id: string; org_name: string }>(
      client,
      "SELECT * FROM public.accept_invite($1, $2)",
      [hash, tokenHash],
      ["joined", "wrong_email"],
    ),
  );
  if (row.result === "wrong_email") return { result: row.result };
  return { result: row.result, org: { id: row.org_id, name: row.org_name } };
}

export async function cleanUpInvites(pool: pg.Pool): Promise<void> {
  await inTransaction(pool, (client) => client.query("SELECT public.clean_up_invites()"));
}

// ผลที่ไม่อยู่ในรายการต้องเป็นข้อผิดพลาด ไม่อย่างนั้นอาจถูกตอบว่าสำเร็จ
export async function call<Row extends { result: string }>(
  client: pg.PoolClient,
  sql: string,
  values: unknown[],
  expected: Row["result"][],
): Promise<Row> {
  const { rows } = await client.query<Row>(sql, values);
  const row = rows[0];
  const denial = DENIALS.find((reason) => reason === row?.result);
  if (denial) throw new AccessDeniedError(denial);
  if (!row || !expected.includes(row.result)) {
    throw new Error(`ฐานข้อมูลตอบผลที่ไม่รู้จัก: ${row?.result}`);
  }
  return row;
}
