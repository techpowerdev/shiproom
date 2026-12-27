import { createHash } from "node:crypto";
import type { Rejection } from "../domain/card-rules.ts";
import {
  type CardStatus,
  type CardType,
  type CreatableCardType,
  RESTORE_DAYS,
} from "../domain/cards.ts";
import { type ActorContext, addEvents } from "./events.ts";
import { lockProject } from "./projects.ts";
import { findOpenSprint, type Sprint } from "./sprints.ts";
import type { OrgContext } from "./with-org.ts";

export type Card = {
  number: number;
  type: CardType;
  title: string;
  status: CardStatus;
  /** ชื่ออยู่ในรายชื่อสมาชิกที่บอร์ดส่งไปด้วย */
  assignee_id: string | null;
  subtasks: { total: number; done: number };
};
export type Subtask = { id: string; title: string; done: boolean };
export type FullCard = Omit<Card, "subtasks"> & {
  detail: string;
  version: number;
  subtasks: Subtask[];
  /** null คือ Backlog */
  sprint: SprintRef | null;
};
export type SprintRef = Pick<Sprint, "id" | "name" | "status">;

/** ไม่มีการ์ดเลขเหล่านี้ในโปรเจกต์ หรือถูกลบแล้ว */
export class CardNotFoundError extends Error {
  readonly numbers: number[];
  constructor(numbers: number[]) {
    super("ไม่พบการ์ด");
    this.numbers = numbers;
  }
}

/** ผิดกติกา ไม่มีการ์ดใบไหนเปลี่ยน */
export class CardRejectedError extends Error {
  readonly rejections: (Rejection & { number: number })[];
  constructor(rejections: (Rejection & { number: number })[]) {
    super("ผิดกติกาของการ์ด");
    this.rejections = rejections;
  }
}

/** การ์ดที่ยังไม่เสร็จจะเกินเพดานของโปรเจกต์ */
export class OpenCardLimitError extends Error {
  constructor() {
    super("การ์ดที่ยังไม่เสร็จครบเพดาน");
  }
}

export const CARD = `c.number, c.type, c.title, c.status, c.assignee_user_id AS assignee_id,
  (SELECT json_build_object('total', count(*), 'done', count(s.done_at))
   FROM public.subtasks s
   WHERE s.org_id = c.org_id AND s.project_id = c.project_id AND s.card_id = c.id) AS subtasks`;

const SPRINT_REF = `(SELECT json_build_object('id', s.id, 'name', s.name, 'status', s.status)
   FROM public.sprints s
   WHERE s.org_id = c.org_id AND s.project_id = c.project_id AND s.id = c.sprint_id) AS sprint`;

/** จุดที่อ่านถึงแล้ว at ละเอียดถึงไมโครวินาที ห้ามแปลงเป็น Date เพราะจะตัดเศษแล้วข้ามการ์ด */
export type PagePoint = { at: string; number: number };
export type Page<T> = { cards: T[]; next: PagePoint | null };
type PageRequest = { after: PagePoint | null; limit: number };

/** เวลาละเอียดถึงไมโครวินาที ใช้แบ่งหน้าได้โดยไม่ข้ามแถว */
export const toText = (column: string) =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export type BoardCards = Page<Card> & { doneTotal: number };

/**
 * การ์ดที่ยังไม่เสร็จทุกใบตามลำดับในช่อง ต่อด้วยใบที่เสร็จล่าสุดหน้าแรก
 * อ่านในคำสั่งเดียว การ์ดที่ย้ายระหว่างนี้จึงไม่หายหรือโผล่สองช่อง
 */
export async function readBoardCards(
  { client, orgId }: OrgContext,
  projectId: string,
  doneLimit: number,
): Promise<BoardCards> {
  const { rows } = await client.query<Card & { page_at: string | null; done_total: number }>(
    `SELECT ${CARD}, ${toText("c.done_at")} AS page_at,
       (SELECT count(*)::integer FROM public.cards
        WHERE org_id = $1 AND project_id = $2 AND done_at IS NOT NULL AND deleted_at IS NULL
       ) AS done_total
     FROM (
       SELECT * FROM public.cards
       WHERE org_id = $1 AND project_id = $2 AND status <> 'done' AND deleted_at IS NULL
       UNION ALL
       (SELECT * FROM public.cards
        WHERE org_id = $1 AND project_id = $2 AND done_at IS NOT NULL AND deleted_at IS NULL
        ORDER BY done_at DESC, number DESC LIMIT $3)
     ) c
     ORDER BY c.done_at DESC NULLS FIRST,
       CASE WHEN c.done_at IS NULL THEN c.position END,
       CASE WHEN c.done_at IS NULL THEN c.number ELSE -c.number END`,
    [orgId, projectId, doneLimit + 1],
  );
  const open = rows.filter(({ page_at }) => page_at === null);
  const page = toPage<Card>(rows.slice(open.length), doneLimit);
  return {
    cards: [...open.map(toCard<Card>), ...page.cards],
    next: page.next,
    doneTotal: rows[0]?.done_total ?? 0,
  };
}

