import { type Project, post, RequestError, send } from "../../api.ts";
import {
  type BoardMember,
  type Card,
  type CardPage,
  projectPath,
  readFailure,
  readFirstPages,
  type Sprint,
} from "./api.ts";

export type { Sprint };
export type SprintFields = Pick<Sprint, "name" | "goal" | "starts_on" | "ends_on">;
/** sprint_id เป็น null คือ Backlog */
export type BacklogCard = Card & { sprint_id: string | null };
/** ส่วนหนึ่งของหน้า คือ id ของสปรินต์ หรือ BACKLOG */
export type SectionKey = string;
export const BACKLOG: SectionKey = "none";

export type Backlog = {
  project: Project;
  members: BoardMember[];
  /** วันนี้ตามเขตเวลาขององค์กร */
  today: string;
  sprints: (Sprint & { done_total: number })[];
  /** ทุกใบที่ยังไม่เสร็จ และใบที่เสร็จของส่วนที่เปิดดู */
  cards: BacklogCard[];
  /** จำนวนที่เสร็จใน Backlog */
  done_total: number;
  sprint_count: number;
  /** จุดอ่านหน้าถัดไปของใบที่เสร็จ มีเฉพาะส่วนที่เปิดดู */
  doneCursors: ReadonlyMap<SectionKey, string | null>;
};

/** donePages คือจำนวนหน้าของใบที่เสร็จที่ต้องการแสดงในแต่ละส่วน */
export async function getBacklog(
  orgId: string,
  projectId: string,
  donePages: ReadonlyMap<SectionKey, number> = new Map(),
): Promise<Backlog> {
  const backlog = await send<Omit<Backlog, "doneCursors">>(
    projectPath(orgId, projectId, "/backlog"),
  );
  const places = [null, ...backlog.sprints.map(({ id }) => id)];
  const lists = await Promise.all(
    places.map(async (sprint_id) => {
      const key = sprint_id ?? BACKLOG;
      const pages = donePages.get(key);
      const page = pages && (await readDone(orgId, projectId, key, pages));
      return page ? [{ key, sprint_id, ...page }] : [];
    }),
  );
  // การ์ดย้ายระหว่างอ่านแต่ละส่วนได้ จึงอาจเจอใบเดิมอีก
  const cards = new Map(backlog.cards.map((card) => [card.number, card]));
  for (const { sprint_id, cards: done } of lists.flat()) {
    for (const card of done) {
      if (!cards.has(card.number)) cards.set(card.number, { ...card, sprint_id });
    }
  }
  return {
    ...backlog,
    cards: [...cards.values()],
    doneCursors: new Map(lists.flat().map(({ key, next_cursor }) => [key, next_cursor])),
  };
}

async function readDone(
  orgId: string,
  projectId: string,
  key: SectionKey,
  pages: number,
): Promise<CardPage<Card> | undefined> {
  const query = `status=done&sprint=${encodeURIComponent(key)}`;
  try {
    return await readFirstPages<Card>(orgId, projectId, query, pages);
  } catch (failure) {
    // สปรินต์ถูกลบหลังอ่านรายการ ไม่ใช่ว่าเข้าโปรเจกต์ไม่ได้
    if (readFailure(failure).reason === "sprint_not_found") return undefined;
    throw failure;
  }
}

/** คำสั่งทั้งหมดที่ทำกับสปรินต์ของโปรเจกต์หนึ่ง */
export function sprintCommands(orgId: string, projectId: string) {
  const act = <T>(name: string, body: unknown, headers?: Record<string, string>) =>
    post<T>(projectPath(orgId, projectId, `/actions/${name}`), body, headers);
  return {
    create: async (fields: SprintFields, key: string) =>
      (await act<{ sprint: Sprint }>("create_sprint", fields, { "Idempotency-Key": key })).sprint,
    update: async (sprint: string, version: number, fields: SprintFields) =>
      (await act<{ sprint: Sprint }>("update_sprint", { sprint, version, ...fields })).sprint,
    /** starts_on คือวันนี้ตามที่แสดงก่อนยืนยัน */
    start: async (
      sprint: string,
      version: number,
      period: Pick<SprintFields, "starts_on" | "ends_on">,
    ) => (await act<{ sprint: Sprint }>("start_sprint", { sprint, version, ...period })).sprint,
    remove: (sprint: string) => act<null>("delete_sprint", { sprint }),
  };
}

/** วันนี้ตามเซิร์ฟเวอร์ เมื่อวันเปลี่ยนไปก่อนกดเริ่ม */
export function readNewDay(failure: unknown): string | undefined {
  if (!(failure instanceof RequestError)) return undefined;
  const [detail] = failure.details as { reason?: string; today?: string }[];
  return detail?.reason === "day_changed" ? detail.today : undefined;
}

/** สปรินต์ที่เซิร์ฟเวอร์ส่งมากับข้อผิดพลาด เมื่อคนอื่นแก้ไปก่อนหรือคีย์นี้สร้างไปแล้ว */
export function readFailedSprint(failure: unknown): Sprint | undefined {
  if (!(failure instanceof RequestError)) return undefined;
  return (failure.details as { sprint?: Sprint }[])[0]?.sprint;
}
