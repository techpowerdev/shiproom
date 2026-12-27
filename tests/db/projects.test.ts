import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, expect, inject, test } from "vitest";
import { createCard, OpenCardLimitError } from "../../src/db/cards.ts";
import { createPool } from "../../src/db/pool.ts";
import { createProject } from "../../src/db/projects.ts";
import { withOrg } from "../../src/db/with-org.ts";
import { joinOrg, newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { addCard, newProject } from "../support/projects.ts";

const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const owner = new pg.Pool({ connectionString: migrateUrl });
afterAll(() => Promise.all([pool.end(), owner.end()]));

let user: TestUser;
let orgId: string;
beforeEach(async () => {
  user = await signIn(pool);
  orgId = await newOrgId(pool, user);
});

const inOrg = <T>(work: Parameters<typeof withOrg<T>>[3]) => withOrg(pool, orgId, user.id, work);
const statusesOf = (outcomes: { result: string }[]) => outcomes.map(({ result }) => result).sort();

test("เหลืออีกหนึ่งก่อนครบเพดานโปรเจกต์ ส่งพร้อมกันสำเร็จแค่หนึ่ง และส่งซ้ำได้ผลเดิม (AC-11)", async () => {
  await newProject(pool, user, orgId, "AAA");
  const create = (key: string) =>
    inOrg((context) => createProject(context, { name: "ชื่อ", key, limit: 2 }));
  const outcomes = await Promise.all(["BB1", "BB2", "BB3"].map(create));
  expect(statusesOf(outcomes)).toEqual(["created", "limit", "limit"]);

  const created = outcomes.find(({ result }) => result === "created");
  if (created?.result !== "created") throw new Error("ไม่มีตัวที่สร้างสำเร็จ");
  expect(await create(created.project.key)).toEqual({ ...created, result: "existing" });
});

test("เหลืออีกหนึ่งก่อนครบเพดานการ์ด ส่งพร้อมกันสำเร็จแค่หนึ่ง การ์ดที่เสร็จไม่นับ (AC-11)", async () => {
  const { id } = await newProject(pool, user, orgId, "AAA");
  await addCard(pool, user, orgId, id);
  await addCard(pool, user, orgId, id);
  await owner.query(
    "UPDATE cards SET status = 'done', done_at = now() WHERE project_id = $1 AND number = 1",
    [id],
  );

  const keys = [randomUUID(), randomUUID(), randomUUID()];
  const create = (createKey: string) =>
    inOrg((context) =>
      createCard({ ...context, actorName: "ก" }, id, {
        title: "ใหม่",
        type: "general",
        sprintId: null,
        withQa: false,
        createKey,
        limit: 2,
      }),
    ).catch((error: unknown) => {
      if (error instanceof OpenCardLimitError) return { result: "limit" };
      throw error;
    });
  const outcomes = await Promise.all(keys.map(create));
  expect(statusesOf(outcomes)).toEqual(["created", "limit", "limit"]);

  const index = outcomes.findIndex(({ result }) => result === "created");
  expect((await create(keys[index] as string)).result).toBe("existing");
  // คำขอที่ถูกปฏิเสธต้องไม่กินเลข
  const { rows } = await owner.query("SELECT last_card_no FROM projects WHERE id = $1", [id]);
  expect(rows[0].last_card_no).toBe(3);
});

test("BR-08 บันทึกประวัติไม่ได้แล้วต้องไม่มีการ์ด (AC-10)", async () => {
  const { id } = await newProject(pool, user, orgId, "AAA");
  // ทำให้การเพิ่มประวัติของชื่อนี้ล้มเหลว โดยไม่กระทบเทสต์อื่นที่ใช้ฐานข้อมูลเดียวกัน
  await owner.query(`
    CREATE FUNCTION fail_event() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'event failed'; END $$;
    REVOKE ALL ON FUNCTION fail_event() FROM PUBLIC;
    CREATE TRIGGER fail_event BEFORE INSERT ON events FOR EACH ROW
      WHEN (NEW.actor_name = 'ประวัติล้มเหลว') EXECUTE FUNCTION fail_event();`);
  await expect(
    inOrg((context) =>
      createCard({ ...context, actorName: "ประวัติล้มเหลว" }, id, {
        title: "ใหม่",
        type: "build",
        sprintId: null,
        withQa: false,
        createKey: "k",
        limit: 10,
      }),
    ),
  ).rejects.toThrow("event failed");
  await owner.query("DROP TRIGGER fail_event ON events; DROP FUNCTION fail_event()");
  expect((await owner.query("SELECT 1 FROM cards WHERE project_id = $1", [id])).rowCount).toBe(0);
  expect((await addCard(pool, user, orgId, id)).number).toBe(1);
});

test("BR-08 บัญชีของแอปแก้ ลบ กำหนดเวลา หรืออ่านรหัสผู้ทำในประวัติไม่ได้ (AC-10, board/003 AC-9)", async () => {
  const { id } = await newProject(pool, user, orgId, "AAA");
  await addCard(pool, user, orgId, id);
  for (const sql of [
    "UPDATE events SET actor_name = 'x'",
    "DELETE FROM events",
    "TRUNCATE events",
    "SELECT * FROM events",
    "SELECT actor_id FROM events",
    "INSERT INTO events (at) VALUES (now())",
    "DELETE FROM cards",
    "UPDATE cards SET number = 9",
    "UPDATE cards SET type = 'general'",
    "UPDATE cards SET checks_card_id = NULL",
    "UPDATE cards SET create_key = 'x'",
    "UPDATE subtasks SET title = 'x'",
    "UPDATE subtask_requests SET key = 'x'",
    "DELETE FROM subtask_requests",
    "UPDATE projects SET key = 'XX'",
    "DELETE FROM projects",
  ]) {
    await expect(
      inOrg(({ client }) => client.query(sql)),
      sql,
    ).rejects.toThrow("permission denied");
  }
});

test("การ์ดและโปรเจกต์ชี้ข้ามองค์กรไม่ได้แม้เขียน SQL ตรง (AC-12)", async () => {
  const other = await signIn(pool);
  const otherOrg = await newOrgId(pool, other);
  const theirs = await newProject(pool, other, otherOrg, "BBB");
  const insertCard = (org: string) =>
    inOrg(({ client }) =>
      client.query(
        `INSERT INTO cards (org_id, project_id, number, type, title, position, create_key, create_hash)
         VALUES ($1, $2, 9, 'build', 'x', 1, 'k', sha256('x'))`,
        [org, theirs.id],
      ),
    );
  await expect(insertCard(orgId)).rejects.toThrow("foreign key");
  await expect(insertCard(otherOrg)).rejects.toThrow("row-level security");
  await expect(
    inOrg(({ client }) =>
      client.query("INSERT INTO projects (org_id, name, key) VALUES ($1, 'x', 'XX')", [otherOrg]),
    ),
  ).rejects.toThrow("row-level security");
  const seen = await inOrg(({ client }) => client.query("SELECT 1 FROM projects"));
  expect(seen.rowCount).toBe(0);
});

test("board/002 มอบหมายคนนอกองค์กรไม่ได้ และออกจากองค์กรแล้วไม่เหลือผู้รับผิดชอบ (AC-12)", async () => {
  const { id } = await newProject(pool, user, orgId, "AAA");
  await addCard(pool, user, orgId, id);
  const other = await signIn(pool, { email: `${randomUUID()}@example.com` });
  const assign = () =>
    inOrg(({ client }) =>
      client.query("UPDATE cards SET assignee_user_id = $1 WHERE project_id = $2", [other.id, id]),
    );
  await expect(assign()).rejects.toThrow("foreign key");
  await joinOrg(pool, user, orgId, other);
  await assign();
  await owner.query("DELETE FROM memberships WHERE org_id = $1 AND user_id = $2", [
    orgId,
    other.id,
  ]);
  const { rows } = await owner.query(
    "SELECT org_id, assignee_user_id FROM cards WHERE project_id = $1",
    [id],
  );
  expect(rows).toEqual([{ org_id: orgId, assignee_user_id: null }]);
});

test("board/002 งานย่อยชี้ข้ามองค์กรไม่ได้แม้เขียน SQL ตรง (AC-19)", async () => {
  const other = await signIn(pool);
  const otherOrg = await newOrgId(pool, other);
  const theirs = await newProject(pool, other, otherOrg, "BBB");
  await addCard(pool, other, otherOrg, theirs.id);
  const { rows } = await owner.query("SELECT id FROM cards WHERE project_id = $1", [theirs.id]);
  for (const [table, columns, values] of [
    ["subtasks", "title, position", "'x', 1"],
    ["subtask_requests", "key, hash", "'k', sha256('x')"],
  ]) {
    const insert = (org: string) =>
      inOrg(({ client }) =>
        client.query(
          `INSERT INTO ${table} (org_id, project_id, card_id, ${columns}) VALUES ($1, $2, $3, ${values})`,
          [org, theirs.id, rows[0].id],
        ),
      );
    await expect(insert(orgId)).rejects.toThrow("foreign key");
    await expect(insert(otherOrg)).rejects.toThrow("row-level security");
  }
});

test("บัญชีของแอปอ่านประวัติได้เฉพาะคอลัมน์ที่ตั้งใจและองค์กรที่ตั้งไว้ (board/003 AC-9)", async () => {
  const { id } = await newProject(pool, user, orgId, "AAA");
  await addCard(pool, user, orgId, id);
  const other = await newOrgId(pool, user);
  const otherProject = await newProject(pool, user, other, "BBB");
  await addCard(pool, user, other, otherProject.id);

  const { rows } = await owner.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'events'
       AND has_column_privilege('shiproom_app', 'public.events', column_name, 'SELECT')
     ORDER BY 1`,
  );
  expect(rows.map(({ column_name }) => column_name)).toEqual([
    "action",
    "actor_kind",
    "actor_name",
    "at",
    "card_id",
    "detail",
    "id",
    "org_id",
    "project_id",
  ]);
  const seen = await inOrg(({ client }) => client.query("SELECT DISTINCT org_id FROM events"));
  expect(seen.rows).toEqual([{ org_id: orgId }]);
  expect((await pool.query("SELECT id FROM events")).rows).toEqual([]);
});

test("qa/001 หาการ์ดด้วยคีย์เต็มไม่ไล่ทั้งโปรเจกต์ แม้มีหลายองค์กร", async () => {
  const client = await owner.connect();
  try {
    // ANALYZE เห็นแถวของ transaction นี้ แถวและสถิติของคอลัมน์หายตอน ROLLBACK
    await client.query("BEGIN");
    await client.query(
      `CREATE TEMP TABLE many ON COMMIT DROP AS
         SELECT n, gen_random_uuid() AS org_id, gen_random_uuid() AS project_id
         FROM generate_series(1, 300) n;
       INSERT INTO organizations (id, name, created_by, create_key)
         SELECT m.org_id, 'x', o.created_by, gen_random_uuid()
         FROM many m, (SELECT created_by FROM organizations WHERE id = '${orgId}') o;
       INSERT INTO projects (org_id, id, name, key) SELECT org_id, project_id, 'x', 'XX' FROM many;
       INSERT INTO cards (org_id, project_id, number, type, title, position, create_key, create_hash)
         SELECT org_id, project_id, c, 'build', 'x', c, c::text, sha256('x')
         FROM many, generate_series(1, CASE WHEN n = 1 THEN 5000 ELSE 5 END) c;
       ANALYZE cards;
       SET LOCAL plan_cache_mode = force_generic_plan;
       PREPARE find_card (uuid, uuid, uuid) AS
         SELECT 1 FROM cards WHERE org_id = $1 AND project_id = $2 AND id = $3 FOR KEY SHARE`,
    );
    const { rows } = await client.query<{ "QUERY PLAN": string }>(
      `EXPLAIN (COSTS OFF)
       EXECUTE find_card (gen_random_uuid(), gen_random_uuid(), gen_random_uuid())`,
    );
    expect(rows.map((row) => row["QUERY PLAN"]).join("\n")).toContain("cards_pkey");
  } finally {
    await client.query("ROLLBACK");
    await client.query("DEALLOCATE ALL");
    client.release();
  }
});
