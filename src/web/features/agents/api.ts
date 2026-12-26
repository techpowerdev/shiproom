import { orgPath, post, send } from "../../api.ts";

export type Agent = {
  id: string;
  name: string;
  /** ว่างเมื่อไม่มี token เช่น หลังกู้ข้อมูล */
  token_created_at: string | null;
  token_expires_at: string | null;
  last_used_at: string | null;
};
/** token อยู่ในคำตอบนี้ครั้งเดียว ห้ามเก็บนอกหน่วยความจำของหน้า */
export type IssuedToken = {
  agent: Pick<Agent, "id" | "name">;
  token: string;
  expires_at: string;
};

// projectId มาจากเซิร์ฟเวอร์เสมอ ห้ามใช้ค่าจาก URL ของหน้า
const agentsPath = (orgId: string, projectId: string, rest = "") =>
  orgPath(orgId, `projects/${encodeURIComponent(projectId)}/agents${rest}`);

export const getAgents = async (orgId: string, projectId: string) =>
  (await send<{ agents: Agent[] }>(agentsPath(orgId, projectId))).agents;
export const createAgent = (orgId: string, projectId: string, name: string) =>
  post<IssuedToken>(agentsPath(orgId, projectId), { name });
export const replaceToken = (orgId: string, projectId: string, agentId: string) =>
  send<IssuedToken>(agentsPath(orgId, projectId, `/${agentId}/token`), { method: "POST" });
export const removeAgent = (orgId: string, projectId: string, agentId: string) =>
  send<null>(agentsPath(orgId, projectId, `/${agentId}`), { method: "DELETE" });
