import pg from "pg";

// ปล่อยการเชื่อมต่อที่ว่างเร็ว เพื่อให้ฐานข้อมูลหลับได้ (ADR-0004)
const IDLE_TIMEOUT_MS = 30_000;
const CONNECT_TIMEOUT_MS = 15_000;

export function createPool(databaseUrl: string): pg.Pool {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
  // การเชื่อมต่อที่ว่างหลุดเมื่อฐานข้อมูลหลับ ถ้าไม่รับ event นี้ทั้งเซิร์ฟเวอร์จะล้ม
  pool.on("error", (error) => {
    console.error(JSON.stringify({ level: "warn", event: "db_idle_error", error: error.message }));
  });
  return pool;
}

/** รัน work ใน transaction เดียว ถ้าพลาดจะยกเลิกทั้งหมด */
export async function inTransaction<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await begin(pool).catch(() => begin(pool));
  let failure: Error | undefined;
  try {
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch((rollbackError: Error) => {
      failure = rollbackError;
    });
    throw error;
  } finally {
    // ถ้ายกเลิกไม่สำเร็จ ห้ามนำการเชื่อมต่อนี้กลับมาใช้
    client.release(failure);
  }
}

// ลองใหม่ได้ปลอดภัย เพราะยังไม่มีคำสั่งใดทำงาน
async function begin(pool: pg.Pool): Promise<pg.PoolClient> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    return client;
  } catch (error) {
    client.release(error as Error);
    throw error;
  }
}