/** การ์ดที่เสร็จ จากล่าสุดไปเก่าสุด sprintId เป็น null คือเฉพาะ Backlog ไม่ใส่คือทุกใบ */
export const listDoneCards = (
  context: OrgContext,
  projectId: string,
  { sprintId, ...page }: PageRequest & { sprintId?: string | null },
) =>
  readPage<Card>(
    context,
    projectId,
    page,
    "done_at",
    `c.done_at IS NOT NULL AND c.deleted_at IS NULL${
      // แยกสองแบบเพราะ IS NOT DISTINCT FROM ใช้ index ค้นไม่ได้
      sprintId === undefined
        ? ""
        : sprintId === null
          ? " AND c.sprint_id IS NULL"
          : " AND c.sprint_id = $6::uuid"
    }`,
    { values: sprintId ? [sprintId] : [] },
  );

/** การ์ดที่ลบและยังกู้คืนได้ จากล่าสุดไปเก่าสุด */
export const listDeletedCards = (context: OrgContext, projectId: string, page: PageRequest) =>
  readPage<Card & { deleted_at: string; sprint: SprintRef | null }>(
    context,
    projectId,
    page,
    "deleted_at",
    `c.deleted_at > now() - interval '${RESTORE_DAYS} days'`,
    { columns: `, ${toText("c.deleted_at")} AS deleted_at, ${SPRINT_REF}` },
  );

async function readPage<T extends Card>(
  { client, orgId }: OrgContext,
  projectId: string,
  { after, limit }: PageRequest,
  sortBy: "done_at" | "deleted_at",
  filter: string,
  { columns = "", values = [] }: { columns?: string; values?: unknown[] } = {},
): Promise<Page<T>> {
  const { rows } = await client.query<T & { page_at: string }>(
    `SELECT ${CARD}${columns}, ${toText(`c.${sortBy}`)} AS page_at FROM public.cards c
     WHERE c.org_id = $1 AND c.project_id = $2 AND ${filter}
       AND ($3::timestamptz IS NULL OR (c.${sortBy}, c.number) < ($3::timestamptz, $4::integer))
     ORDER BY c.${sortBy} DESC, c.number DESC LIMIT $5`,
    [orgId, projectId, after?.at ?? null, after?.number ?? null, limit + 1, ...values],
  );
  return toPage<T>(rows, limit);
}

type PageRow<T> = T & { page_at: string | null; done_total?: number };

const toCard = <T extends Card>({ page_at, done_total, ...card }: PageRow<T>) =>
  card as unknown as T;

/** แถวที่เกิน limit ใช้บอกว่ายังมีหน้าถัดไป */
function toPage<T extends Card>(rows: PageRow<T>[], limit: number): Page<T> {
  const shown = rows.slice(0, limit);
  const last = rows.length > limit ? shown.at(-1) : undefined;
  return {
    cards: shown.map(toCard<T>),
    next: last?.page_at ? { at: last.page_at, number: last.number } : null,
  };
}

/** อ่านการ์ดตามลำดับเลขที่ส่ง */
export async function readCards(
  { client, orgId }: OrgContext,
  projectId: string,
  numbers: number[],
): Promise<Card[]> {
  const { rows } = await client.query<Card>(
    `SELECT ${CARD} FROM public.cards c
     WHERE c.org_id = $1 AND c.project_id = $2 AND c.number = ANY ($3::integer[])
       AND c.deleted_at IS NULL
     ORDER BY array_position($3::integer[], c.number)`,
    [orgId, projectId, numbers],
  );
  return rows;
}

export async function readFullCard(
  { client, orgId }: OrgContext,
  projectId: string,
  number: number,
): Promise<FullCard> {
  const { rows } = await client.query<FullCard>(
    `SELECT c.number, c.type, c.title, c.status, c.assignee_user_id AS assignee_id,
       c.detail, c.version, ${SPRINT_REF},
       (SELECT coalesce(
          json_agg(json_build_object('id', s.id, 'title', s.title, 'done', s.done_at IS NOT NULL)
            ORDER BY s.position), '[]')
        FROM public.subtasks s
        WHERE s.org_id = c.org_id AND s.project_id = c.project_id AND s.card_id = c.id) AS subtasks
     FROM public.cards c
     WHERE c.org_id = $1 AND c.project_id = $2 AND c.number = $3 AND c.deleted_at IS NULL`,
    [orgId, projectId, number],
  );
  if (!rows[0]) throw new CardNotFoundError([number]);
  return rows[0];
}

export type CardRow = {
  id: string;
  number: number;
  type: CardType;
  status: CardStatus;
  assignee_id: string | null;
  sprint_id: string | null;
};

