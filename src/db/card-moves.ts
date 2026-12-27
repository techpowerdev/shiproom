import type { MoveCause } from "../domain/card-events.ts";
import { checkMoves, isReturned, leavesReview } from "../domain/card-rules.ts";
import type { CardStatus } from "../domain/cards.ts";
import {
  CARD_ROW,
  type Card,
  CardRejectedError,
  type CardRow,
  findCards,
  lastPosition,
  readCards,
  requireRoom,
} from "./cards.ts";
import { type ActorContext, addEvents } from "./events.ts";
import { lockProject } from "./projects.ts";
import { clearQaTicks } from "./qa-checks.ts";
import type { OrgContext } from "./with-org.ts";

/** จุดแทรกไม่ได้อยู่ในช่องปลายทาง ตั้งใจไม่บอกว่ามีอยู่ที่อื่นหรือไม่ */
export class BeforeNotFoundError extends Error {
  constructor() {
    super("ไม่พบการ์ดที่จะแทรกก่อนหน้า");
  }
}

export type Move = {
  numbers: number[];
  to: CardStatus;
  /** เลขการ์ดที่จะแทรกก่อนหน้า, null คือท้ายช่อง, undefined คือไม่ขยับใบที่อยู่ช่องนั้นแล้ว */
  before: number | null | undefined;
  openLimit: number;
};

export async function moveCards(
  context: ActorContext,
  projectId: string,
  { numbers, to, before, openLimit }: Move,
): Promise<Card[]> {
  await lockProject(context, projectId);
  const cards = await findCards(context, projectId, numbers);
  const rejections = checkMoves(cards, to);
  if (rejections.length > 0) throw new CardRejectedError(rejections);

  const crossing = cards.filter(({ status }) => status !== to);
  const reopened = crossing.filter(({ status }) => status === "done").length;
  if (reopened > 0) await requireRoom(context, projectId, reopened, openLimit);

  const moving = before === undefined ? crossing : cards;
  if (moving.length > 0) {
    const positions =
      typeof before === "number"
        ? await positionsBefore(context, projectId, moving, to, before)
        : await positionsAtEnd(context, projectId, moving, to);
    await placeCards(context, projectId, moving, to, positions);
    await addMoveEvents(context, projectId, crossing, to, "user");
    await restartQa(context, projectId, crossing, to);
  }
  return readCards(context, projectId, numbers);
}

/** ย้ายการ์ดที่ระบบเป็นผู้ย้ายไปท้ายช่องใหม่ */
export async function moveByRule(
  context: ActorContext,
  projectId: string,
  card: CardRow,
  to: CardStatus,
  cause: MoveCause,
): Promise<void> {
  if (card.status === to) return;
  const positions = await positionsAtEnd(context, projectId, [card], to);
  await placeCards(context, projectId, [card], to, positions);
  await addMoveEvents(context, projectId, [card], to, cause);
  await restartQa(context, projectId, [card], to);
}

/**
 * งานสร้างที่ออกจากรอตรวจต้องตรวจใหม่ จึงล้างติ๊กของการ์ด QA และส่งกลับไปท้ายช่องรอทำ
 * ต้องเรียกหลังย้ายการ์ดในคำสั่งแล้ว การ์ด QA ที่ผู้ใช้ย้ายเองจึงอยู่รอทำและไม่ถูกย้ายอีก
 */
