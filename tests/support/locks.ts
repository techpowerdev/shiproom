import type pg from "pg";
import { expect } from "vitest";

type WaitForQueue = (count: number) => Promise<void>;

/**
 * ถือล็อกของโปรเจกต์ไว้ระหว่าง work เหมือนมีคำสั่งอื่นที่ยังไม่จบ
 * waitForQueue รอจนมีคำสั่งครบจำนวนที่รอล็อกนี้ รวมที่รอต่อกันเป็นทอด ไม่นับของไฟล์เทสต์อื่น
 */
export async function whileLocked<T>(
  db: pg.Pool,
  projectId: string,
  work: (waitForQueue: WaitForQueue) => Promise<T>,
): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT 1 FROM projects WHERE id = $1 FOR UPDATE", [projectId]);
    const { rows } = await client.query("SELECT pg_backend_pid() AS pid");
    return await work((count) => waitForQueue(db, rows[0].pid, count));
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

async function waitForQueue(db: pg.Pool, holder: number, count: number): Promise<void> {
  await expect
    .poll(async () => {
      const { rows } = await db.query(
        `WITH RECURSIVE queue (pid) AS (
           SELECT $1::integer
           UNION
           SELECT waiting.pid
           FROM (SELECT DISTINCT pid FROM pg_locks WHERE NOT granted) waiting
             JOIN queue ON queue.pid = ANY (pg_blocking_pids(waiting.pid))
         )
         SELECT count(*)::integer - 1 AS waiting FROM queue`,
        [holder],
      );
      return rows[0].waiting;
    })
    .toBeGreaterThanOrEqual(count);
}
