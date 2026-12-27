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

/** เพิ่มการ์ดหลายใบตรงๆ แถวละหนึ่งสถานะ โดยไม่ผ่านขีดจำกัดของ API */
export async function seedCards(
  orgId: string,
  key: string,
  cards: { title: string; status?: string; type?: string }[],
): Promise<void> {
  await queryE2eDatabase(
    `WITH project AS (
       UPDATE projects SET last_card_no = last_card_no + $3
       WHERE org_id = $1 AND key = $2
       RETURNING org_id, id, last_card_no - $3 AS last_no
     )
     INSERT INTO cards (org_id, project_id, number, type, title, status, done_at, position,
       create_key, create_hash)
     SELECT org_id, id, last_no + n, coalesce(card->>'type', 'build'), card->>'title',
            coalesce(card->>'status', 'todo'), CASE card->>'status' WHEN 'done' THEN now() END, last_no + n, gen_random_uuid(), sha256('seed')
     FROM project, jsonb_array_elements($4::jsonb) WITH ORDINALITY AS list (card, n)`,
    [orgId, key, cards.length, JSON.stringify(cards)],
  );
}
