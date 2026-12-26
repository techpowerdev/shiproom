import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { LOCAL_ADMIN_URL, prepareLocalDatabase } from "../../src/db/local-database.ts";
import { migrate } from "../../src/db/migrate.ts";

let migrateUrl: string;
let dir: string;
let client: pg.Client;

const add = (name: string, sql: string) => writeFile(join(dir, name), sql);
const exists = async (table: string) => {
  const { rows } = await client.query("SELECT to_regclass($1) IS NOT NULL AS found", [table]);
  return rows[0].found;
};

// ใช้ฐานข้อมูลแยก เพราะเทสต์นี้ล้างประวัติ migration
beforeAll(async () => {
  const database = await prepareLocalDatabase(LOCAL_ADMIN_URL, "shiproom_test_migrate", {
    reset: true,
  });
  migrateUrl = database.migrateUrl;
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "shiproom-migrations-"));
  client = new pg.Client({ connectionString: migrateUrl });
  await client.connect();
  await client.query("DROP TABLE IF EXISTS schema_migrations, m_one, m_two");
});
afterEach(async () => {
  await client.end();
  await rm(dir, { recursive: true });
});

test("รันตามลำดับ และรันซ้ำแล้วไม่ทำอะไร", async () => {
  await add("0002_two.sql", "CREATE TABLE m_two (id int REFERENCES m_one)");
  await add("0001_one.sql", "CREATE TABLE m_one (id int PRIMARY KEY)");
  expect(await migrate(migrateUrl, dir)).toEqual(["0001_one.sql", "0002_two.sql"]);
  expect(await migrate(migrateUrl, dir)).toEqual([]);
});

test("ไฟล์หนึ่งพลาดแล้วไม่เหลืออะไรค้าง", async () => {
  await add("0001_one.sql", "CREATE TABLE m_one (id int)");
  await add("0002_two.sql", "CREATE TABLE oops (");
  await expect(migrate(migrateUrl, dir)).rejects.toThrow();
  expect(await exists("m_one")).toBe(false);
});

test("ไม่ยอมรันเมื่อไฟล์ที่ใช้ไปแล้วถูกแก้ ถูกลบ หรือถูกแทรกก่อนหน้า", async () => {
  await add("0002_two.sql", "CREATE TABLE m_two (id int)");
  await migrate(migrateUrl, dir);

  await add("0001_one.sql", "CREATE TABLE m_one (id int)");
  await expect(migrate(migrateUrl, dir)).rejects.toThrow("มาก่อน");
  await rm(join(dir, "0001_one.sql"));

  await add("0002_two.sql", "CREATE TABLE m_two (id bigint)");
  await expect(migrate(migrateUrl, dir)).rejects.toThrow("ถูกแก้");

  await rm(join(dir, "0002_two.sql"));
  await expect(migrate(migrateUrl, dir)).rejects.toThrow("ไม่พบไฟล์");
});

test("รันพร้อมกันสองที่ได้ผลครั้งเดียว", async () => {
  await add("0001_one.sql", "CREATE TABLE m_one (id int)");
  const results = await Promise.all([migrate(migrateUrl, dir), migrate(migrateUrl, dir)]);
  expect(results.flat()).toEqual(["0001_one.sql"]);
});

test.each([
  "postgres://u:p@db.example.com/postgres",
  "postgres://u:p@localhost/postgres?host=db.example.com",
])("คำสั่งเตรียมฐานข้อมูลในเครื่องไม่ยอมต่อ %s", async (url) => {
  await expect(prepareLocalDatabase(url, "shiproom_test_migrate", { reset: true })).rejects.toThrow(
    "ในเครื่องเท่านั้น",
  );
});
