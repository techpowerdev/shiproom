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
  // การเชื่อมต่อหลุดได้ทุกเมื่อ เช่น ตอนฐานข้อมูลหลับ ถ้าไม่มีใครรับ event นี้ทั้งเซิร์ฟเวอร์จะล้ม
  // pool รับให้เฉพาะตอนที่ว่าง จึงต้องรับที่ตัวการเชื่อมต่อด้วยสำหรับตอนที่ถูกยืมไปใช้
  pool.on("error", () => {});
  pool.on("connect", (client) => {
    client.on("error", (error) => {
      console.error(JSON.stringify({ level: "warn", event: "db_lost", error: error.message }));
    });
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
    // ถ้า work กลืนข้อผิดพลาดไว้ Postgres จะตอบ COMMIT ด้วยการยกเลิกโดยไม่แจ้ง
    const { command } = await client.query("COMMIT");
    if (command !== "COMMIT") throw new Error("ข้อมูลไม่ถูกบันทึก เพราะมีคำสั่งที่ผิดพลาดก่อนหน้า");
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
