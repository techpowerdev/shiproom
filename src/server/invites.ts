import { type Context, Hono } from "hono";
import type pg from "pg";
import { AccessDeniedError, acceptInvite, readInvite } from "../db/invites.ts";
import { readField } from "./body.ts";
import { ApiError } from "./errors.ts";
import { readTokenHash } from "./tokens.ts";
import type { AppEnv } from "./types.ts";

/** ฝั่งคนที่ได้รับลิงก์ ใช้ POST ทั้งคู่ เพื่อให้ token อยู่ใน body ไม่อยู่ใน URL */
export function inviteRoutes({ pool }: { pool: pg.Pool }) {
  const routes = new Hono<AppEnv>();

  routes.post("/read", async (c) => {
    const outcome = await readInvite(pool, c.get("session").hash, await requireToken(c));
    if (outcome.result === "wrong_email") throw wrongEmail();
    return c.json({ status: outcome.result, org: outcome.org, invited_by: outcome.invitedBy });
  });

  routes.post("/accept", async (c) => {
    const outcome = await acceptInvite(pool, c.get("session").hash, await requireToken(c));
    if (outcome.result === "wrong_email") throw wrongEmail();
    return c.json({ org: outcome.org });
  });

  return routes;
}

async function requireToken(c: Context<AppEnv>): Promise<Buffer> {
  const hash = readTokenHash(await readField(c, "token"));
  if (!hash) throw new AccessDeniedError("not_found");
  return hash;
}

const wrongEmail = () => new ApiError("FORBIDDEN", "คำเชิญนี้ออกให้อีเมลอื่น");
