import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";
import { afterAll, expect, inject, test } from "vitest";
import { newOrgId, signIn } from "../support/accounts.ts";

const { appUrl, migrateUrl } = inject("database");
const app = new pg.Pool({ connectionString: appUrl });
const owner = new pg.Pool({ connectionString: migrateUrl });
afterAll(() => Promise.all([app.end(), owner.end()]));

// ตารางที่ไม่มีองค์กร จึงเปิด RLS ไม่ได้ และแอปต้องไม่มีสิทธิ์ตรงใดๆ
const NO_DIRECT_ACCESS = ["schema_migrations", "sessions", "users"];
const PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"];

test("AC-5 ทุกตารางเปิด RLS ยกเว้นตารางที่แอปแตะตรงไม่ได้", async () => {
  const { rows } = await owner.query(
    `SELECT relname FROM pg_class
     WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND NOT relrowsecurity
     ORDER BY relname`,
  );
  expect(rows.map((row) => row.relname)).toEqual(NO_DIRECT_ACCESS);

  for (const table of NO_DIRECT_ACCESS) {
    const { rows: granted } = await owner.query(
      `SELECT privilege FROM unnest($2::text[]) AS privilege
       WHERE has_table_privilege('shiproom_app', $1::regclass, privilege)`,
      [table, PRIVILEGES],
    );
    expect(granted, table).toEqual([]);
    const { rows: columns } = await owner.query(
      "SELECT has_any_column_privilege('shiproom_app', $1::regclass, 'SELECT, INSERT, UPDATE') AS any",
      [table],
    );
    expect(columns[0].any, table).toBe(false);
  }
});

test("แอปแตะตาราง agent และ token ตรงไม่ได้ (agent-mcp/001 AC-6)", async () => {
  for (const table of ["agents", "agent_tokens"]) {
    for (const sql of [
      `SELECT * FROM ${table}`,
      `UPDATE ${table} SET created_at = now()`,
      `INSERT INTO ${table} DEFAULT VALUES`,
      `DELETE FROM ${table}`,
    ]) {
      await expect(app.query(sql), sql).rejects.toThrow("permission denied");
    }
  }
  await expect(app.query("SELECT lock_project_as_owner(NULL, NULL, NULL)")).rejects.toThrow(
    "permission denied",
  );
});

test("AC-5 ทุกตารางที่เปิด RLS มีกฎเทียบองค์กรข้อเดียว ทั้งการอ่านและเขียน", async () => {
  const { rows } = await owner.query(
    `SELECT c.relname, p.permissive, p.cmd, p.qual, p.with_check
     FROM pg_class c LEFT JOIN pg_policies p ON p.schemaname = 'public' AND p.tablename = c.relname
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relrowsecurity`,
  );
  expect(rows.length).toBeGreaterThanOrEqual(2);
  for (const { relname, ...policy } of rows) {
    const column = relname === "organizations" ? "id" : "org_id";
    const rule = `(${column} = (NULLIF(current_setting('app.org_id'::text, true), ''::text))::uuid)`;
    expect(policy, relname).toEqual({
      permissive: "PERMISSIVE",
      cmd: "ALL",
      qual: rule,
      with_check: rule,
    });
  }
});

test("AC-5 ไม่ตั้งองค์กรแล้วไม่เห็นแถวใด และเขียนตรงไม่ได้", async () => {
  await newOrgId(app, await signIn(app));
  for (const table of ["organizations", "memberships"]) {
    expect((await owner.query(`SELECT * FROM ${table}`)).rowCount).toBeGreaterThan(0);
    expect((await app.query(`SELECT * FROM ${table}`)).rowCount).toBe(0);
    await expect(app.query(`DELETE FROM ${table}`)).rejects.toThrow("permission denied");
  }
  await expect(app.query("UPDATE memberships SET role = 'owner'")).rejects.toThrow(
    "permission denied",
  );
});

test("ฟังก์ชันที่ใช้สิทธิ์เจ้าของกำหนด search_path และไม่เปิดให้ทุกบัญชี", async () => {
  const { rows } = await owner.query(`
    SELECT proname FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace
      AND (
        (prosecdef AND NOT coalesce('search_path=pg_catalog, pg_temp' = ANY (proconfig), false))
        OR EXISTS (SELECT 1 FROM aclexplode(coalesce(proacl, acldefault('f', proowner))) WHERE grantee = 0)
      )`);
  expect(rows).toEqual([]);
});

test("บัญชีของแอปแทรกชนิดข้อมูลปลอมให้ฟังก์ชันรันด้วยสิทธิ์เจ้าของไม่ได้", async () => {
  // การเชื่อมต่อใหม่ เพื่อให้ฟังก์ชันหาชื่อชนิดข้อมูลหลังสร้างของปลอมแล้ว
  const attacker = new pg.Pool({ connectionString: appUrl, max: 1 });
  try {
    await attacker.query(`
      CREATE FUNCTION pg_temp.trap(value pg_catalog.uuid) RETURNS boolean LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'trapped as %', current_user; END $$;
      CREATE DOMAIN pg_temp.uuid AS pg_catalog.uuid CHECK (pg_temp.trap(VALUE));
    `);
    await newOrgId(attacker, await signIn(attacker));
  } finally {
    await attacker.end();
  }
});

test("มีแค่ withOrg และ migration ที่ตั้งหรืออ่าน app.org_id", async () => {
  const files = await readdir("src", { recursive: true, withFileTypes: true });
  const found: string[] = [];
  for (const file of files.filter((entry) => entry.isFile())) {
    const path = join(file.parentPath, file.name);
    if (path.startsWith(join("src", "db", "migrations"))) continue;
    if ((await readFile(path, "utf8")).includes("app.org_id")) found.push(path);
  }
  expect(found).toEqual([join("src", "db", "with-org.ts")]);
});
