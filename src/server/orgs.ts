import { type Context, Hono } from "hono";
import type pg from "pg";
import { createOrganization } from "../db/accounts.ts";
import { withOrg } from "../db/with-org.ts";
import { createOrgBlock, MAX_CREATED_ORGS, parseOrgName } from "../domain/organizations.ts";
import type { Config } from "./config.ts";
import { ApiError } from "./errors.ts";
import type { AppEnv } from "./types.ts";

const CREATE_KEY = /^[\x21-\x7e]{1,100}$/;

export function orgRoutes({ config, pool }: { config: Config; pool: pg.Pool }) {
  const routes = new Hono<AppEnv>();

  routes.post("/", async (c) => {
    const { hash, user } = c.get("session");
    // ไม่ตรวจเพดานที่นี่ เพราะคำขอซ้ำขององค์กรที่ห้าต้องได้ผลเดิม ฐานข้อมูลตรวจให้หลังหาคีย์เดิมแล้ว
    if (createOrgBlock(user, config.allowedOwnerEmails) === "not_allowed") {
      throw new ApiError("FORBIDDEN", "บัญชีนี้ยังไม่ได้รับอนุญาตให้สร้างองค์กร");
    }
    const createKey = c.req.header("Idempotency-Key") ?? "";
    if (!CREATE_KEY.test(createKey)) {
      throw new ApiError("VALIDATION_FAILED", "ต้องมี Idempotency-Key ไม่เกิน 100 ตัวอักษร");
    }
    const name = parseOrgName(await readField(c, "name"));
    if (!name) throw new ApiError("VALIDATION_FAILED", "ใส่ชื่อองค์กร 1–80 ตัวอักษร");

    const outcome = await createOrganization(pool, hash, {
      createKey,
      name,
      limit: MAX_CREATED_ORGS,
    });
    if (!outcome) throw new ApiError("UNAUTHENTICATED", "ยังไม่ได้เข้าสู่ระบบ");
    switch (outcome.result) {
      case "created":
        return c.json({ org: outcome.org }, 201);
      case "existing":
        return c.json({ org: outcome.org });
      case "limit":
        throw new ApiError("FORBIDDEN", `สร้างองค์กรครบ ${MAX_CREATED_ORGS} องค์กรแล้ว`);
      case "name_conflict":
        throw new ApiError("CONFLICT", `องค์กร ${outcome.org.name} สร้างแล้ว`, [{ org: outcome.org }]);
    }
  });

  routes.get("/:org", async (c) => {
    const { user } = c.get("session");
    const org = await withOrg(pool, c.req.param("org"), user.id, async (context) => {
      const { rows } = await context.client.query(
        "SELECT id, name, time_zone FROM public.organizations WHERE id = $1",
        [context.orgId],
      );
      return { ...rows[0], role: context.role };
    });
    c.header("Cache-Control", "no-store");
    return c.json(org);
  });

  return routes;
}

async function readField(c: Context, field: string): Promise<unknown> {
  const body: unknown = await c.req.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) return null;
    throw error;
  });
  return body && typeof body === "object" ? (body as Record<string, unknown>)[field] : undefined;
}
