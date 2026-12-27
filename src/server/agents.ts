import { Hono } from "hono";
import type pg from "pg";
import { createAgent, listAgents, removeAgent, replaceAgentToken } from "../db/agents.ts";
import { AccessDeniedError } from "../db/invites.ts";
import { getProject } from "../db/projects.ts";
import { isUuid, withOrg } from "../db/with-org.ts";
import { MAX_AGENT_NAME_LENGTH, MAX_AGENTS_PER_PROJECT, parseAgentName } from "../domain/agents.ts";
import { readField } from "./body.ts";
import { ApiError } from "./errors.ts";
import { requireProjectId } from "./in-project.ts";
import { requireOwner } from "./members.ts";
import { newAgentToken } from "./tokens.ts";
import type { AppEnv } from "./types.ts";

/** agent ของโปรเจกต์หนึ่ง ต่อจาก /orgs */
export function agentRoutes({ pool }: { pool: pg.Pool }) {
  const routes = new Hono<AppEnv>();

  routes.get("/:org/projects/:project/agents", async (c) => {
    const { hash, user } = c.get("session");
    const agents = await withOrg(pool, c.req.param("org"), user.id, (context) =>
      listAgents({ ...context, hash }, requireProjectId(c.req.param("project"))),
    );
    return c.json({ agents });
  });

  routes.post("/:org/projects/:project/agents", async (c) => {
    const { hash, user } = c.get("session");
    // อ่านก่อนเปิด transaction เพื่อไม่ให้ผู้ส่งที่ช้าถือการเชื่อมต่อฐานข้อมูลไว้
    const name = parseAgentName(await readField(c, "name"));
    const { token, hash: tokenHash } = newAgentToken();
    const outcome = await withOrg(pool, c.req.param("org"), user.id, async (context) => {
      requireOwner(context);
      const { id } = await getProject(context, requireProjectId(c.req.param("project")));
      if (!name) {
        throw new ApiError(
          "VALIDATION_FAILED",
          `ใส่ชื่อ agent 1–${MAX_AGENT_NAME_LENGTH} ตัวอักษรในบรรทัดเดียว และไม่มีอักขระพิเศษที่มองไม่เห็น`,
          [{ field: "name" }],
        );
      }
      const limit = MAX_AGENTS_PER_PROJECT;
      const created = await createAgent({ ...context, hash }, id, { name, tokenHash, limit });
      return { ...created, name };
    });
    switch (outcome.result) {
      case "created": {
        const agent = { id: outcome.id, name: outcome.name };
        return c.json({ agent, token, expires_at: outcome.expiresAt }, 201);
      }
      case "name_taken":
        throw new ApiError(
          "CONFLICT",
          "มี agent ชื่อนี้แล้ว ถ้าไม่ได้คัดลอก token ไว้ ให้ออก token ใหม่ของตัวเดิม",
          [{ reason: outcome.result }],
        );
      case "limit":
        throw new ApiError(
          "CONFLICT",
          `มี agent ครบ ${MAX_AGENTS_PER_PROJECT} ตัวแล้ว เอาตัวที่ไม่ใช้ออกก่อน`,
          [{ reason: outcome.result }],
        );
    }
  });

  routes.post("/:org/projects/:project/agents/:agent/token", async (c) => {
    const { hash, user } = c.get("session");
    const { token, hash: tokenHash } = newAgentToken();
    const agentId = c.req.param("agent");
    const { name, expiresAt } = await withOrg(pool, c.req.param("org"), user.id, (context) => {
      requireOwner(context);
      const projectId = requireProjectId(c.req.param("project"));
      return replaceAgentToken({ ...context, hash }, projectId, requireAgentId(agentId), tokenHash);
    });
    return c.json({ agent: { id: agentId.toLowerCase(), name }, token, expires_at: expiresAt });
  });

  routes.delete("/:org/projects/:project/agents/:agent", async (c) => {
    const { hash, user } = c.get("session");
    await withOrg(pool, c.req.param("org"), user.id, (context) => {
      requireOwner(context);
      const projectId = requireProjectId(c.req.param("project"));
      return removeAgent({ ...context, hash }, projectId, requireAgentId(c.req.param("agent")));
    });
    return c.body(null, 204);
  });

  return routes;
}

function requireAgentId(id: string): string {
  if (!isUuid(id)) throw new AccessDeniedError("not_found");
  return id;
}
