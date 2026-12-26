import { createHash } from "node:crypto";
import {
  checkSubtaskChange,
  type SubtaskChange,
  statusAfterSubtaskChange,
} from "../domain/card-rules.ts";
import { moveByRule } from "./card-moves.ts";
import { CardRejectedError, type CardRow, type FullCard, findCard, readFullCard } from "./cards.ts";
import { type ActorContext, addEvents } from "./events.ts";
import { lockProject } from "./projects.ts";
import type { OrgContext } from "./with-org.ts";

/** ไม่มีงานย่อยนี้ในการ์ดที่ระบุ */
export class SubtaskNotFoundError extends Error {
  constructor() {
    super("ไม่พบงานย่อย");
  }
}

type NewSubtasks = { number: number; titles: string[]; key: string; limit: number };
export type AddSubtasksResult =
  { result: "added" | "existing"; card: FullCard } | { result: "idempotency_mismatch" | "limit" };

export async function addSubtasks(
  context: ActorContext,
  projectId: string,
  { number, titles, key, limit }: NewSubtasks,
): Promise<AddSubtasksResult> {
  const { client, orgId, userId } = context;
  await lockProject(context, projectId);
  const card = await findCard(context, projectId, number);

  // หาคีย์เดิมก่อนตรวจสถานะและเพดาน การส่งซ้ำจึงได้ผลเดิมแม้การ์ดเปลี่ยนไปแล้ว
  const hash = createHash("sha256")
    .update(JSON.stringify([userId, titles]))
    .digest();
  const { rows: sameKey } = await client.query<{ is_same: boolean }>(
    `SELECT hash = $5 AS is_same FROM public.subtask_requests
     WHERE org_id = $1 AND project_id = $2 AND card_id = $3 AND key = $4`,
    [orgId, projectId, card.id, key, hash],
  );
  if (sameKey[0]) {
    if (!sameKey[0].is_same) return { result: "idempotency_mismatch" };
    return { result: "existing", card: await readFullCard(context, projectId, number) };
  }

  requireAllowed(card, "added");
  const { rows } = await client.query<{ count: number; last: number }>(
    `SELECT count(*)::integer AS count, coalesce(max(position), 0) AS last FROM public.subtasks
     WHERE org_id = $1 AND project_id = $2 AND card_id = $3`,
    [orgId, projectId, card.id],
  );
  const { count, last } = rows[0] ?? { count: 0, last: 0 };
  if (count + titles.length > limit) return { result: "limit" };

  await client.query(
    `INSERT INTO public.subtasks (org_id, project_id, card_id, title, position)
     SELECT $1, $2, $3, title, $5 + n
     FROM unnest($4::text[]) WITH ORDINALITY AS line (title, n)`,
    [orgId, projectId, card.id, titles, last],
  );
  await client.query(
    `INSERT INTO public.subtask_requests (org_id, project_id, card_id, key, hash)
     VALUES ($1, $2, $3, $4, $5)`,
    [orgId, projectId, card.id, key, hash],
  );
  await addEvents(context, projectId, [
    { cardId: card.id, action: "subtasks_added", detail: { titles } },
  ]);
  const to = statusAfterSubtaskChange(card, { kind: "added" });
  await moveByRule(context, projectId, card, to, "subtasks_added");
  return { result: "added", card: await readFullCard(context, projectId, number) };
}

export async function tickSubtask(
  context: ActorContext,
  projectId: string,
  { number, subtaskId, done }: { number: number; subtaskId: string; done: boolean },
): Promise<FullCard> {
  const { client, orgId, userId } = context;
  await lockProject(context, projectId);
  const card = await findCard(context, projectId, number);
  const subtask = await findSubtask(context, projectId, card, subtaskId);
  // ตรงกับที่ขออยู่แล้ว จึงสำเร็จแม้การ์ดเสร็จไปแล้ว
  if (subtask.done === done) return readFullCard(context, projectId, number);

  const action = done ? "subtask_ticked" : "subtask_unticked";
  requireAllowed(card, done ? "ticked" : "unticked");
  await client.query(
    `UPDATE public.subtasks
     SET done_by = CASE WHEN $5 THEN $6::uuid END, done_at = CASE WHEN $5 THEN statement_timestamp() END
     WHERE org_id = $1 AND project_id = $2 AND card_id = $3 AND id = $4`,
    [orgId, projectId, card.id, subtaskId, done, userId],
  );
  await addEvents(context, projectId, [
    { cardId: card.id, action, detail: { subtask_id: subtask.id, title: subtask.title } },
  ]);
  const change: SubtaskChange = done
    ? { kind: "ticked", left: await countLeft(context, projectId, card) }
    : { kind: "unticked" };
  await moveByRule(context, projectId, card, statusAfterSubtaskChange(card, change), action);
  return readFullCard(context, projectId, number);
}

export async function removeSubtask(
  context: ActorContext,
  projectId: string,
  { number, subtaskId }: { number: number; subtaskId: string },
): Promise<FullCard> {
  const { client, orgId } = context;
  await lockProject(context, projectId);
  const card = await findCard(context, projectId, number);
  const subtask = await findSubtask(context, projectId, card, subtaskId);
  requireAllowed(card, "removed");
  await client.query(
    `DELETE FROM public.subtasks
     WHERE org_id = $1 AND project_id = $2 AND card_id = $3 AND id = $4`,
    [orgId, projectId, card.id, subtaskId],
  );
  await addEvents(context, projectId, [
    {
      cardId: card.id,
      action: "subtask_removed",
      detail: { subtask_id: subtask.id, title: subtask.title },
    },
  ]);
  return readFullCard(context, projectId, number);
}

function requireAllowed(card: CardRow, kind: SubtaskChange["kind"]): void {
  const rejection = checkSubtaskChange(card, kind);
  if (rejection) throw new CardRejectedError([{ ...rejection, number: card.number }]);
}

async function findSubtask(
  { client, orgId }: OrgContext,
  projectId: string,
  card: CardRow,
  subtaskId: string,
): Promise<{ id: string; title: string; done: boolean }> {
  const { rows } = await client.query<{ id: string; title: string; done: boolean }>(
    `SELECT id, title, done_at IS NOT NULL AS done FROM public.subtasks
     WHERE org_id = $1 AND project_id = $2 AND card_id = $3 AND id = $4`,
    [orgId, projectId, card.id, subtaskId],
  );
  if (!rows[0]) throw new SubtaskNotFoundError();
  return rows[0];
}

async function countLeft(
  { client, orgId }: OrgContext,
  projectId: string,
  card: CardRow,
): Promise<number> {
  const { rows } = await client.query<{ left: number }>(
    `SELECT count(*)::integer AS left FROM public.subtasks
     WHERE org_id = $1 AND project_id = $2 AND card_id = $3 AND done_at IS NULL`,
    [orgId, projectId, card.id],
  );
  return rows[0]?.left ?? 0;
}
