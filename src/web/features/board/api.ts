import type { CardChange } from "../../../domain/card-events.ts";
import type { CardStatus, CardType, CreatableCardType } from "../../../domain/cards.ts";
import type { SprintStatus } from "../../../domain/sprints.ts";
import { describeError, orgPath, type Project, post, RequestError, send } from "../../api.ts";

export type Card = {
  number: number;
  type: CardType;
  title: string;
  status: CardStatus;
  assignee_id: string | null;
  subtasks: { total: number; done: number };
};
/** ที่อยู่ของการ์ด */
export type SprintRef = { id: string; name: string; status: SprintStatus };
export type Sprint = SprintRef & {
  goal: string;
  /** YYYY-MM-DD */
  starts_on: string;
  ends_on: string;
  version: number;
};
/** สปรินต์ที่กำลังรัน พร้อมจำนวนการ์ดทั้งหมดและที่เสร็จ */
export type RunningSprint = Sprint & { total: number; done: number };
export type Subtask = { id: string; title: string; done: boolean };
export type FullCard = Omit<Card, "subtasks"> & {
  detail: string;
  version: number;
  subtasks: Subtask[];
  /** null คือ Backlog */
  sprint: SprintRef | null;
};
export type DeletedCard = Card & { deleted_at: string; sprint: SprintRef | null };
export type BoardMember = { id: string; name: string };
export type Board = {
  project: Project;
  members: BoardMember[];
  /** วันนี้ตามเขตเวลาขององค์กร */
  today: string;
  /** สปรินต์ที่ยังไม่จบ */
  sprints: SprintRef[];
  /** สปรินต์ที่กำลังรัน ถ้าไม่มี บอร์ดไม่มีการ์ด */
  sprint: RunningSprint | null;
  cards: Card[];
  /** จำนวนทั้งหมดในช่องเสร็จ และจุดอ่านหน้าถัดไปถ้ายังแสดงไม่ครบ */
  done: { total: number; next_cursor: string | null };
};
export type CardPage<T> = { cards: T[]; next_cursor: string | null };

export const STATUS_NAMES: Record<CardStatus, string> = {
  todo: "รอทำ",
  in_progress: "กำลังทำ",
  review: "รอตรวจ",
  done: "เสร็จ",
};
export const TYPE_NAMES: Record<CardType, string> = {
  build: "งานสร้าง",
  qa: "QA",
  general: "ทั่วไป",
};

// projectId มาจากเซิร์ฟเวอร์เสมอ ห้ามใช้ค่าจาก URL ของหน้า
export const projectPath = (orgId: string, projectId: string, rest = "") =>
  orgPath(orgId, `projects/${encodeURIComponent(projectId)}${rest}`);

/** ช่องเสร็จอ่านทีละหน้า donePages คือจำนวนหน้าที่ต้องการแสดง */
export async function getBoard(
  orgId: string,
  projectId: string,
  donePages: number,
): Promise<Board> {
  const board = await send<Board>(projectPath(orgId, projectId));
  if (!board.sprint) return board;
  const more = await readPages<Card>(
    orgId,
    projectId,
    `status=done&sprint=${encodeURIComponent(board.sprint.id)}`,
    donePages - 1,
    board.done.next_cursor,
  );
  // การ์ดย้ายระหว่างอ่านแต่ละหน้าได้ จึงอาจเจอใบเดิมอีก
  const shown = new Set(board.cards.map(({ number }) => number));
  return {
    ...board,
    cards: [...board.cards, ...more.cards.filter(({ number }) => !shown.has(number))],
    done: { ...board.done, next_cursor: more.next_cursor },
  };
}

export const getDeletedCards = (orgId: string, projectId: string, pages: number) =>
  readFirstPages<DeletedCard>(orgId, projectId, "deleted=true", pages);

