import { actorNameInHistory } from "../domain/cards.ts";
import { type Card, findCards, readCards } from "./cards.ts";
import { type ActorContext, addEvents } from "./events.ts";
import { listMembers } from "./invites.ts";
import { lockProject } from "./projects.ts";

/** ไม่ใช่สมาชิกขององค์กรนี้ ตั้งใจไม่บอกว่ามีบัญชีนั้นอยู่หรือไม่ */
export class NotAMemberError extends Error {
  constructor() {
    super("ไม่ใช่สมาชิกขององค์กร");
  }
}

type Assignment = { numbers: number[]; userId: string | null };

/** มอบหมายทุกใบให้คนเดียว หรือเอาผู้รับผิดชอบออกเมื่อ userId เป็น null */
export async function assignCards(
  context: ActorContext & { hash: Buffer },
  projectId: string,
  { numbers, userId }: Assignment,
): Promise<Card[]> {
  const { client, orgId } = context;
  await lockProject(context, projectId);
  const cards = await findCards(context, projectId, numbers);

  // อ่านหลังได้ล็อก คนที่เพิ่งถูกเอาออกจึงไม่ผ่าน
  const members = userId === null ? [] : await listMembers(context);
  const assignee = members.find(({ id }) => id === userId);
  if (userId !== null && !assignee) throw new NotAMemberError();

  const changing = cards.filter(({ assignee_id }) => assignee_id !== userId);
  if (changing.length > 0) {
    await client.query(
      `UPDATE public.cards SET assignee_user_id = $3
       WHERE org_id = $1 AND project_id = $2 AND id = ANY ($4::uuid[])`,
      [orgId, projectId, userId, changing.map(({ id }) => id)],
    );
    await addEvents(
      context,
      projectId,
      changing.map(({ id, assignee_id }) =>
        assignee
          ? {
              cardId: id,
              action: "card_assigned",
              detail: { user_id: assignee.id, name: actorNameInHistory(assignee.name) },
            }
          : {
              cardId: id,
              action: "card_unassigned",
              detail: { user_id: assignee_id, cause: "user" },
            },
      ),
    );
  }
  return readCards(context, projectId, numbers);
}
