import type { RecordedChange } from "../domain/card-events.ts";
import { actorNameInHistory } from "../domain/cards.ts";
import type { OrgContext } from "./with-org.ts";

/** ผู้ใช้ที่สั่ง actorName คือชื่อใน session */
export type ActorContext = OrgContext & { actorName: string };

export type CardEvent = { cardId: string } & RecordedChange;

/** บันทึกประวัติใน transaction เดียวกับการเปลี่ยนแปลง (BR-08) */
export async function addEvents(
  { client, orgId, userId, actorName }: ActorContext,
  projectId: string,
  events: CardEvent[],
): Promise<void> {
  if (events.length === 0) return;
  await client.query(
    `INSERT INTO public.events
       (org_id, project_id, card_id, actor_kind, actor_id, actor_name, action, detail)
     SELECT $1, $2, card_id, 'user', $3, $4, action, detail
     FROM unnest($5::uuid[], $6::text[], $7::jsonb[]) AS event (card_id, action, detail)`,
    [
      orgId,
      projectId,
      userId,
      actorNameInHistory(actorName),
      events.map(({ cardId }) => cardId),
      events.map(({ action }) => action),
      events.map(({ detail }) => JSON.stringify(detail ?? {})),
    ],
  );
}
