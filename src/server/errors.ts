import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "./types.ts";

const STATUS = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  RATE_LIMITED: 429,
  INTERNAL: 500,
} as const;
type ErrorCode = keyof typeof STATUS;

export class ApiError extends HTTPException {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(STATUS[code], { message });
    this.code = code;
  }
}

export function errorResponse(c: Context<AppEnv>, code: ErrorCode, message: string) {
  return c.json({ error: { code, message, request_id: c.get("requestId") } }, STATUS[code]);
}
