import type { Card } from "./api.ts";

/** ค่าพิเศษของตัวกรองผู้รับผิดชอบ นอกนั้นคือ id ของสมาชิก */
export const ANYONE = "";
export const NOBODY = "nobody";

export type CardFilter = { text: string; assignee: string };
export const NO_FILTER: CardFilter = { text: "", assignee: ANYONE };

const normalize = (text: string) => text.trim().normalize("NFC").toLowerCase();

export const isFiltering = ({ text, assignee }: CardFilter) =>
  normalize(text) !== "" || assignee !== ANYONE;

/** ค้นด้วยรหัสเต็ม เช่น CAFE-7 หรือส่วนหนึ่งของชื่อ */
export function filterCards(cards: Card[], filter: CardFilter, projectKey: string): Card[] {
  const text = normalize(filter.text);
  return cards.filter(({ number, title, assignee_id }) => {
    if (filter.assignee === NOBODY && assignee_id !== null) return false;
    const isPerson = filter.assignee !== ANYONE && filter.assignee !== NOBODY;
    if (isPerson && assignee_id !== filter.assignee) return false;
    return normalize(title).includes(text) || normalize(`${projectKey}-${number}`) === text;
  });
}
