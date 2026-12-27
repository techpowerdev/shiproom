import { RESTORE_DAYS } from "../domain/cards.ts";
import {
  type Card,
  CardNotFoundError,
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

/** ซ่อนการ์ด ข้อมูลยังอยู่ครบเพื่อให้กู้คืนได้ */
export async function deleteCard(
  context: ActorContext,
  projectId: string,
  number: number,
): Promise<void> {
  const { client, orgId } = context;
  await lockProject(context, projectId);
  const { id } = await findCard(context, projectId, number);
  await client.query(
    `UPDATE public.cards SET deleted_at = statement_timestamp()
     WHERE org_id = $1 AND project_id = $2 AND id = $3`,
    [orgId, projectId, id],
  );
  await addEvents(context, projectId, [{ cardId: id, action: "card_deleted" }]);
}

export async function restoreCard(
  context: ActorContext,
  projectId: string,
  { number, openLimit }: { number: number; openLimit: number },
): Promise<Card & { sprint: SprintRef | null }> {
  const { client, orgId } = context;
  await lockProject(context, projectId);
  const { rows } = await client.query<Pick<CardRow, "id" | "status">>(
    `SELECT id, status FROM public.cards
     WHERE org_id = $1 AND project_id = $2 AND number = $3
       AND deleted_at > now() - interval '${RESTORE_DAYS} days'`,
    [orgId, projectId, number],
  );
  const card = rows[0];
  if (!card) throw new CardNotFoundError([number]);

  // การ์ดที่เสร็จแล้วเรียงตามเวลาที่เสร็จเดิม จึงไม่ใช้ตำแหน่งนี้
  if (card.status !== "done") await requireRoom(context, projectId, 1, openLimit);
  const position = (await lastPosition(context, projectId, card.status)) + 1;
  await client.query(
    `UPDATE public.cards SET deleted_at = NULL, position = $4
     WHERE org_id = $1 AND project_id = $2 AND id = $3`,
    [orgId, projectId, card.id, position],
  );
  await addEvents(context, projectId, [{ cardId: card.id, action: "card_restored" }]);
  const { sprint } = await readFullCard(context, projectId, number);
  return { ...(await readCard(context, projectId, number)), sprint };
}
