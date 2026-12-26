import { parseLine, toSafeLine } from "./text.ts";

export const CARD_STATUSES = ["todo", "in_progress", "review", "done"] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];
export type CardType = "build" | "qa" | "general";

/** การ์ด QA เกิดจากการผูกคู่กับงานสร้างเท่านั้น จึงสร้างตรงๆ ไม่ได้ */
export const CREATABLE_CARD_TYPES = ["build", "general"] as const;
export type CreatableCardType = (typeof CREATABLE_CARD_TYPES)[number];

export const MAX_OPEN_CARDS = 1000;

const MAX_TITLE_LENGTH = 200;

export const parseCardTitle = (raw: unknown) => parseLine(raw, MAX_TITLE_LENGTH);

export const parseCreatableCardType = (raw: unknown): CreatableCardType | null =>
  CREATABLE_CARD_TYPES.find((type) => type === raw) ?? null;

const MAX_ACTOR_NAME_LENGTH = 200;

/**
 * ชื่อผู้ทำที่เก็บในประวัติ ซึ่งแก้ภายหลังไม่ได้ ชื่อมาจาก Google จึงทำความสะอาดแทนการปฏิเสธ
 * บัญชีที่ไม่มีชื่อใช้อีเมลเป็นชื่อ จึงต้องไม่เก็บตามนั้น
 */
export function actorNameInHistory(name: string): string {
  const safe = toSafeLine(name, MAX_ACTOR_NAME_LENGTH);
  return !safe || safe.includes("@") ? "สมาชิก" : safe;
}
