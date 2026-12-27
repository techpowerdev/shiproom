import type { RecordedChange } from "../domain/card-events.ts";
import { actorNameInHistory } from "../domain/cards.ts";
import type { ActorContext } from "./events.ts";
import { AccessDeniedError, deleteMembership } from "./invites.ts";
import { lockAllProjects } from "./projects.ts";
import type { Role } from "./with-org.ts";

export class MemberIsOwnerError extends Error {
  constructor() {
    super("เจ้าขององค์กรออกไม่ได้");
  }
}

/** เอาสมาชิกออก และเอาชื่อคนนั้นออกจากการ์ดทุกใบขององค์กร ผู้เรียกต้องตรวจบทบาทของผู้ทำก่อน */
export async function removeMember(
  context: ActorContext & { hash: Buffer },
  targetId: string,
): Promise<void> {
  const { client, orgId, userId, actorName } = context;
  // ตรวจก่อนล็อก คำสั่งที่จะไม่สำเร็จอยู่แล้วจึงไม่ทำให้ทุกบอร์ดหยุดรอ
  const { rows } = await client.query<{ role: Role }>(
    "SELECT role FROM public.memberships WHERE org_id = $1 AND user_id = $2",
    [orgId, targetId],
  );
  if (!rows[0]) throw new AccessDeniedError("not_found");
  if (rows[0].role === "owner") throw new MemberIsOwnerError();

  const change: RecordedChange = {
    action: "card_unassigned",
    detail: { user_id: targetId, cause: "member_removed" },
  };
  await lockAllProjects(context);
  // รวมการ์ดที่ลบแล้ว เพราะกู้คืนได้ และทำในคำสั่งเดียวเพราะอาจมีหลายพันใบ
  await client.query(
    `WITH unassigned AS (
       UPDATE public.cards SET assignee_user_id = NULL
       WHERE org_id = $1 AND assignee_user_id = $2 RETURNING project_id, id
     )
     INSERT INTO public.events
       (org_id, project_id, card_id, actor_kind, actor_id, actor_name, action, detail)
     SELECT $1, project_id, id, 'user', $3, $4, $5, $6 FROM unassigned`,
    [orgId, targetId, userId, actorNameInHistory(actorName), change.action, change.detail],
  );

  // ฐานข้อมูลตรวจ session และบทบาทซ้ำหลังได้ล็อก ผลอื่นต้องย้อนการแก้การ์ดด้วยเสมอ
  const result = await deleteMembership(context, targetId);
  if (result !== "removed") throw new MemberIsOwnerError();
}
