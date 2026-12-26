import type { MiddlewareHandler } from "hono";
import { ApiError } from "./errors.ts";
import type { AppEnv } from "./types.ts";

const SAFE_METHODS = ["GET", "HEAD", "OPTIONS"];
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  c.header("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  c.header("Referrer-Policy", "same-origin");
  c.header("X-Content-Type-Options", "nosniff");
};

/** เว็บอื่นสั่งงานแทนผู้ใช้ไม่ได้ เพราะเบราว์เซอร์เขียน Origin เองและหน้าเว็บปลอมไม่ได้ */
export function rejectCrossSite(appUrl: URL): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!SAFE_METHODS.includes(c.req.method)) {
      if (c.req.header("Origin") !== appUrl.origin) {
        throw new ApiError("FORBIDDEN", "คำสั่งนี้ต้องส่งจากหน้าเว็บของ ShipRoom");
      }
      const type = c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase();
      const hasBody = Number(c.req.header("Content-Length") ?? 0) > 0;
      const isChunked = c.req.header("Transfer-Encoding") !== undefined;
      if ((type || hasBody || isChunked) && type !== "application/json") {
        throw new ApiError("VALIDATION_FAILED", "ข้อมูลต้องเป็น application/json");
      }
    }
    await next();
  };
}
