import pg from "pg";
import { afterAll, beforeAll, expect, inject, test } from "vitest";

const { appUrl, migrateUrl } = inject("database");
const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";

const owner = new pg.Client({ connectionString: migrateUrl });
const app = new pg.Client({ connectionString: appUrl });

// ตารางจำลองที่ใช้กฎเดียวกับ docs/architecture/DATABASE-SCHEMA.md
beforeAll(async () => {
  await owner.connect();
  await app.connect();
  await owner.query(`
    CREATE TABLE probe (org_id uuid NOT NULL, note text NOT NULL);
    ALTER TABLE probe ENABLE ROW LEVEL SECURITY;
    CREATE POLICY probe_same_org ON probe
      USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
      WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
    GRANT SELECT, INSERT, UPDATE, DELETE ON probe TO shiproom_app;
    CREATE FUNCTION probe_function() RETURNS int LANGUAGE sql AS 'SELECT 1';
  `);
  await owner.query("INSERT INTO probe VALUES ($1, 'a'), ($2, 'b')", [ORG_A, ORG_B]);
});
afterAll(async () => {
  await owner.query("DROP TABLE IF EXISTS probe; DROP FUNCTION IF EXISTS probe_function()");
  await Promise.all([owner.end(), app.end()]);
});

async function asOrg<T>(orgId: string, work: () => Promise<T>): Promise<T> {
  await app.query("BEGIN");
  try {
    await app.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
    return await work();
  } finally {
    await app.query("ROLLBACK");
  }
}

test("บัญชีของแอปไม่มีสิทธิ์พิเศษ", async () => {
  const { rows } = await app.query(
    `SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb,
       pg_has_role(current_user, 'shiproom_migrate', 'MEMBER') AS is_owner
     FROM pg_roles WHERE rolname = current_user`,
  );
  expect(rows).toEqual([
    {
      rolsuper: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
      is_owner: false,
    },
  ]);
});

test("ไม่ตั้งองค์กรแล้วไม่เห็น ไม่แก้ และเพิ่มไม่ได้", async () => {
  expect((await app.query("SELECT * FROM probe")).rowCount).toBe(0);
  expect((await app.query("UPDATE probe SET note = 'x'")).rowCount).toBe(0);
  expect((await app.query("DELETE FROM probe")).rowCount).toBe(0);
  await expect(app.query("INSERT INTO probe VALUES ($1, 'x')", [ORG_A])).rejects.toThrow(
    "row-level security",
  );
});

test("ตั้งเป็นองค์กร A แล้วแตะข้อมูลของ B ไม่ได้", async () => {
  await asOrg(ORG_A, async () => {
    expect((await app.query("SELECT note FROM probe")).rows).toEqual([{ note: "a" }]);
    const update = "UPDATE probe SET note = 'x' WHERE org_id = $1";
    expect((await app.query(update, [ORG_B])).rowCount).toBe(0);
    const remove = "DELETE FROM probe WHERE org_id = $1";
    expect((await app.query(remove, [ORG_B])).rowCount).toBe(0);
    await expect(app.query("INSERT INTO probe VALUES ($1, 'x')", [ORG_B])).rejects.toThrow(
      "row-level security",
    );
  });
});

test("connection เดิมไม่จำองค์กรหลังจบ transaction", async () => {
  await asOrg(ORG_A, () => app.query("SELECT 1"));
  expect((await app.query("SELECT * FROM probe")).rowCount).toBe(0);
});

test("ปิด RLS สร้างตาราง หรือสวมบัญชีเจ้าของไม่ได้", async () => {
  await expect(app.query("ALTER TABLE probe DISABLE ROW LEVEL SECURITY")).rejects.toThrow("owner");
  await expect(app.query("CREATE TABLE sneaky (id int)")).rejects.toThrow("permission denied");
  await expect(app.query("SET ROLE shiproom_migrate")).rejects.toThrow("permission denied");
});

test("ฟังก์ชันใหม่และประวัติ migration ใช้ไม่ได้จนกว่าจะให้สิทธิ์", async () => {
  await expect(app.query("SELECT probe_function()")).rejects.toThrow("permission denied");
  await expect(app.query("SELECT * FROM schema_migrations")).rejects.toThrow("permission denied");
});
