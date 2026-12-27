import { type CardChange, readCardChange } from "../domain/card-events.ts";
import { findCard, toText } from "./cards.ts";
import type { OrgContext } from "./with-org.ts";

export type HistoryPoint = { at: string; id: string };
export type HistoryEvent = {
  id: string;
  at: string;
  actor: { kind: "user" | "agent"; name: string };
  /** null เมื่อเป็นชนิดที่ไม่รู้จักหรือข้อมูลไม่ครบ */
  change: CardChange | null;
};
export type HistoryPage = { events: HistoryEvent[]; next: HistoryPoint | null };

type EventRow = {
  id: string;
  at: string;
  actor_kind: "user" | "agent";
  actor_name: string;
  action: string;
  detail: unknown;
  assignee: string | null;
};

/** ประวัติของการ์ดที่ยังไม่ถูกลบ จากใหม่ไปเก่า readAfter ทำงานหลังรู้แล้วว่ามีการ์ดนี้ */
export async function listCardEvents(
  context: OrgContext,
  projectId: string,
  number: number,
  { readAfter, limit }: { readAfter: () => HistoryPoint | null; limit: number },
): Promise<HistoryPage> {
  const { client, orgId } = context;
  const card = await findCard(context, projectId, number);
  const after = readAfter();
  // รายการเอาผู้รับผิดชอบออกเก็บแค่รหัส จึงใช้ชื่อจากตอนที่มอบหมายให้คนนั้นครั้งล่าสุด
  // เทียบรหัสเป็นข้อความ แถวที่ข้อมูลเสียจึงไม่ทำให้ทั้งหน้าผิดพลาด
  const { rows } = await client.query<EventRow>(
    `SELECT e.id, ${toText("e.at")} AS at, e.actor_kind, e.actor_name, e.action, e.detail,
       CASE WHEN e.action = 'card_unassigned' THEN (
         SELECT a.detail->>'name' FROM public.events a
         WHERE a.org_id = $1 AND a.project_id = $2 AND a.card_id = $3
           AND a.action = 'card_assigned' AND a.detail->>'user_id' = e.detail->>'user_id'
           AND a.at <= e.at
         ORDER BY a.at DESC, a.id DESC LIMIT 1
       ) END AS assignee
     FROM public.events e
     WHERE e.org_id = $1 AND e.project_id = $2 AND e.card_id = $3
       AND ($4::timestamptz IS NULL OR (e.at, e.id) < ($4::timestamptz, $5::uuid))
     ORDER BY e.at DESC, e.id DESC LIMIT $6`,
    [orgId, projectId, card.id, after?.at ?? null, after?.id ?? null, limit + 1],
  );
  const shown = rows.slice(0, limit);
  const last = rows.length > limit ? shown.at(-1) : undefined;
  return {
    events: shown.map(({ id, at, actor_kind, actor_name, action, detail, assignee }) => ({
      id,
      at,
      actor: { kind: actor_kind, name: actor_name },
      change: readCardChange(action, detail, assignee),
    })),
    next: last ? { at: last.at, id: last.id } : null,
  };
}
