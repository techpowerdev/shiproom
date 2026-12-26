import type { Context } from "hono";
import { afterEach, expect, test, vi } from "vitest";
import { RateLimiter } from "../../src/server/rate-limit.ts";

const context = { header: () => {} } as unknown as Context;

afterEach(() => vi.useRealTimers());

test("คืนโควตาหลังขึ้นนาทีใหม่ ไม่ทำให้นาทีใหม่ได้โควตาเกิน", () => {
  vi.useFakeTimers();
  const limiter = new RateLimiter(1);
  const refund = limiter.consume(context, "a");
  vi.advanceTimersByTime(60_000);
  limiter.consume(context, "a");
  refund();
  expect(() => limiter.consume(context, "a")).toThrow();
});
