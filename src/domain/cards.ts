import { isBlank, parseLine, parseText, toSafeLine } from "./text.ts";

export const CARD_STATUSES = ["todo", "in_progress", "review", "done"] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];
export type CardType = "build" | "qa" | "general";

/** การ์ด QA เกิดจากการผูกคู่กับงานสร้างเท่านั้น จึงสร้างตรงๆ ไม่ได้ */
export const CREATABLE_CARD_TYPES = ["build", "general"] as const;
export type CreatableCardType = (typeof CREATABLE_CARD_TYPES)[number];

export const MAX_OPEN_CARDS = 1000;
export const MAX_CARDS_PER_COMMAND = 200;
export const MAX_SUBTASKS_PER_CARD = 100;
export const MAX_SUBTASKS_PER_COMMAND = 50;
export const RESTORE_DAYS = 30;

const MAX_TITLE_LENGTH = 200;
const MAX_DETAIL_LENGTH = 10_000;
const MAX_SUBTASK_LENGTH = 200;

export const parseCardTitle = (raw: unknown) => parseLine(raw, MAX_TITLE_LENGTH);

const QA_TITLE_PREFIX = "ตรวจ: ";

/** ชื่อเริ่มต้นของการ์ด QA จากชื่องานสร้างตอนนั้น ตัดให้ไม่เกินความยาวที่เก็บได้ */
export function qaCardTitle(buildTitle: string): string {
  const cut = [...`${QA_TITLE_PREFIX}${buildTitle}`].slice(0, MAX_TITLE_LENGTH).join("");
  const title = parseCardTitle(cut);
  if (!title) throw new Error("ตั้งชื่อการ์ด QA จากชื่องานสร้างไม่ได้");
  return title;
}

export const parseCardDetail = (raw: unknown) => parseText(raw, MAX_DETAIL_LENGTH);

export const parseCardStatus = (raw: unknown): CardStatus | null =>
  CARD_STATUSES.find((status) => status === raw) ?? null;

/** ข้อความของงานย่อยตามลำดับ โดยข้ามบรรทัดว่าง หรือ null ถ้ามีข้อที่ใช้ไม่ได้หรือจำนวนไม่ถูก */
export function parseSubtaskTitles(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const titles = raw
    .filter((line) => typeof line !== "string" || !isBlank(line))
    .map((line) => parseLine(line, MAX_SUBTASK_LENGTH));
  if (titles.length < 1 || titles.length > MAX_SUBTASKS_PER_COMMAND) return null;
  return titles.every((title) => title !== null) ? titles : null;
}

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
