import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "./types.ts";

const STATUS = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RULE_REJECTED: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  BUSY: 503,
} as const;
type ErrorCode = keyof typeof STATUS;

export class ApiError extends HTTPException {
  readonly code: ErrorCode;
  readonly details: unknown[] | undefined;

  constructor(code: ErrorCode, message: string, details?: unknown[]) {
    super(STATUS[code], { message });
    this.code = code;
    this.details = details;
  }
}

export function errorResponse(
  c: Context<AppEnv>,
  code: ErrorCode,
  message: string,
  details?: unknown[],
) {
  return c.json(
    { error: { code, message, details, request_id: c.get("requestId") } },
    STATUS[code],
  );
}
