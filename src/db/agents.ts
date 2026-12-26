import type pg from "pg";
import { call } from "./invites.ts";
import { inTransaction } from "./pool.ts";
import { limitLockWait } from "./projects.ts";
import type { OrgContext } from "./with-org.ts";

export type Agent = {
  id: string;
  name: string;
  /** ว่างเมื่อไม่มี token เช่น หลังกู้ข้อมูล */
  token_created_at: Date | null;
  token_expires_at: Date | null;
  /** ของ token ปัจจุบัน คลาดได้ 5 นาที */
  last_used_at: Date | null;
};
/** ตัวตนที่ได้จาก token เท่านั้น */
export type AgentIdentity = { orgId: string; projectId: string; agentId: string };

type Caller = OrgContext & { hash: Buffer };

export async function listAgents(
  { client, hash, orgId }: Caller,
  projectId: string,
): Promise<Agent[]> {
  type Row = { [Field in keyof Agent]: Agent[Field] extends string ? string : string | null };
  const { agents } = await call<{ result: "ok"; agents: Row[] }>(
    client,
    "SELECT * FROM public.list_agents($1, $2, $3)",
    [hash, orgId, projectId],
    ["ok"],
  );
  const toDate = (at: string | null) => at && new Date(at);
  return agents.map((agent) => ({
    id: agent.id,
    name: agent.name,
    token_created_at: toDate(agent.token_created_at) || null,
    token_expires_at: toDate(agent.token_expires_at) || null,
    last_used_at: toDate(agent.last_used_at) || null,
  }));
}

export type CreateAgentResult =
  { result: "created"; id: string; expiresAt: Date } | { result: "name_taken" | "limit" };

export async function createAgent(
  caller: Caller,
  projectId: string,
  { name, tokenHash, limit }: { name: string; tokenHash: Buffer; limit: number },
): Promise<CreateAgentResult> {
  await limitLockWait(caller);
  const row = await call<{
    result: CreateAgentResult["result"];
    agent_id: string;
    token_expires_at: Date;
  }>(
    caller.client,
    "SELECT * FROM public.create_agent($1, $2, $3, $4, $5, $6)",
    [caller.hash, caller.orgId, projectId, name, tokenHash, limit],
    ["created", "name_taken", "limit"],
  );
  if (row.result !== "created") return { result: row.result };
  return { result: row.result, id: row.agent_id, expiresAt: row.token_expires_at };
}

/** token เดิมใช้ไม่ได้ตั้งแต่คำขอถัดไป */
export async function replaceAgentToken(
  caller: Caller,
  projectId: string,
  agentId: string,
  tokenHash: Buffer,
): Promise<{ name: string; expiresAt: Date }> {
  await limitLockWait(caller);
  const row = await call<{ result: "replaced"; agent_name: string; token_expires_at: Date }>(
    caller.client,
    "SELECT * FROM public.replace_agent_token($1, $2, $3, $4, $5)",
    [caller.hash, caller.orgId, projectId, agentId, tokenHash],
    ["replaced"],
  );
  return { name: row.agent_name, expiresAt: row.token_expires_at };
}

export async function removeAgent(
  caller: Caller,
  projectId: string,
  agentId: string,
): Promise<void> {
  await limitLockWait(caller);
  await call<{ result: "removed" }>(
    caller.client,
    "SELECT * FROM public.remove_agent($1, $2, $3, $4)",
    [caller.hash, caller.orgId, projectId, agentId],
    ["removed"],
  );
}

/** ต้องเรียกทุกคำขอและห้ามจำผล การยกเลิก token จึงมีผลทันที */
export async function authenticateAgent(
  pool: pg.Pool,
  tokenHash: Buffer,
): Promise<AgentIdentity | null> {
  const { rows } = await inTransaction(pool, (client) =>
    client.query<AgentIdentity>(
      `SELECT org_id AS "orgId", project_id AS "projectId", agent_id AS "agentId"
       FROM public.authenticate_agent($1)`,
      [tokenHash],
    ),
  );
  return rows[0] ?? null;
}
