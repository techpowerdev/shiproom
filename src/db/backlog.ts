import { CARD, type Card } from "./cards.ts";
import { SPRINT, type Sprint } from "./sprints.ts";
import type { OrgContext } from "./with-org.ts";

export type Backlog = {
  /** วันนี้ตามเขตเวลาขององค์กร */
  today: string;
  /** ที่ยังไม่จบ ที่กำลังรันมาก่อน แล้วตามวันเริ่ม */
  sprints: (Sprint & { done_total: number })[];
  /** ทุกใบที่ยังไม่เสร็จ sprint_id ว่างคือ Backlog */
  cards: (Card & { sprint_id: string | null })[];
  /** จำนวนที่เสร็จแล้วใน Backlog */
  done_total: number;
  /** สปรินต์ทุกสถานะที่ยังอยู่ ใช้เติมชื่อสปรินต์ถัดไป */
  sprint_count: number;
};

/** อ่านในคำสั่งเดียว การ์ดที่ย้ายระหว่างนี้จึงไม่หายหรือโผล่สองที่ */
export async function readBacklog(
  { client, orgId }: OrgContext,
  projectId: string,
): Promise<Backlog> {
  const { rows } = await client.query<Backlog>(
    `WITH done AS (
       SELECT sprint_id, count(*)::integer AS total FROM public.cards
       WHERE org_id = $1 AND project_id = $2 AND done_at IS NOT NULL AND deleted_at IS NULL
       GROUP BY sprint_id
     ), open_sprints AS (
       SELECT ${SPRINT}, coalesce(done.total, 0) AS done_total, s.created_at
       FROM public.sprints s LEFT JOIN done ON done.sprint_id = s.id
       WHERE s.org_id = $1 AND s.project_id = $2 AND s.status <> 'done'
     ), open_cards AS (
       SELECT ${CARD}, c.sprint_id, c.position FROM public.cards c
       WHERE c.org_id = $1 AND c.project_id = $2 AND c.status <> 'done' AND c.deleted_at IS NULL
     )
     SELECT (statement_timestamp() AT TIME ZONE o.time_zone)::date::text AS today,
       (SELECT coalesce(json_agg(to_jsonb(s) - 'created_at'
          ORDER BY s.status = 'running' DESC, s.starts_on, s.created_at, s.id), '[]')
        FROM open_sprints s) AS sprints,
       (SELECT coalesce(json_agg(to_jsonb(c) - 'position'
          ORDER BY array_position(ARRAY['todo', 'in_progress', 'review'], c.status),
            c.position, c.number), '[]')
        FROM open_cards c) AS cards,
       coalesce((SELECT total FROM done WHERE sprint_id IS NULL), 0) AS done_total,
       (SELECT count(*)::integer FROM public.sprints
        WHERE org_id = $1 AND project_id = $2) AS sprint_count
     FROM public.organizations o WHERE o.id = $1`,
    [orgId, projectId],
  );
  if (!rows[0]) throw new Error("อ่าน Backlog แล้วไม่ได้แถวกลับมา");
  return rows[0];
}
