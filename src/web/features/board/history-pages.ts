import type { HistoryPage } from "./api.ts";

/**
 * ต่อรายการใหม่ไว้ด้านบนของที่แสดงอยู่ ทำได้เพราะประวัติไม่ถูกแก้หรือลบ
 * ถ้าไม่ซ้อนกันเลยแปลว่ามีช่วงขาด จึงเริ่มจากหน้าแรกใหม่
 */
export function addNewest(shown: HistoryPage | undefined, newest: HistoryPage): HistoryPage {
  if (!shown) return newest;
  const known = new Set(shown.events.map(({ id }) => id));
  const added = newest.events.filter(({ id }) => !known.has(id));
  if (added.length === newest.events.length) return newest;
  return { events: [...added, ...shown.events], next_cursor: shown.next_cursor };
}

/** ต่อหน้าถัดไปที่อ่านจาก cursor หรือทิ้ง ถ้ารายการถูกแทนไปแล้วระหว่างรอ */
export function addOlder(shown: HistoryPage, cursor: string, older: HistoryPage): HistoryPage {
  if (shown.next_cursor !== cursor) return shown;
  return { events: [...shown.events, ...older.events], next_cursor: older.next_cursor };
}
