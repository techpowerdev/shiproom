import { randomUUID } from "node:crypto";
import pg from "pg";
import { LOCAL_ADMIN_URL, parseLocalUrl } from "../../src/db/local-database.ts";

/** ฐานข้อมูลของ e2e-server ใช้เตรียมข้อมูลที่ยังสร้างผ่านหน้าจอไม่ได้ */
export async function queryE2eDatabase(sql: string, values: unknown[]): Promise<object[]> {
  const url = parseLocalUrl(LOCAL_ADMIN_URL);
  url.pathname = "/shiproom_test_e2e";
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    return (await client.query(sql, values)).rows;
  } finally {
    await client.end();
  }
}

type SeedCard = {
  title: string;
  status?: string;
  type?: string;
  /** ลำดับของงานสร้างในชุดเดียวกัน นับจาก 1 ต้องมีเมื่อเป็นการ์ด QA */
  checks?: number;
};

/** ให้โปรเจกต์มีสปรินต์ที่รันอยู่ โดยไม่ต้องวางและเริ่มผ่านหน้าจอ */
export const seedRunningSprint = (orgId: string, key: string, name: string) =>
  queryE2eDatabase(
    `INSERT INTO sprints (org_id, project_id, name, goal, starts_on, ends_on, status, started_at,
       create_key, create_hash)
     SELECT org_id, id, $3, '', (now() AT TIME ZONE 'Asia/Bangkok')::date,
       (now() AT TIME ZONE 'Asia/Bangkok')::date + 13, 'running', now(), 'seed', sha256('seed')
     FROM projects WHERE org_id = $1 AND key = $2`,
    [orgId, key, name],
  );

/**
 * เพิ่มการ์ดหลายใบตรงๆ แถวละหนึ่งสถานะ โดยไม่ผ่านขีดจำกัดของ API
 * เข้าสปรินต์ที่กำลังรัน ถ้าไม่มีเข้า Backlog เหมือนกดเพิ่มจากบอร์ด
 */
export async function seedCards(orgId: string, key: string, cards: SeedCard[]): Promise<void> {
  const ids = cards.map(() => randomUUID());
  const rows = cards.map(({ checks, ...card }, index) => ({
    ...card,
    id: ids[index],
    checks: checks && ids[checks - 1],
  }));
  await queryE2eDatabase(
    `WITH project AS (
       UPDATE projects SET last_card_no = last_card_no + $3
       WHERE org_id = $1 AND key = $2
       RETURNING org_id, id, last_card_no - $3 AS last_no
     )
     INSERT INTO cards (org_id, project_id, id, number, type, title, status, done_at, position,
       create_key, create_hash, checks_card_id, sprint_id)
     SELECT org_id, project.id, (card->>'id')::uuid, last_no + n, coalesce(card->>'type', 'build'),
            card->>'title', coalesce(card->>'status', 'todo'),
            CASE card->>'status' WHEN 'done' THEN now() END, last_no + n, gen_random_uuid(),
            sha256('seed'), (card->>'checks')::uuid,
            (SELECT s.id FROM sprints s WHERE s.project_id = project.id AND s.status = 'running')
     FROM project, jsonb_array_elements($4::jsonb) WITH ORDINALITY AS list (card, n)`,
    [orgId, key, cards.length, JSON.stringify(rows)],
  );
}
