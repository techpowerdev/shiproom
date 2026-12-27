import type { RestartCause } from "../domain/card-events.ts";
import { type ActorContext, addEvents } from "./events.ts";

/** ล้างติ๊กของการ์ด QA เพื่อเริ่มตรวจใหม่ ใบที่ไม่มีติ๊กไม่มีรายการในประวัติ */
export async function clearQaTicks(
  context: ActorContext,
  projectId: string,
  qaCardIds: string[],
  cause: RestartCause,
): Promise<void> {
  const { rows } = await context.client.query<{
    card_id: string;
    subtasks: { subtask_id: string; title: string }[];
  }>(
    `WITH cleared AS (
       UPDATE public.subtasks SET done_by = NULL, done_at = NULL
       WHERE org_id = $1 AND project_id = $2 AND card_id = ANY ($3::uuid[]) AND done_at IS NOT NULL
       RETURNING card_id, id, title, position
     )
     SELECT card_id,
       json_agg(json_build_object('subtask_id', id, 'title', title) ORDER BY position) AS subtasks
     FROM cleared GROUP BY card_id`,
    [context.orgId, projectId, qaCardIds],
  );
  await addEvents(
    context,
    projectId,
    rows.map(({ card_id, subtasks }) => ({
      cardId: card_id,
      action: "qa_checks_cleared",
      detail: { subtasks, cause },
    })),
  );
}
