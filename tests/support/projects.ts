import { randomUUID } from "node:crypto";
import type pg from "pg";
import { type Card, createCard } from "../../src/db/cards.ts";
import { createProject, type Project } from "../../src/db/projects.ts";
import { withOrg } from "../../src/db/with-org.ts";
import type { TestUser } from "./accounts.ts";

export async function newProject(
  pool: pg.Pool,
  user: Pick<TestUser, "id">,
  orgId: string,
  key: string,
  name = `โปรเจกต์ ${key}`,
): Promise<Project> {
  const outcome = await withOrg(pool, orgId, user.id, (context) =>
    createProject(context, { name, key, limit: 1000 }),
  );
  if (outcome.result !== "created") throw new Error(`สร้างโปรเจกต์ไม่สำเร็จ: ${outcome.result}`);
  return outcome.project;
}

export async function addCard(
  pool: pg.Pool,
  user: Pick<TestUser, "id">,
  orgId: string,
  projectId: string,
  title = "การ์ดทดสอบ",
): Promise<Card> {
  const outcome = await withOrg(pool, orgId, user.id, (context) =>
    createCard({ ...context, actorName: "ทดสอบ" }, projectId, {
      title,
      type: "build",
      sprintId: null,
      withQa: false,
      createKey: randomUUID(),
      limit: 1000,
    }),
  );
  if (outcome.result !== "created") throw new Error(`เพิ่มการ์ดไม่สำเร็จ: ${outcome.result}`);
  return outcome.card;
}

/**
 * ให้การ์ดทุกใบของโปรเจกต์อยู่ในสปรินต์ที่กำลังรัน บอร์ดจึงแสดงครบ (sprints/001)
 * ใช้กับเทสต์ที่ตรวจบอร์ดแต่ไม่ได้ตรวจที่อยู่ของการ์ด
 */
export async function putOnBoard(db: pg.Pool, projectId: string): Promise<void> {
  await db.query(
    `INSERT INTO sprints (org_id, project_id, name, goal, starts_on, ends_on, status, started_at,
       create_key, create_hash)
     SELECT org_id, id, 'รอบทดสอบ', '', current_date, current_date + 13, 'running', now(),
       'put-on-board', sha256('x')
     FROM projects WHERE id = $1 ON CONFLICT DO NOTHING`,
    [projectId],
  );
  await db.query(
    `UPDATE cards c SET sprint_id = s.id FROM sprints s
     WHERE s.project_id = $1 AND s.status = 'running' AND c.project_id = $1
       AND c.sprint_id IS NULL`,
    [projectId],
  );
}
