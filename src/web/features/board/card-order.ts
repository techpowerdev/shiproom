import type { CardStatus } from "../../../domain/cards.ts";
import type { Card } from "./api.ts";

/** before คือการ์ดที่จะอยู่ถัดไป null คือท้ายช่อง ช่องเสร็จเรียงตามเวลาจึงไม่มี */
export type DropTarget = { status: CardStatus; before?: number | null };

/** ลำดับใหม่เมื่อวางการ์ด ใช้แสดงผลก่อนเซิร์ฟเวอร์ตอบ */
export function placeCard(cards: Card[], number: number, target: DropTarget): Card[] {
  const card = cards.find((candidate) => candidate.number === number);
  // เพิ่งถูกลบไป
  if (!card) return cards;
  const others = cards.filter((candidate) => candidate !== card);
  const moved = { ...card, status: target.status };
  // ใบที่เพิ่งเสร็จอยู่บนสุดของช่องเสร็จ
  if (target.status === "done") return [moved, ...others];
  const index = others.findIndex((candidate) => candidate.number === target.before);
  return index === -1 ? [...others, moved] : others.toSpliced(index, 0, moved);
}

/** อยู่ตรงนั้นอยู่แล้ว จึงไม่ต้องสั่ง */
export function isSamePlace(cards: Card[], number: number, target: DropTarget): boolean {
  const column = cards.filter(({ status }) => status === target.status);
  const index = column.findIndex((card) => card.number === number);
  if (index === -1) return false;
  return target.status === "done" || (column[index + 1]?.number ?? null) === target.before;
}
