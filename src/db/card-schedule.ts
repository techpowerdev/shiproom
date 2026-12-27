import type { ScheduleCause } from "../domain/card-events.ts";
import type { CardStatus } from "../domain/cards.ts";
import { type Card, findCards, lastPosition, readCards } from "./cards.ts";
import { type ActorContext, addEvents } from "./events.ts";
import { lockProject } from "./projects.ts";
import { findOpenSprint, type Sprint } from "./sprints.ts";
import type { OrgContext } from "./with-org.ts";

/** ย้ายการ์ดไปสปรินต์ หรือ Backlog เมื่อ sprintId เป็น null สถานะและผู้รับผิดชอบคงเดิม */
export async function scheduleCards(
  context: ActorContext,
  projectId: string,
  { numbers, sprintId }: { numbers: number[]; sprintId: string | null },
): Promise<Card[]> {
  await lockProject(context, projectId);
  const cards = await findCards(context, projectId, numbers);
  const target = sprintId === null ? null : await findOpenSprint(context, projectId, sprintId);

  const moving = cards.filter(({ sprint_id }) => sprint_id !== sprintId);
  if (moving.length > 0) {
    await moveToEnd(context, projectId, moving, target);
    await addScheduleEvents(context, projectId, moving, target, "user");
  }
  return readCards(context, projectId, numbers);
}

/** ย้ายไปท้ายสถานะเดิมของแต่ละใบ ตามลำดับที่ส่ง */
async function moveToEnd(
  context: OrgContext,
  projectId: string,
  cards: { number: number; status: CardStatus }[],
  target: Sprint | null,
): Promise<void> {
  await context.client.query(
    `UPDATE public.cards c SET sprint_id = $3, position = placed.position
     FROM unnest($4::integer[], $5::double precision[]) AS placed (number, position)
     WHERE c.org_id = $1 AND c.project_id = $2 AND c.number = placed.number`,
    [
      context.orgId,
      projectId,
      target?.id ?? null,
      cards.map(({ number }) => number),
      await positionsAtEnd(context, projectId, cards),
    ],
  );
}

/** ตำแหน่งท้ายสถานะเดิมของแต่ละใบ ตามลำดับที่ส่ง */
async function positionsAtEnd(
  context: OrgContext,
  projectId: string,
  cards: { status: CardStatus }[],
): Promise<number[]> {
  const last = new Map<CardStatus, number>();
  const positions: number[] = [];
  for (const { status } of cards) {
    const position = (last.get(status) ?? (await lastPosition(context, projectId, status))) + 1;
    last.set(status, position);
    positions.push(position);
  }
  return positions;
}

/** ย้ายการ์ดทุกใบของสปรินต์ไปท้าย Backlog ก่อนลบสปรินต์ รวมถึงใบที่ลบแล้วซึ่งอาจถูกกู้คืน */
export async function returnToBacklog(
  context: ActorContext,
  projectId: string,
  sprint: Sprint,
): Promise<void> {
  const { rows: cards } = await context.client.query<{
    id: string;
    number: number;
    status: CardStatus;
    sprint_id: string;
  }>(
    `SELECT id, number, status, sprint_id FROM public.cards
     WHERE org_id = $1 AND project_id = $2 AND sprint_id = $3
     ORDER BY position, number`,
    [context.orgId, projectId, sprint.id],
  );
  if (cards.length === 0) return;
  await moveToEnd(context, projectId, cards, null);
  await addScheduleEvents(context, projectId, cards, null, "sprint_deleted");
}

/** บันทึกการย้ายสปรินต์ sprint_id ของแต่ละใบคือที่เดิม */
export async function addScheduleEvents(
  context: ActorContext,
  projectId: string,
  cards: { id: string; sprint_id: string | null }[],
  to: Sprint | null,
  cause: ScheduleCause,
): Promise<void> {
  const { rows: sources } = await context.client.query<{ id: string; name: string }>(
    `SELECT id, name FROM public.sprints
     WHERE org_id = $1 AND project_id = $2 AND id = ANY ($3::uuid[])`,
    [context.orgId, projectId, [...new Set(cards.map(({ sprint_id }) => sprint_id))]],
  );
  // เก็บชื่อ ณ ตอนนี้ไว้ด้วย ประวัติจึงยังอ่านได้หลังสปรินต์ถูกลบ
  const refs = new Map(sources.map(({ id, name }) => [id, { sprint_id: id, name }]));
  await addEvents(
    context,
    projectId,
    cards.map(({ id, sprint_id }) => ({
      cardId: id,
      action: "card_scheduled",
      detail: {
        from: sprint_id === null ? null : (refs.get(sprint_id) ?? null),
        to: to && { sprint_id: to.id, name: to.name },
        cause,
      },
    })),
  );
}