/** อ่านตั้งแต่หน้าแรกตามจำนวนหน้าที่ต้องการแสดง */
export async function readFirstPages<T extends Card>(
  orgId: string,
  projectId: string,
  query: string,
  pages: number,
): Promise<CardPage<T>> {
  const first = await readPage<T>(orgId, projectId, query);
  const more = await readPages<T>(orgId, projectId, query, pages - 1, first.next_cursor);
  return { cards: [...first.cards, ...more.cards], next_cursor: more.next_cursor };
}

const readPage = <T>(orgId: string, projectId: string, query: string) =>
  send<CardPage<T>>(projectPath(orgId, projectId, `/cards?${query}`));

async function readPages<T extends Card>(
  orgId: string,
  projectId: string,
  query: string,
  pages: number,
  from: string | null,
): Promise<CardPage<T>> {
  const cards = new Map<number, T>();
  let cursor = from;
  for (let page = 0; page < pages && cursor; page++) {
    const next: CardPage<T> = await readPage(
      orgId,
      projectId,
      `${query}&cursor=${encodeURIComponent(cursor)}`,
    );
    for (const card of next.cards) cards.set(card.number, card);
    cursor = next.next_cursor;
  }
  return { cards: [...cards.values()], next_cursor: cursor };
}

/** no มาจาก URL จึงส่งไปตามเดิม เซิร์ฟเวอร์เป็นผู้ตรวจ */
export const getCard = async (orgId: string, projectId: string, no: string) =>
  (
    await send<{ card: FullCard }>(
      projectPath(orgId, projectId, `/cards/${encodeURIComponent(no)}`),
    )
  ).card;

export type HistoryEvent = {
  id: string;
  at: string;
  actor: { kind: "user" | "agent"; name: string };
  /** null เมื่อระบบยังไม่รู้จักรายการนี้ */
  change: CardChange | null;
};
export type HistoryPage = { events: HistoryEvent[]; next_cursor: string | null };

/** ประวัติจากใหม่ไปเก่า ทีละหน้า */
export const getCardEvents = (orgId: string, projectId: string, card: number, cursor?: string) => {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return send<HistoryPage>(projectPath(orgId, projectId, `/cards/${card}/events${query}`));
};

/** คำสั่งทั้งหมดที่ทำกับการ์ดของโปรเจกต์หนึ่ง */
export function cardCommands(orgId: string, projectId: string) {
  const act = <T>(name: string, body: unknown, headers?: Record<string, string>) =>
    post<T>(projectPath(orgId, projectId, `/actions/${name}`), body, headers);
  const actOnOne = async (name: string, body: unknown, headers?: Record<string, string>) =>
    (await act<{ card: FullCard }>(name, body, headers)).card;
  return {
    update: (card: number, fields: Pick<FullCard, "version" | "title" | "detail">) =>
      actOnOne("update_card", { card, ...fields }),
    /** before ที่ไม่ใส่ คือไปต่อท้ายช่องใหม่ */
    move: async (cards: number[], status: CardStatus, before?: number | null) =>
      (await act<{ cards: Card[] }>("move_cards", { cards, status, before })).cards,
    assign: async (cards: number[], user: string | null) =>
      (await act<{ cards: Card[] }>("assign_cards", { cards, user })).cards,
    /** sprint เป็น null คือ Backlog */
    schedule: async (cards: number[], sprint: string | null) =>
      (await act<{ cards: Card[] }>("schedule_cards", { cards, sprint })).cards,
    remove: (card: number) => act<null>("delete_card", { card }),
    restore: async (card: number) =>
      (await act<{ card: Card & Pick<DeletedCard, "sprint"> }>("restore_card", { card })).card,
    addSubtasks: (card: number, titles: string[], key: string) =>
      actOnOne("add_subtasks", { card, titles }, { "Idempotency-Key": key }),
    tickSubtask: (card: number, subtask: string, done: boolean) =>
      actOnOne("tick_subtask", { card, subtask, done }),
    removeSubtask: (card: number, subtask: string) => actOnOne("remove_subtask", { card, subtask }),
  };
}
export type CardCommands = ReturnType<typeof cardCommands>;

