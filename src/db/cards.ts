import { createHash } from "node:crypto";
import {
  actorNameInHistory,
  type CardStatus,
  type CardType,
  type CreatableCardType,
} from "../domain/cards.ts";
import { limitLockWait, ProjectNotFoundError } from "./projects.ts";
import type { OrgContext } from "./with-org.ts";

export type Card = { number: number; type: CardType; title: string; status: CardStatus };

export async function listCards({ client, orgId }: OrgContext, projectId: string): Promise<Card[]> {
  const { rows } = await client.query<Card>(
    `SELECT number, type, title, status FROM public.cards
     WHERE org_id = $1 AND project_id = $2 ORDER BY position, number`,
    [orgId, projectId],
  );
  return rows;
}

type NewCard = {
  title: string;
  type: CreatableCardType;
  createKey: string;
  /** ชื่อของผู้ใช้ใน session */
  actorName: string;
  limit: number;
};
export type CreateCardResult =
  { result: "created" | "existing" | "idempotency_mismatch"; card: Card } | { result: "limit" };

export async function createCard(
  context: OrgContext,
  projectId: string,
  { title, type, createKey, actorName, limit }: NewCard,
): Promise<CreateCardResult> {
  const { client, orgId, userId } = context;
  await limitLockWait(context);
  // ล็อกโปรเจกต์ก่อน แล้วจึงอ่านในคำสั่งถัดไป เพื่อให้เห็นผลของคำขอก่อนหน้า
  const { rowCount } = await client.query(
    "SELECT 1 FROM public.projects WHERE org_id = $1 AND id = $2 FOR NO KEY UPDATE",
    [orgId, projectId],
  );
  if (!rowCount) throw new ProjectNotFoundError();

  const fingerprint = createHash("sha256")
    .update(JSON.stringify([userId, type, title]))
    .digest();
  const { rows: sameKey } = await client.query<Card & { is_same: boolean }>(
    `SELECT number, type, title, status, create_hash = $4 AS is_same FROM public.cards
     WHERE org_id = $1 AND project_id = $2 AND create_key = $3`,
    [orgId, projectId, createKey, fingerprint],
  );
  if (sameKey[0]) {
    const { is_same, ...card } = sameKey[0];
    return { result: is_same ? "existing" : "idempotency_mismatch", card };
  }

  const { rows: counts } = await client.query<{ open: number; last_position: number }>(
    `SELECT count(*) FILTER (WHERE status <> 'done')::integer AS open,
       coalesce(max(position), 0) AS last_position
     FROM public.cards WHERE org_id = $1 AND project_id = $2`,
    [orgId, projectId],
  );
  const { open, last_position } = counts[0] ?? { open: 0, last_position: 0 };
  if (open >= limit) return { result: "limit" };

  const { rows } = await client.query<Card & { id: string }>(
    `WITH project AS (
       UPDATE public.projects SET last_card_no = last_card_no + 1
       WHERE org_id = $1 AND id = $2 RETURNING last_card_no
     )
     INSERT INTO public.cards
       (org_id, project_id, number, type, title, position, create_key, create_hash)
     SELECT $1, $2, last_card_no, $3, $4, $5, $6, $7 FROM project
     RETURNING id, number, type, title, status`,
    [orgId, projectId, type, title, last_position + 1, createKey, fingerprint],
  );
  if (!rows[0]) throw new Error("เพิ่มการ์ดแล้วไม่ได้แถวกลับมา");
  const { id, ...card } = rows[0];
  await client.query(
    `INSERT INTO public.events
       (org_id, project_id, card_id, actor_kind, actor_id, actor_name, action, detail)
     VALUES ($1, $2, $3, 'user', $4, $5, 'card_created', $6)`,
    [orgId, projectId, id, userId, actorNameInHistory(actorName), { type, title }],
  );
  return { result: "created", card };
}
