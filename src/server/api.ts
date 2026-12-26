import { Hono } from "hono";
import type pg from "pg";
import { endSession, listMemberships } from "../db/accounts.ts";
import { createOrgBlock } from "../domain/organizations.ts";
import { Google } from "./auth/google.ts";
import { googleRoutes } from "./auth/routes.ts";
import { clearSessionCookie, requireSession } from "./auth/session.ts";
import type { Config } from "./config.ts";
import { ApiError } from "./errors.ts";
import { inviteRoutes } from "./invites.ts";
import { orgRoutes } from "./orgs.ts";
import { RateLimiter } from "./rate-limit.ts";
import type { AppEnv } from "./types.ts";

const AUTH_REQUESTS_PER_IP = 20;

export function createApi({ config, pool }: { config: Config; pool: pg.Pool }) {
  const api = new Hono<AppEnv>();
  const { appUrl } = config;
  const redirectUri = new URL("/api/v1/auth/google/callback", appUrl).href;
  const google = new Google(config.google, redirectUri);

  const authPerIp = new RateLimiter(AUTH_REQUESTS_PER_IP);
  api.use("/auth/google/*", async (c, next) => {
    // รูปหรือ iframe ในเว็บอื่นเปิดเส้นทางนี้ไม่ได้ จึงใช้โควตาของผู้ใช้จนหมดไม่ได้
    const destination = c.req.header("Sec-Fetch-Dest");
    if (destination && destination !== "document") {
      throw new ApiError("FORBIDDEN", "ต้องเปิดเป็นหน้าเว็บ");
    }
    authPerIp.consume(c, c.get("clientIp"));
    await next();
  });
  api.route("/auth/google", googleRoutes({ pool, google, appUrl }));

  // ทุก endpoint ที่เพิ่มหลังบรรทัดนี้ต้องล็อกอินก่อนเสมอ
  api.use(requireSession(pool));
  api.use(async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });

  api.post("/auth/sign-out", async (c) => {
    await endSession(pool, c.get("session").hash);
    clearSessionCookie(c);
    return c.body(null, 204);
  });

  api.get("/me", async (c) => {
    const { hash, user } = c.get("session");
    return c.json({
      user: { id: user.id, name: user.name, email: user.email },
      orgs: await listMemberships(pool, hash),
      create_org_blocked_by: createOrgBlock(user, config.allowedOwnerEmails),
    });
  });

  api.route("/orgs", orgRoutes({ config, pool }));
  api.route("/invites", inviteRoutes({ pool }));

  return api;
}
