import type { Context } from "hono";
import { ApiError } from "./errors.ts";

const KEY = /^[\x21-\x7e]{1,100}$/;

export function readIdempotencyKey(c: Context): string {
  const key = c.req.header("Idempotency-Key") ?? "";
  if (!KEY.test(key)) {
    throw new ApiError("VALIDATION_FAILED", "ต้องมี Idempotency-Key ไม่เกิน 100 ตัวอักษร");
  }
  return key;
}
