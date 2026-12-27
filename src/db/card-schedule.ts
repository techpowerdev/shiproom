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
  const { client, orgId } = context;
  await lockProject(context, projectId);
  const cards = await findCards(context, projectId, numbers);
  const target = sprintId === null ? null : await findOpenSprint(context, projectId, sprintId);

  const moving = cards.filter(({ sprint_id }) => sprint_id !== sprintId);
  if (moving.length > 0) {
    await client.query(
      `UPDATE public.cards c SET sprint_id = $3, position = placed.position
       FROM unnest($4::integer[], $5::double precision[]) AS placed (number, position)
       WHERE c.org_id = $1 AND c.project_id = $2 AND c.number = placed.number`,
      [
        orgId,
        projectId,
        sprintId,
        moving.map(({ number }) => number),
        await positionsAtEnd(context, projectId, moving),
      ],
    );
    await addScheduleEvents(context, projectId, moving, target, "user");
  }
  return readCards(context, projectId, numbers);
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

/**
 * ย้ายการ์ดทุกใบของสปรินต์ไปท้าย Backlog ก่อนลบสปรินต์ รวมถึงใบที่ลบแล้วซึ่งอาจถูกกู้คืน
 * เลื่อนตำแหน่งเท่ากันทุกใบ ลำดับจึงคงเดิมโดยไม่ต้อง join ซึ่งช้ามากเมื่อมีใบที่เสร็จหลายพันใบ
 */
export async function returnToBacklog(
  context: ActorContext,
  projectId: string,
  sprint: Sprint,
): Promise<void> {
  const { client, orgId } = context;
  const { rows: cards } = await client.query<{ id: string; sprint_id: string }>(
    `UPDATE public.cards SET sprint_id = NULL, position = position + 1 +
       (SELECT max(position) FROM public.cards WHERE org_id = $1 AND project_id = $2) -
       (SELECT min(position) FROM public.cards
        WHERE org_id = $1 AND project_id = $2 AND sprint_id = $3)
     WHERE org_id = $1 AND project_id = $2 AND sprint_id = $3
     RETURNING id, $3::uuid AS sprint_id`,
    [orgId, projectId, sprint.id],
  );
  await addScheduleEvents(context, projectId, cards, null, "sprint_deleted");
}

async function addScheduleEvents(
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
