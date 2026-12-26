import type { Context } from "hono";
import { ApiError } from "./errors.ts";

const WINDOW_MS = 60_000;

/** นับในหน่วยความจำ ใช้ได้เพราะมีเซิร์ฟเวอร์ตัวเดียว */
export class RateLimiter {
  readonly #limit: number;
  #counts = new Map<string, number>();
  #windowStart = 0;

  constructor(limitPerMinute: number) {
    this.#limit = limitPerMinute;
  }

  /**
   * นับหนึ่งครั้ง หรือปฏิเสธถ้าครบโควตาแล้ว ต้องเรียกก่อนงานที่ต้องการปกป้อง
   * ถ้ารู้ทีหลังว่าไม่ควรนับ ให้เรียกฟังก์ชันที่คืนมาเพื่อคืนโควตา
   */
  consume(c: Context, key: string): () => void {
    this.#roll();
    const counts = this.#counts;
    const used = counts.get(key) ?? 0;
    if (used >= this.#limit) this.#reject(c);
    counts.set(key, used + 1);
    // คืนเข้าตารางของนาทีที่นับไว้ ถ้าขึ้นนาทีใหม่แล้วจึงไม่มีผล
    return () => counts.set(key, (counts.get(key) ?? 1) - 1);
  }

  #reject(c: Context): never {
    const waitMs = this.#windowStart + WINDOW_MS - Date.now();
    c.header("Retry-After", String(Math.max(1, Math.ceil(waitMs / 1000))));
    throw new ApiError("RATE_LIMITED", "เรียกถี่เกินไป รอสักครู่แล้วลองใหม่");
  }

  // ทุก key ใช้ช่วงเวลาเดียวกัน จึงล้างทั้งหมดพร้อมกันได้ ไม่มีของเก่าค้างในหน่วยความจำ
  #roll(): void {
    if (Date.now() - this.#windowStart < WINDOW_MS) return;
    this.#windowStart = Date.now();
    this.#counts = new Map();
  }
}
