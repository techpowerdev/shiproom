import { Hono } from "hono";
import type pg from "pg";
import {
  AccessDeniedError,
  cancelInvite,
  createInvite,
  listInvites,
  listMembers,
} from "../db/invites.ts";
import { MemberIsOwnerError, removeMember } from "../db/member-removal.ts";
import { isUuid, type OrgContext, withOrg } from "../db/with-org.ts";
import { inviteUrl, MAX_PENDING_INVITES, parseInviteEmail } from "../domain/invites.ts";
import { readField } from "./body.ts";
import type { Config } from "./config.ts";
import { ApiError } from "./errors.ts";
import { newToken } from "./tokens.ts";
import type { AppEnv } from "./types.ts";

/** สมาชิกและคำเชิญขององค์กรหนึ่ง ต่อจาก /orgs */
export function memberRoutes({ config, pool }: { config: Config; pool: pg.Pool }) {
  const routes = new Hono<AppEnv>();

  routes.get("/:org/members", async (c) => {
    const { hash, user } = c.get("session");
    const members = await withOrg(pool, c.req.param("org"), user.id, (context) =>
      listMembers({ ...context, hash }),
    );
    return c.json({ members });
  });

  routes.delete("/:org/members/:user", async (c) => {
    const { hash, user } = c.get("session");
    const targetId = c.req.param("user").toLowerCase();
    await withOrg(pool, c.req.param("org"), user.id, (context) => {
      if (targetId !== user.id) requireOwner(context);
      return removeMember({ ...context, hash, actorName: user.name }, requireId(targetId));
    }).catch((error: unknown) => {
      if (!(error instanceof MemberIsOwnerError)) throw error;
      throw new ApiError("CONFLICT", "เจ้าขององค์กรออกไม่ได้", [{ reason: "is_owner" }]);
    });
    return c.body(null, 204);
  });

  routes.get("/:org/invites", async (c) => {
    const { hash, user } = c.get("session");
    const invites = await withOrg(pool, c.req.param("org"), user.id, (context) => {
      requireOwner(context);
      return listInvites({ ...context, hash });
    });
    return c.json({ invites });
  });

  routes.post("/:org/invites", async (c) => {
    const { hash, user } = c.get("session");
    // อ่านก่อนเปิด transaction เพื่อไม่ให้ผู้ส่งที่ช้าถือการเชื่อมต่อฐานข้อมูลไว้
    const email = parseInviteEmail(await readField(c, "email"));
    const { token, hash: tokenHash } = newToken();
    const outcome = await withOrg(pool, c.req.param("org"), user.id, (context) => {
      requireOwner(context);
      if (!email) throw new ApiError("VALIDATION_FAILED", "ใส่อีเมลให้ถูกต้อง");
      return createInvite({ ...context, hash }, { email, tokenHash, limit: MAX_PENDING_INVITES });
    });
    switch (outcome.result) {
      case "created":
        return c.json({ invite: outcome.invite, url: inviteUrl(config.appUrl, token) }, 201);
      case "already_member":
        throw new ApiError("CONFLICT", "อีเมลนี้เป็นสมาชิกอยู่แล้ว", [{ reason: outcome.result }]);
      case "limit":
        throw new ApiError("CONFLICT", `มีคำเชิญที่รออยู่ครบ ${MAX_PENDING_INVITES} ใบแล้ว`, [
          { reason: outcome.result },
        ]);
    }
  });

  routes.delete("/:org/invites/:invite", async (c) => {
    const { hash, user } = c.get("session");
    await withOrg(pool, c.req.param("org"), user.id, (context) => {
      requireOwner(context);
      return cancelInvite({ ...context, hash }, requireId(c.req.param("invite")));
    });
    return c.body(null, 204);
  });

  return routes;
}

// ฐานข้อมูลตรวจซ้ำเฉพาะสมาชิกและคำเชิญ ส่วนโปรเจกต์มีด่านนี้ด่านเดียว ห้ามเอาออก
// ตรวจที่นี่ก่อนเพื่อไม่ให้สมาชิกรู้ว่ารหัสหรืออีเมลที่ลองนั้นใช้ได้หรือไม่
export function requireOwner({ role }: OrgContext): void {
  if (role !== "owner") throw new AccessDeniedError("forbidden");
}

function requireId(id: string): string {
  if (!isUuid(id)) throw new AccessDeniedError("not_found");
  return id;
}
