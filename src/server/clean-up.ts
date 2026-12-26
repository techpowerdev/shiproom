import type pg from "pg";
import { cleanUpAccounts } from "../db/accounts.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** ลบ session ที่หมดอายุและบัญชีที่ไม่ใช้แล้ว ตอนเริ่มและทุกวันระหว่างที่เซิร์ฟเวอร์ตื่น */
export function startCleanUp(pool: pg.Pool): void {
  const run = () =>
    cleanUpAccounts(pool).catch((error: Error) => {
      // ไม่หยุดเซิร์ฟเวอร์ เพราะลบช้าไปหนึ่งวันไม่กระทบใคร
      console.error(JSON.stringify({ level: "error", event: "clean_up", error: error.message }));
    });
  void run();
  setInterval(run, DAY_MS).unref();
}