async function restartQa(
  context: ActorContext,
  projectId: string,
  moved: CardRow[],
  to: CardStatus,
): Promise<void> {
  const numbers = moved.flatMap((card) =>
    card.pair && leavesReview(card, to) ? [card.pair.number] : [],
  );
  if (numbers.length === 0) return;
  const { rows: qaCards } = await context.client.query<CardRow>(
    `SELECT ${CARD_ROW} FROM public.cards c
     WHERE c.org_id = $1 AND c.project_id = $2 AND c.number = ANY ($3::integer[])
     ORDER BY c.position, c.number`,
    [context.orgId, projectId, numbers],
  );
  const cause = "build_left_review";
  await clearQaTicks(
    context,
    projectId,
    qaCards.map(({ id }) => id),
    cause,
  );
  const checking = qaCards.filter(({ status }) => status === "in_progress");
  if (checking.length === 0) return;
  const positions = await positionsAtEnd(context, projectId, checking, "todo");
  await placeCards(context, projectId, checking, "todo", positions);
  await addMoveEvents(context, projectId, checking, "todo", cause);
}

const addMoveEvents = (
  context: ActorContext,
  projectId: string,
  cards: CardRow[],
  to: CardStatus,
  cause: MoveCause,
) =>
  addEvents(
    context,
    projectId,
    cards.map(({ id, status }) => ({
      cardId: id,
      action: "card_moved",
      detail: { from: status, to, cause },
    })),
  );

async function positionsAtEnd(
  context: OrgContext,
  projectId: string,
  cards: CardRow[],
  to: CardStatus,
): Promise<number[]> {
  const last = await lastPosition(context, projectId, to);
  return cards.map((_, index) => last + index + 1);
}

/** ตำแหน่งระหว่างการ์ด before กับใบก่อนหน้า ถ้าช่องว่างแคบเกินจะเรียงเลขใหม่ทั้งช่องก่อน */
async function positionsBefore(
  { client, orgId }: OrgContext,
  projectId: string,
  moving: CardRow[],
  to: CardStatus,
  before: number,
): Promise<number[]> {
  const { rows: column } = await client.query<{ number: number; position: number }>(
    `SELECT number, position FROM public.cards
     WHERE org_id = $1 AND project_id = $2 AND status = $3 AND deleted_at IS NULL
       AND number <> ALL ($4::integer[])
     ORDER BY position, number`,
    [orgId, projectId, to, moving.map(({ number }) => number)],
  );
  const index = column.findIndex(({ number }) => number === before);
  const next = column[index];
  if (!next) throw new BeforeNotFoundError();

  const gaps = moving.length + 1;
  const start = column[index - 1]?.position ?? next.position - gaps;
  const step = (next.position - start) / gaps;
  const between = moving.map((_, i) => start + step * (i + 1));
  const isOrdered = [start, ...between, next.position].every(
    (position, i, all) => i === 0 || position > (all[i - 1] as number),
  );
  if (isOrdered) return between;

  // เว้นที่ให้ใบที่ย้ายมาพอดี ใบตั้งแต่ before เป็นต้นไปจึงเลื่อนออกไป
  const renumbered = column.map((_, i) => i + 1 + (i < index ? 0 : moving.length));
  await client.query(
    `UPDATE public.cards c SET position = placed.position
     FROM unnest($3::integer[], $4::double precision[]) AS placed (number, position)
     WHERE c.org_id = $1 AND c.project_id = $2 AND c.number = placed.number`,
    [orgId, projectId, column.map(({ number }) => number), renumbered],
  );
  return moving.map((_, i) => index + 1 + i);
}

async function placeCards(
  { client, orgId }: OrgContext,
  projectId: string,
  cards: CardRow[],
  to: CardStatus,
  positions: number[],
): Promise<void> {
  await client.query(
    `UPDATE public.cards c
     SET status = $3, position = placed.position,
       done_at = CASE WHEN $3 = 'done' THEN statement_timestamp() END,
       returned_count = c.returned_count + placed.returned
     FROM unnest($4::integer[], $5::double precision[], $6::integer[])
       AS placed (number, position, returned)
     WHERE c.org_id = $1 AND c.project_id = $2 AND c.number = placed.number`,
    [
      orgId,
      projectId,
      to,
      cards.map(({ number }) => number),
      positions,
      cards.map(({ status }) => (isReturned(status, to) ? 1 : 0)),
    ],
  );
}
