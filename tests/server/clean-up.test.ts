import pg from "pg";
import { afterAll, afterEach, expect, inject, test, vi } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { startCleanUp } from "../../src/server/clean-up.ts";
import { signIn } from "../support/accounts.ts";

const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const owner = new pg.Pool({ connectionString: migrateUrl });
afterEach(() => vi.restoreAllMocks());
afterAll(() => Promise.all([pool.end(), owner.end()]));

test("ลบบัญชีที่ไม่ใช้แล้วตอนเริ่ม และเรียกซ้ำวันละครั้ง (AC-18)", async () => {
  const user = await signIn(pool);
  await owner.query("UPDATE sessions SET expires_at = now() WHERE user_id = $1", [user.id]);
  await owner.query("UPDATE users SET last_sign_in_at = now() - interval '31 days' WHERE id = $1", [
    user.id,
  ]);
  const timer = vi.spyOn(globalThis, "setInterval");
  startCleanUp(pool);
  await vi.waitFor(async () => {
    const { rowCount } = await owner.query("SELECT 1 FROM users WHERE id = $1", [user.id]);
    expect(rowCount).toBe(0);
  });
  expect(timer).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 86_400_000);
});

test("ลบไม่สำเร็จไม่ทำให้เซิร์ฟเวอร์ล้ม", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  startCleanUp(createPool("postgres://127.0.0.1:1/none"));
  await vi.waitFor(() => expect(log).toHaveBeenCalledOnce());
});
