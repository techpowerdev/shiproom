import type pg from "pg";
import { newAgentToken } from "../../src/server/tokens.ts";
import type { TestUser } from "./accounts.ts";

export type TestAgent = { id: string; name: string; token: string; hash: Buffer };

/** เพิ่ม agent ผ่านฐานข้อมูลตรง */
export async function newAgent(
  db: pg.Pool,
  owner: Pick<TestUser, "hash">,
  orgId: string,
  projectId: string,
  name = "agent ทดสอบ",
): Promise<TestAgent> {
  const { token, hash } = newAgentToken();
  const { rows } = await db.query("SELECT * FROM create_agent($1, $2, $3, $4, $5, 1000)", [
    owner.hash,
    orgId,
    projectId,
    name,
    hash,
  ]);
  if (rows[0].result !== "created") throw new Error(`เพิ่ม agent ไม่สำเร็จ: ${rows[0].result}`);
  return { id: rows[0].agent_id, name, token, hash };
}

export const DISCOVER = {
  jsonrpc: "2.0",
  id: 1,
  method: "server/discover",
  params: {
    _meta: {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": {},
    },
  },
};

/** header ที่โปรแกรมต่อ MCP ส่ง */
export function mcpHeaders(token?: string, method = "server/discover"): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": method,
    ...(token !== undefined && { Authorization: `Bearer ${token}` }),
  };
}
