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

  /** ปฏิเสธถ้าครบโควตาแล้ว ไม่อย่างนั้นนับหนึ่งครั้ง */
  consume(c: Context, key: string): void {
    this.rejectIfFull(c, key);
    this.count(key);
  }

  count(key: string): void {
    this.#roll();
    this.#counts.set(key, (this.#counts.get(key) ?? 0) + 1);
  }

  rejectIfFull(c: Context, key: string): void {
    this.#roll();
    if ((this.#counts.get(key) ?? 0) < this.#limit) return;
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
