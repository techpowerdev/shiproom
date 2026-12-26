import { type OrgContext, OrgNotFoundError } from "./with-org.ts";

export type Project = { id: string; key: string; name: string };

/** ไม่มีโปรเจกต์นี้ในองค์กร หรือเป็นขององค์กรอื่น */
export class ProjectNotFoundError extends Error {
  constructor() {
    super("ไม่พบโปรเจกต์");
  }
}

// คำขอที่รอล็อกถือการเชื่อมต่อไว้ จึงไม่ให้รอนานจนคนอื่นใช้ไม่ได้
export async function limitLockWait({ client }: OrgContext): Promise<void> {
  await client.query("SET LOCAL lock_timeout = '5s'");
}

/** รอคำสั่งอื่นนานเกินไป ไม่มีอะไรเปลี่ยนและส่งใหม่ได้ */
export class BusyError extends Error {
  constructor() {
    super("รอคำสั่งอื่นนานเกินไป");
  }
}

/** ให้การเพิ่มโปรเจกต์ในองค์กรเดียวกันเข้าทีละคำขอ แอปไม่มีสิทธิ์ล็อกแถวขององค์กร จึงใช้ล็อกแบบตั้งชื่อ */
async function lockProjectList({ client, orgId }: OrgContext): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('projects:' || $1, 0))", [
    orgId.toLowerCase(),
  ]);
}

const LOCK_ALL_TIMEOUT = "5s";

/**
 * ล็อกทุกโปรเจกต์ขององค์กร รวมถึงไม่ให้มีโปรเจกต์ใหม่ระหว่างนี้
 * ล็อกโปรเจกต์ก่อนองค์กรเสมอ ไม่อย่างนั้นสองคำสั่งอาจรอกันเอง
 */
export async function lockAllProjects(context: OrgContext): Promise<void> {
  const { client, orgId } = context;
  await limitLockWait(context);
  await lockProjectList(context);
  // lock_timeout นับต่อหนึ่งล็อก จึงต้องจำกัดเวลารวมด้วย แต่เฉพาะตอนรอล็อก
  const { rows } = await client.query<{ previous: string }>(
    "SELECT current_setting('statement_timeout') AS previous",
  );
  await client.query("SELECT set_config('statement_timeout', $1, true)", [LOCK_ALL_TIMEOUT]);
  try {
    await client.query(
      "SELECT 1 FROM public.projects WHERE org_id = $1 ORDER BY id FOR NO KEY UPDATE",
      [orgId],
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "57014") throw new BusyError();
    throw error;
  }
  await client.query("SELECT set_config('statement_timeout', $1, true)", [rows[0]?.previous]);
}

/**
 * ทุกคำสั่งที่แก้การ์ดเริ่มที่นี่ คำสั่งในโปรเจกต์เดียวกันจึงเข้าทีละคำขอ
 * ต้องอ่านข้อมูลหลังจากนี้เท่านั้น เพื่อให้เห็นผลของคำขอก่อนหน้า
 */
export async function lockProject(context: OrgContext, projectId: string): Promise<void> {
  const { client, orgId, userId } = context;
  await limitLockWait(context);
  const { rowCount } = await client.query(
    "SELECT 1 FROM public.projects WHERE org_id = $1 AND id = $2 FOR NO KEY UPDATE",
    [orgId, projectId],
  );
  if (!rowCount) throw new ProjectNotFoundError();
  // ผู้ทำอาจถูกเอาออกจากองค์กรระหว่างที่รอล็อก
  const { rowCount: isMember } = await client.query(
    "SELECT 1 FROM public.memberships WHERE org_id = $1 AND user_id = $2",
    [orgId, userId],
  );
  if (!isMember) throw new OrgNotFoundError();
}

export async function listProjects({ client, orgId }: OrgContext): Promise<Project[]> {
  const { rows } = await client.query<Project>(
    "SELECT id, key, name FROM public.projects WHERE org_id = $1 ORDER BY name, key",
    [orgId],
  );
  return rows;
}

export async function getProject(context: OrgContext, projectId: string): Promise<Project> {
  const { rows } = await context.client.query<Project>(
    "SELECT id, key, name FROM public.projects WHERE org_id = $1 AND id = $2",
    [context.orgId, projectId],
  );
  return found(rows[0]);
}

export type CreateProjectResult =
  { result: "created" | "existing" | "key_taken"; project: Project } | { result: "limit" };

export async function createProject(
  context: OrgContext,
  { name, key, limit }: { name: string; key: string; limit: number },
): Promise<CreateProjectResult> {
  const { client, orgId, userId } = context;
  await limitLockWait(context);
  await lockProjectList(context);

  const { rows: sameKey } = await client.query<Project & { is_mine: boolean }>(
    `SELECT id, key, name, created_by IS NOT DISTINCT FROM $3 AS is_mine
     FROM public.projects WHERE org_id = $1 AND key = $2`,
    [orgId, key, userId],
  );
  const taken = sameKey[0];
  if (taken) {
    const { is_mine, ...project } = taken;
    return { result: is_mine && project.name === name ? "existing" : "key_taken", project };
  }

  const { rows: counts } = await client.query<{ count: number }>(
    "SELECT count(*)::integer AS count FROM public.projects WHERE org_id = $1",
    [orgId],
  );
  if ((counts[0]?.count ?? 0) >= limit) return { result: "limit" };

  const { rows } = await client.query<Project>(
    `INSERT INTO public.projects (org_id, name, key, created_by) VALUES ($1, $2, $3, $4)
     RETURNING id, key, name`,
    [orgId, name, key, userId],
  );
  return { result: "created", project: found(rows[0]) };
}

export async function renameProject(
  context: OrgContext,
  projectId: string,
  name: string,
): Promise<Project> {
  await limitLockWait(context);
  const { rows } = await context.client.query<Project>(
    `UPDATE public.projects SET name = $3 WHERE org_id = $1 AND id = $2
     RETURNING id, key, name`,
    [context.orgId, projectId, name],
  );
  return found(rows[0]);
}

function found(project: Project | undefined): Project {
  if (!project) throw new ProjectNotFoundError();
  return project;
}
