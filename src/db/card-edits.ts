import { checkRestoreQa } from "../domain/card-rules.ts";
import { RESTORE_DAYS } from "../domain/cards.ts";
import { addScheduleEvents } from "./card-schedule.ts";
import {
  CARD_ROW,
  type Card,
  CardNotFoundError,
  CardRejectedError,
  type CardRow,
  type FullCard,
  findCard,
  lastPosition,
  readCard,
  readFullCard,
  requireRoom,
  type SprintRef,
} from "./cards.ts";
import { type ActorContext, addEvents } from "./events.ts";
import { lockProject } from "./projects.ts";
import { clearQaTicks } from "./qa-checks.ts";
import { findSprint } from "./sprints.ts";
import type { OrgContext } from "./with-org.ts";

type CardEdit = { number: number; version: number; title: string; detail: string };

export async function updateCard(
  context: ActorContext,
  projectId: string,
  { number, version, title, detail }: CardEdit,
): Promise<{ result: "saved" | "stale"; card: FullCard }> {
  const { client, orgId } = context;
  await lockProject(context, projectId);
  const { id } = await findCard(context, projectId, number);
  const current = await readFullCard(context, projectId, number);
  const titleChanged = current.title !== title;
  const detailChanged = current.detail !== detail;
  // ส่งซ้ำหรือแก้ได้ค่าเดียวกันถือว่าสำเร็จ แม้ version เก่า
  if (!titleChanged && !detailChanged) return { result: "saved", card: current };
  if (current.version !== version) return { result: "stale", card: current };

  await client.query(
    `UPDATE public.cards SET title = $4, detail = $5, version = version + 1
     WHERE org_id = $1 AND project_id = $2 AND id = $3`,
    [orgId, projectId, id, title, detail],
  );
  await addEvents(context, projectId, [
    {
      cardId: id,
      action: "card_updated",
      detail: {
        ...(titleChanged && { title: { from: current.title, to: title } }),
        ...(detailChanged && { detail_changed: true }),
      },
    },
  ]);
  return { result: "saved", card: await readFullCard(context, projectId, number) };
}

/** ซ่อนการ์ด ข้อมูลและคู่ยังอยู่ครบเพื่อให้กู้คืนได้ */
export async function deleteCard(
  context: ActorContext,
  projectId: string,
  number: number,
): Promise<void> {
  const { client, orgId } = context;
  await lockProject(context, projectId);
  const card = await findCard(context, projectId, number);
  await client.query(
    `UPDATE public.cards SET deleted_at = statement_timestamp()
     WHERE org_id = $1 AND project_id = $2 AND id = $3`,
    [orgId, projectId, card.id],
  );
  await addEvents(context, projectId, [{ cardId: card.id, action: "card_deleted" }]);
  if (card.type === "qa") {
    const build = await findBuildOf(context, projectId, card.id);
    await addEvents(context, projectId, [
      { cardId: build.id, action: "qa_removed", detail: { card: number } },
    ]);
  }
}

type RestoreRequest = { number: number; openLimit: number };

export async function restoreCard(
  context: ActorContext,
  projectId: string,
  { number, openLimit }: RestoreRequest,
): Promise<Card & { sprint: SprintRef | null }> {
  const { client, orgId } = context;
  await lockProject(context, projectId);
  const { rows } = await client.query<CardRow>(
    `SELECT ${CARD_ROW} FROM public.cards c
     WHERE c.org_id = $1 AND c.project_id = $2 AND c.number = $3
       AND c.deleted_at > now() - interval '${RESTORE_DAYS} days'`,
    [orgId, projectId, number],
  );
  const card = rows[0];
  if (!card) throw new CardNotFoundError([number]);

  if (card.type === "qa") await restoreQaCard(context, projectId, card, openLimit);
  else await restoreAsWas(context, projectId, card, openLimit);
  const { sprint } = await readFullCard(context, projectId, number);
  return { ...(await readCard(context, projectId, number)), sprint };
}

async function restoreAsWas(
  context: ActorContext,
  projectId: string,
  { id, status }: CardRow,
  openLimit: number,
): Promise<void> {
  // การ์ดที่เสร็จแล้วเรียงตามเวลาที่เสร็จเดิม จึงไม่ใช้ตำแหน่งนี้
  if (status !== "done") await requireRoom(context, projectId, 1, openLimit);
  const position = (await lastPosition(context, projectId, status)) + 1;
  await context.client.query(
    `UPDATE public.cards SET deleted_at = NULL, position = $4
     WHERE org_id = $1 AND project_id = $2 AND id = $3`,
    [context.orgId, projectId, id, position],
  );
  await addEvents(context, projectId, [{ cardId: id, action: "card_restored" }]);
}

/** กลับไปรอทำโดยไม่มีติ๊ก และอยู่ที่เดียวกับงานสร้าง เพราะงานอาจเปลี่ยนไประหว่างที่ถูกลบ */
async function restoreQaCard(
  context: ActorContext,
  projectId: string,
  card: CardRow,
  openLimit: number,
): Promise<void> {
  const { client, orgId } = context;
  const { id, number, status, pair } = card;
  if (!pair) throw new Error("การ์ด QA ไม่มีงานสร้าง");
  const build = await findBuildOf(context, projectId, id);
  const rejection = checkRestoreQa(pair, build.qa_number);
  if (rejection) throw new CardRejectedError([{ ...rejection, number }]);

  await requireRoom(context, projectId, 1, openLimit);
  const sprintId = pair.deleted ? card.sprint_id : build.sprint_id;
  const position = (await lastPosition(context, projectId, "todo")) + 1;
  await client.query(
    `UPDATE public.cards
     SET deleted_at = NULL, status = 'todo', done_at = NULL, position = $4, sprint_id = $5
     WHERE org_id = $1 AND project_id = $2 AND id = $3`,
    [orgId, projectId, id, position, sprintId],
  );
  await addEvents(context, projectId, [
    { cardId: id, action: "card_restored" },
    { cardId: build.id, action: "qa_restored", detail: { card: number } },
  ]);
  await clearQaTicks(context, projectId, [id], "restored");
  if (status !== "todo") {
    await addEvents(context, projectId, [
      { cardId: id, action: "card_moved", detail: { from: status, to: "todo", cause: "restored" } },
    ]);
  }
  if (sprintId !== card.sprint_id) {
    const sprint = sprintId === null ? null : await findSprint(context, projectId, sprintId);
    await addScheduleEvents(context, projectId, [card], sprint, "user");
  }
}

/** งานสร้างของการ์ด QA แม้ถูกลบแล้ว qa_number คือการ์ด QA ที่ใช้อยู่ตอนนี้ */
async function findBuildOf(
  { client, orgId }: OrgContext,
  projectId: string,
  qaCardId: string,
): Promise<{ id: string; sprint_id: string | null; qa_number: number | null }> {
  const { rows } = await client.query<{
    id: string;
    sprint_id: string | null;
    qa_number: number | null;
  }>(
    `SELECT b.id, b.sprint_id,
       (SELECT number FROM public.cards
        WHERE org_id = $1 AND project_id = $2 AND checks_card_id = b.id AND deleted_at IS NULL
       ) AS qa_number
     FROM public.cards qa JOIN public.cards b
       ON b.org_id = qa.org_id AND b.project_id = qa.project_id AND b.id = qa.checks_card_id
     WHERE qa.org_id = $1 AND qa.project_id = $2 AND qa.id = $3`,
    [orgId, projectId, qaCardId],
  );
  if (!rows[0]) throw new Error("การ์ด QA ไม่มีงานสร้าง");
  return rows[0];
}
