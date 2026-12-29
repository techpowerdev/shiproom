import type { Rejection } from "../domain/card-rules.ts";
import { SPRINT_DONE, type SprintStatus } from "../domain/sprints.ts";
import type { OrgContext } from "./with-org.ts";

/** วันที่เป็นข้อความ YYYY-MM-DD ห้ามแปลงเป็น Date เพราะเขตเวลาทำให้เลื่อนวัน */
export type Sprint = {
  id: string;
  name: string;
  goal: string;
  starts_on: string;
  ends_on: string;
  status: SprintStatus;
  version: number;
};
export type SprintFields = Pick<Sprint, "name" | "goal" | "starts_on" | "ends_on">;

/** ไม่มีสปรินต์นี้ในโปรเจกต์ ตั้งใจไม่บอกว่ามีอยู่ที่อื่นหรือไม่ */
export class SprintNotFoundError extends Error {
  constructor() {
    super("ไม่พบสปรินต์");
  }
}

/** ผิดกติกา ไม่มีอะไรเปลี่ยน */
export class SprintRejectedError extends Error {
  readonly rejection: Rejection;
  constructor(rejection: Rejection) {
    super(rejection.message);
    this.rejection = rejection;
  }
}

export const SPRINT = `s.id, s.name, s.goal, s.starts_on::text AS starts_on,
  s.ends_on::text AS ends_on, s.status, s.version`;

/** ถ้าจะแก้หรือย้ายการ์ดเข้า ต้องเรียก lockProject ก่อน */
export async function findSprint(
  { client, orgId }: OrgContext,
  projectId: string,
  sprintId: string,
): Promise<Sprint> {
  const { rows } = await client.query<Sprint>(
    `SELECT ${SPRINT} FROM public.sprints s
     WHERE s.org_id = $1 AND s.project_id = $2 AND s.id = $3`,
    [orgId, projectId, sprintId],
  );
  if (!rows[0]) throw new SprintNotFoundError();
  return rows[0];
}

/** สปรินต์ที่รับการ์ดได้ */
export async function findOpenSprint(
  context: OrgContext,
  projectId: string,
  sprintId: string,
): Promise<Sprint> {
  const sprint = await findSprint(context, projectId, sprintId);
  if (sprint.status === "done") throw new SprintRejectedError(SPRINT_DONE);
  return sprint;
}

/** สปรินต์ที่ยังไม่จบ ที่กำลังรันมาก่อน แล้วตามวันเริ่ม */
export async function listOpenSprints(
  { client, orgId }: OrgContext,
  projectId: string,
): Promise<Pick<Sprint, "id" | "name" | "status">[]> {
  const { rows } = await client.query<Pick<Sprint, "id" | "name" | "status">>(
    `SELECT id, name, status FROM public.sprints
     WHERE org_id = $1 AND project_id = $2 AND status <> 'done'
     ORDER BY status = 'running' DESC, starts_on, created_at, id`,
    [orgId, projectId],
  );
  return rows;
}

/** วันนี้ตามเขตเวลาขององค์กร คำสั่งต้องอ่านหลังได้ล็อก ที่รอข้ามเที่ยงคืนจึงได้วันใหม่ */
export async function readToday({ client, orgId }: OrgContext): Promise<string> {
  const { rows } = await client.query<{ today: string }>(
    `SELECT (statement_timestamp() AT TIME ZONE time_zone)::date::text AS today
     FROM public.organizations WHERE id = $1`,
    [orgId],
  );
  if (!rows[0]) throw new Error("อ่านเขตเวลาขององค์กรไม่ได้");
  return rows[0].today;
}