export const createProject = async (orgId: string, fields: { name: string; key: string }) =>
  (await post<{ project: Project }>(orgPath(orgId, "projects"), fields)).project;

export const renameProject = (orgId: string, projectId: string, name: string) =>
  post<{ project: Project }>(projectPath(orgId, projectId, "/actions/update_project"), { name });

export const createCard = async (
  orgId: string,
  projectId: string,
  fields: { title: string; type: CreatableCardType; sprint?: string | null },
  createKey: string,
) => {
  const path = projectPath(orgId, projectId, "/actions/create_card");
  return (await post<{ card: Card }>(path, fields, { "Idempotency-Key": createKey })).card;
};

/** รายละเอียดแรกที่เซิร์ฟเวอร์ส่งมากับข้อผิดพลาด */
type Detail = {
  field?: string;
  reason?: string;
  project?: Pick<Project, "key" | "name">;
  card?: Pick<Card, "number" | "title">;
};

/** ค่าล่าสุดของการ์ด เมื่อบันทึกไม่ได้เพราะคนอื่นแก้ไปก่อน */
export function readStaleCard(failure: unknown): FullCard | undefined {
  if (!(failure instanceof RequestError)) return undefined;
  const [detail] = failure.details as { reason?: string; card?: FullCard }[];
  return detail?.reason === "stale" ? detail.card : undefined;
}

/** เหตุผลที่คำสั่งกับการ์ดไม่สำเร็จ ใช้หลังแยกกรณีที่เข้าไม่ได้แล้วออก */
export function describeCardFailure(failure: unknown): string {
  const { reason, field } = readFailure(failure);
  if (reason === "card_not_found") {
    return `ไม่พบ ${readCodes(failure).join(", ") || "การ์ดนี้"} ซึ่งอาจถูกลบไปแล้ว ยังไม่มีการ์ดใบไหนเปลี่ยน`;
  }
  if (reason === "sprint_not_found") return "ไม่พบสปรินต์ที่เลือก ซึ่งอาจถูกลบไปแล้ว เลือกที่อื่น";
  if (reason === "subtask_not_found") return "งานย่อยนี้ถูกลบไปแล้ว";
  if (field === "user") return "คนนี้ไม่ได้อยู่ในองค์กรแล้ว เลือกคนอื่น";
  if (field === "before") return "ลำดับในช่องเพิ่งเปลี่ยนไป เลือกตำแหน่งใหม่อีกครั้ง";
  const codes = readCodes(failure);
  // ข้อความจากเซิร์ฟเวอร์อธิบายใบแรก แต่ต้องรู้ครบทุกใบจึงแก้ได้ในครั้งเดียว
  const others = codes.length > 1 ? ` ใบที่ทำไม่ได้ทั้งหมด: ${codes.join(", ")}` : "";
  return `${describeError(failure)}${others}`;
}

function readCodes(failure: unknown): string[] {
  if (!(failure instanceof RequestError)) return [];
  const details = failure.details as { card?: unknown }[];
  return details.flatMap(({ card }) => (typeof card === "string" ? [card] : []));
}

export function readFailure(failure: unknown): Detail & { status?: number } {
  if (!(failure instanceof RequestError)) return {};
  return { ...(failure.details as Detail[])[0], status: failure.status };
}

/** รหัสเมื่อเข้าโปรเจกต์ไม่ได้แล้ว ถ้าแค่ไม่พบสิ่งข้างใน เซิร์ฟเวอร์บอก reason มาด้วย */
export function readDenied(failure: unknown): 401 | 404 | undefined {
  const { status, reason } = readFailure(failure);
  if (status === 401) return status;
  return status === 404 && !reason ? status : undefined;
}
