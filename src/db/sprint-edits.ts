import { createHash } from "node:crypto";
import { checkSprintDelete, checkSprintEdit } from "../domain/sprints.ts";
import { returnToBacklog } from "./card-schedule.ts";
import type { ActorContext } from "./events.ts";
import { lockProject } from "./projects.ts";
import {
  findOpenSprint,
  findSprint,
  listOpenSprints,
  type Sprint,
  type SprintFields,
  SprintRejectedError,
} from "./sprints.ts";
import type { OrgContext } from "./with-org.ts";

/** วันนี้ตามเขตเวลาขององค์กร อ่านหลังได้ล็อก คำสั่งที่รอข้ามเที่ยงคืนจึงได้วันใหม่ */
async function readToday({ client, orgId }: OrgContext): Promise<string> {
  const { rows } = await client.query<{ today: string }>(
    `SELECT (statement_timestamp() AT TIME ZONE time_zone)::date::text AS today
     FROM public.organizations WHERE id = $1`,
    [orgId],
  );
  if (!rows[0]) throw new Error("อ่านเขตเวลาขององค์กรไม่ได้");
  return rows[0].today;
}

export type CreateSprintResult =
  { result: "created" | "existing" | "idempotency_mismatch"; sprint: Sprint } | { result: "limit" };

export async function createSprint(
  context: OrgContext,
  projectId: string,
  { createKey, limit, ...fields }: SprintFields & { createKey: string; limit: number },
): Promise<CreateSprintResult> {
  const { client, orgId, userId } = context;
  await lockProject(context, projectId);

  const { name, goal, starts_on, ends_on } = fields;
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([userId, name, goal, starts_on, ends_on]))
    .digest();
  const { rows: sameKey } = await client.query<{ id: string; is_same: boolean }>(
    `SELECT id, create_hash = $4 AS is_same FROM public.sprints
     WHERE org_id = $1 AND project_id = $2 AND create_key = $3`,
    [orgId, projectId, createKey, fingerprint],
  );
  if (sameKey[0]) {
    const { id, is_same } = sameKey[0];
    return {
      result: is_same ? "existing" : "idempotency_mismatch",
      sprint: await findSprint(context, projectId, id),
    };
  }

  const { rows: counts } = await client.query<{ planned: number }>(
    `SELECT count(*)::integer AS planned FROM public.sprints
     WHERE org_id = $1 AND project_id = $2 AND status = 'planned'`,
    [orgId, projectId],
  );
  if ((counts[0]?.planned ?? 0) >= limit) return { result: "limit" };

  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO public.sprints
       (org_id, project_id, name, goal, starts_on, ends_on, create_key, create_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [orgId, projectId, name, goal, starts_on, ends_on, createKey, fingerprint],
  );
  if (!rows[0]) throw new Error("สร้างสปรินต์แล้วไม่ได้แถวกลับมา");
  return { result: "created", sprint: await findSprint(context, projectId, rows[0].id) };
}

export async function updateSprint(
  context: OrgContext,
  projectId: string,
  { id, version, ...next }: SprintFields & { id: string; version: number },
): Promise<{ result: "saved" | "stale"; sprint: Sprint }> {
  const { client, orgId } = context;
  await lockProject(context, projectId);
  const current = await findSprint(context, projectId, id);
  const isSame =
    current.name === next.name &&
    current.goal === next.goal &&
    current.starts_on === next.starts_on &&
    current.ends_on === next.ends_on;
  // ส่งซ้ำหรือแก้ได้ค่าเดียวกันถือว่าสำเร็จ แม้ version เก่า
  if (isSame) return { result: "saved", sprint: current };
  if (current.version !== version) return { result: "stale", sprint: current };
  const rejection = checkSprintEdit(current, next, await readToday(context));
  if (rejection) throw new SprintRejectedError(rejection);

  await client.query(
    `UPDATE public.sprints
     SET name = $4, goal = $5, starts_on = $6, ends_on = $7, version = version + 1
     WHERE org_id = $1 AND project_id = $2 AND id = $3`,
    [orgId, projectId, id, next.name, next.goal, next.starts_on, next.ends_on],
  );
  return { result: "saved", sprint: await findSprint(context, projectId, id) };
}

/** ลบสปรินต์ที่ยังไม่เริ่ม การ์ดทุกใบกลับไป Backlog */
export async function deleteSprint(
  context: ActorContext,
  projectId: string,
  sprintId: string,
): Promise<void> {
  const { client, orgId } = context;
  await lockProject(context, projectId);
  const sprint = await findSprint(context, projectId, sprintId);
  const rejection = checkSprintDelete(sprint.status);
  if (rejection) throw new SprintRejectedError(rejection);

  await returnToBacklog(context, projectId, sprint);
  const { rowCount } = await client.query(
    `DELETE FROM public.sprints
     WHERE org_id = $1 AND project_id = $2 AND id = $3 AND status = 'planned'`,
    [orgId, projectId, sprintId],
  );
  if (rowCount !== 1) throw new Error("ลบสปรินต์แล้วไม่มีแถวหายไป");
}

export type StartSprintResult =
  | { result: "started" | "already_started" | "stale"; sprint: Sprint }
  | { result: "day_changed"; today: string };

/** starts_on คือวันนี้ตามที่หน้าจอแสดงก่อนยืนยัน */
export async function startSprint(
  context: OrgContext,
  projectId: string,
  {
    id,
    version,
    starts_on,
    ends_on,
  }: { id: string; version: number; starts_on: string; ends_on: string },
): Promise<StartSprintResult> {
  const { client, orgId, userId } = context;
  await lockProject(context, projectId);
  const sprint = await findOpenSprint(context, projectId, id);
  // ตรวจก่อนอย่างอื่น การส่งซ้ำจึงสำเร็จแม้ข้ามวันแล้ว
  if (sprint.status === "running") {
    const isSame = sprint.starts_on === starts_on && sprint.ends_on === ends_on;
    return { result: isSame ? "started" : "already_started", sprint };
  }
  if (sprint.version !== version) return { result: "stale", sprint };

  const running = (await listOpenSprints(context, projectId)).find(
    ({ status }) => status === "running",
  );
  if (running) {
    throw new SprintRejectedError({
      reason: "another_sprint_running",
      rule: "BR-09",
      message: `${running.name} กำลังรันอยู่ แต่ละโปรเจกต์รันได้ทีละสปรินต์ ต้องจบอันนั้นก่อน`,
    });
  }
  const { rowCount: hasCard } = await client.query(
    `SELECT 1 FROM public.cards
     WHERE org_id = $1 AND project_id = $2 AND sprint_id = $3 AND deleted_at IS NULL LIMIT 1`,
    [orgId, projectId, id],
  );
  if (!hasCard) {
    throw new SprintRejectedError({
      reason: "sprint_empty",
      message: "เพิ่มการ์ดอย่างน้อยหนึ่งใบก่อนเริ่ม",
    });
  }
  const today = await readToday(context);
  if (starts_on !== today) return { result: "day_changed", today };

  await client.query(
    `UPDATE public.sprints
     SET status = 'running', starts_on = $4, ends_on = $5, version = version + 1,
       started_at = statement_timestamp(), started_by = $6
     WHERE org_id = $1 AND project_id = $2 AND id = $3`,
    [orgId, projectId, id, starts_on, ends_on, userId],
  );
  return { result: "started", sprint: await findSprint(context, projectId, id) };
}
