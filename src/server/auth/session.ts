import { createHash, randomBytes } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { CookieOptions } from "hono/utils/cookie";
import type pg from "pg";
import { findSessionUser, type SessionUser } from "../../db/accounts.ts";
import { ApiError } from "../errors.ts";
import { RateLimiter } from "../rate-limit.ts";
import type { AppEnv } from "../types.ts";

const COOKIE = "__Host-session";
const MAX_AGE_SECONDS = 90 * 24 * 60 * 60;
const TOKEN = /^[\w-]{43}$/;
const REQUESTS_PER_MINUTE = 300;
const INVALID_SESSIONS_PER_IP = 60;

export const HOST_COOKIE = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "Lax",
} as const satisfies CookieOptions;

const hashToken = (token: string) => createHash("sha256").update(token).digest();

export function newSessionToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function readSessionHash(c: Context): Buffer | null {
  const token = getCookie(c, COOKIE);
  return token && TOKEN.test(token) ? hashToken(token) : null;
}

// อายุจริงตัดสินจากฐานข้อมูล คุกกี้จึงตั้งไว้เท่าเพดาน
export function setSessionCookie(c: Context, token: string): void {
  setCookie(c, COOKIE, token, { ...HOST_COOKIE, maxAge: MAX_AGE_SECONDS });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, COOKIE, HOST_COOKIE);
}

export function requireSession(pool: pg.Pool): MiddlewareHandler<AppEnv> {
  const perSessionOrUser = new RateLimiter(REQUESTS_PER_MINUTE);
  const invalidPerIp = new RateLimiter(INVALID_SESSIONS_PER_IP);

  return async (c, next) => {
    // นับก่อนเรียกฐานข้อมูลเสมอ คำขอที่ส่งมาพร้อมกันจึงไม่ทะลุโควตา
    const refund = invalidPerIp.consume(c, c.get("clientIp"));
    const hash = readSessionHash(c);
    if (!hash) {
      refund();
      throw unauthenticated();
    }
    let user: SessionUser | null;
    try {
      perSessionOrUser.consume(c, hash.toString("hex"));
      user = await findSessionUser(pool, hash);
    } catch (error) {
      refund();
      throw error;
    }
    // ไม่ลบคุกกี้ที่นี่ เพราะคำตอบที่มาช้าอาจลบคุกกี้ใหม่ที่เพิ่งได้จากการล็อกอิน
    if (!user) throw unauthenticated();
    refund();

    // คนหนึ่งมีได้หลาย session จึงนับรวมต่อคนอีกชั้น
    perSessionOrUser.consume(c, user.id);
    c.set("session", { hash, user });
    await next();
  };
}

const unauthenticated = () => new ApiError("UNAUTHENTICATED", "ยังไม่ได้เข้าสู่ระบบ");