/** อ่านการ์ดที่จะแก้ ตามลำดับที่ส่ง ต้องเรียก lockProject ก่อน */
export async function findCards(
  { client, orgId }: OrgContext,
  projectId: string,
  numbers: number[],
): Promise<CardRow[]> {
  const { rows } = await client.query<CardRow>(
    `SELECT id, number, type, status, assignee_user_id AS assignee_id, sprint_id
     FROM public.cards
     WHERE org_id = $1 AND project_id = $2 AND number = ANY ($3::integer[]) AND deleted_at IS NULL
     ORDER BY array_position($3::integer[], number)`,
    [orgId, projectId, numbers],
  );
  const found = new Set(rows.map(({ number }) => number));
  const missing = numbers.filter((number) => !found.has(number));
  if (missing.length > 0) throw new CardNotFoundError(missing);
  return rows;
}

export async function findCard(
  context: OrgContext,
  projectId: string,
  number: number,
): Promise<CardRow> {
  const [card] = await findCards(context, projectId, [number]);
  if (!card) throw new CardNotFoundError([number]);
  return card;
}

/** ต้องเรียก lockProject ก่อน จำนวนจึงไม่เปลี่ยนระหว่างนี้ */
export async function requireRoom(
  { client, orgId }: OrgContext,
  projectId: string,
  adding: number,
  limit: number,
): Promise<void> {
  const { rows } = await client.query<{ open: number }>(
    `SELECT count(*)::integer AS open FROM public.cards
     WHERE org_id = $1 AND project_id = $2 AND status <> 'done' AND deleted_at IS NULL`,
    [orgId, projectId],
  );
  if ((rows[0]?.open ?? 0) + adding > limit) throw new OpenCardLimitError();
}

/** ตำแหน่งท้ายสุดของช่อง นับการ์ดที่ลบด้วยเพื่อไม่ให้ตำแหน่งซ้ำ */
export async function lastPosition(
  { client, orgId }: OrgContext,
  projectId: string,
  status: CardStatus,
): Promise<number> {
  const { rows } = await client.query<{ last: number }>(
    `SELECT coalesce(max(position), 0) AS last FROM public.cards
     WHERE org_id = $1 AND project_id = $2 AND status = $3`,
    [orgId, projectId, status],
  );
  return rows[0]?.last ?? 0;
}

type NewCard = {
  title: string;
  type: CreatableCardType;
  /** null คือ Backlog */
  sprintId: string | null;
  createKey: string;
  limit: number;
};
export type CreateCardResult = {
  result: "created" | "existing" | "idempotency_mismatch";
  card: Card;
};

export async function createCard(
  context: ActorContext,
  projectId: string,
  { title, type, sprintId, createKey, limit }: NewCard,
): Promise<CreateCardResult> {
  const { client, orgId, userId } = context;
  await lockProject(context, projectId);

  const fingerprint = createHash("sha256")
    // ไม่ใส่ช่องที่ว่าง คีย์ที่ส่งก่อนมีสปรินต์จึงยังส่งซ้ำได้
    .update(JSON.stringify([userId, type, title, ...(sprintId ? [sprintId] : [])]))
    .digest();
  const { rows: sameKey } = await client.query<{ number: number; is_same: boolean }>(
    `SELECT number, create_hash = $4 AS is_same FROM public.cards
     WHERE org_id = $1 AND project_id = $2 AND create_key = $3`,
    [orgId, projectId, createKey, fingerprint],
  );
  if (sameKey[0]) {
    const { number, is_same } = sameKey[0];
    // การ์ดที่ลบแล้วตอบว่าไม่พบ ก่อนบอกว่าข้อมูลตรงกันหรือไม่
    return {
      result: is_same ? "existing" : "idempotency_mismatch",
      card: await readCard(context, projectId, number),
    };
  }

  // หลังตรวจคีย์ การส่งซ้ำจึงได้การ์ดเดิมแม้สปรินต์ถูกลบไปแล้ว
  const sprint = sprintId ? await findOpenSprint(context, projectId, sprintId) : null;
  await requireRoom(context, projectId, 1, limit);
  const position = (await lastPosition(context, projectId, "todo")) + 1;
  const { rows } = await client.query<{ id: string; number: number }>(
    `WITH project AS (
       UPDATE public.projects SET last_card_no = last_card_no + 1
       WHERE org_id = $1 AND id = $2 RETURNING last_card_no
     )
     INSERT INTO public.cards
       (org_id, project_id, number, type, title, position, create_key, create_hash, sprint_id)
     SELECT $1, $2, last_card_no, $3, $4, $5, $6, $7, $8 FROM project
     RETURNING id, number`,
    [orgId, projectId, type, title, position, createKey, fingerprint, sprintId],
  );
  if (!rows[0]) throw new Error("เพิ่มการ์ดแล้วไม่ได้แถวกลับมา");
  const { id, number } = rows[0];
  await addEvents(context, projectId, [
    {
      cardId: id,
      action: "card_created",
      detail: {
        type,
        title,
        ...(sprint && { sprint: { sprint_id: sprint.id, name: sprint.name } }),
      },
    },
  ]);
  return { result: "created", card: await readCard(context, projectId, number) };
}

export async function readCard(
  context: OrgContext,
  projectId: string,
  number: number,
): Promise<Card> {
  const [card] = await readCards(context, projectId, [number]);
  if (!card) throw new CardNotFoundError([number]);
  return card;
}
