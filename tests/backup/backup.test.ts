import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { seal, unseal } from "../../src/backup/archive.ts";
import { createBackup, dumpDatabase, readBackupConfig } from "../../src/backup/create-backup.ts";
import {
  countRows,
  type Database,
  EMPTY_TABLES,
  expectedCounts,
  parseDatabaseUrl,
  withClient,
} from "../../src/backup/database.ts";
import { restoreBackup } from "../../src/backup/restore-backup.ts";
import { restoreDump } from "../../src/backup/restore-dump.ts";
import { withScratchDatabase } from "../../src/backup/scratch-database.ts";
import { runPostgresTool, sha256 } from "../../src/backup/tools.ts";
import { assertSafeRole } from "../../src/db/assert-safe-role.ts";
import { joinOrg, newInvite, newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { DISCOVER, mcpHeaders, newAgent, type TestAgent } from "../support/agents.ts";
import { createTestApp } from "../support/app.ts";
import {
  backupRoleSql,
  newKey,
  newWorkDir,
  prepareBackupSource,
  startCli,
  startSelfSignedPostgres,
} from "../support/backup.ts";
import { Browser } from "../support/browser.ts";
import { startFakeStorage } from "../support/fake-storage.ts";
import { newProject } from "../support/projects.ts";

const CANARY = "ข้อมูลลูกค้าที่ห้ามหลุด";

let source: Awaited<ReturnType<typeof prepareBackupSource>>;
let storage: Awaited<ReturnType<typeof startFakeStorage>>;
let work: Awaited<ReturnType<typeof newWorkDir>>;
let key: ReturnType<typeof newKey>;
let app: pg.Pool;
let owner: pg.Pool;
let env: Record<string, string>;
// ไฟล์สำรองที่ถูกต้องหนึ่งไฟล์ ใช้ร่วมกันในเทสต์ของการกู้
let good: { file: string; sha256: string };
let saved: { user: TestUser; orgId: string; projectId: string; agent: TestAgent };

const newDir = async (name: string) => {
  const dir = join(work.dir, `${name}-${Math.random().toString(36).slice(2)}`);
  await mkdir(dir);
  return dir;
};
const urlOf = ({ client }: Database) =>
  `postgres://${client.user}:${client.password}@${client.host}:${client.port}/${client.database}`;
const tablesIn = (target: Database) =>
  withClient(target.client, async (client) => Object.keys(await countRows(client)));

beforeAll(async () => {
  source = await prepareBackupSource();
  storage = await startFakeStorage();
  work = await newWorkDir();
  key = newKey(work.dir, "owner");
  app = new pg.Pool({ connectionString: source.appUrl });
  owner = new pg.Pool({ connectionString: source.migrateUrl });
  env = {
    BACKUP_DATABASE_URL: source.backupUrl,
    BACKUP_S3_ENDPOINT: storage.endpoint,
    BACKUP_S3_BUCKET: "backups",
    BACKUP_S3_ACCESS_KEY_ID: "test-access-key",
    BACKUP_S3_SECRET_ACCESS_KEY: "test-secret-key",
    BACKUP_AGE_RECIPIENT: key.recipient,
  };

  const [first, second] = [await signIn(app), await signIn(app, { email: "b@example.com" })];
  const orgId = await newOrgId(app, first, CANARY);
  await newOrgId(app, second, "องค์กรที่สอง");
  await joinOrg(app, first, orgId, second);
  await newInvite(app, first, orgId, "waiting@example.com");
  const projectId = (await newProject(app, first, orgId, "CAFE")).id;
  const agent = await newAgent(app, first, orgId, projectId);
  saved = { user: first, orgId, projectId, agent };
  // ตารางที่สร้างหลังให้สิทธิ์แล้ว รวม sequence ที่มากับ identity
  await owner.query(`CREATE TABLE later (id int GENERATED ALWAYS AS IDENTITY, note text);
    ALTER TABLE later ENABLE ROW LEVEL SECURITY;
    INSERT INTO later (note) VALUES ('${CANARY}')`);

  const { sha256: digest } = await createBackup(readBackupConfig(env));
  const [body] = storage.objects.values();
  if (!body) throw new Error("ไม่มีไฟล์ในที่เก็บ");
  good = { file: join(work.dir, "good.tar.age"), sha256: digest };
  await writeFile(good.file, body);
  storage.objects.clear();
}, 120_000);
afterEach(() => {
  storage.mode = "ok";
  storage.objects.clear();
});
afterAll(async () => {
  await Promise.all([app.end(), owner.end(), source.admin.end(), storage.close()]);
  await work.remove();
});

test("AC-1 AC-5 คำสั่งสำรองได้หนึ่งไฟล์ และพิมพ์เฉพาะค่าที่เปิดเผยได้", async () => {
  const { code, output } = await startCli("create-cli.ts", [], env).done;
  expect(code, output).toBe(0);
  const [[path, body] = ["", Buffer.of()]] = storage.objects;
  expect(storage.objects.size).toBe(1);
  expect(path).toMatch(/^\/backups\/daily\/\d{4}-\d\d-\d\dT\d{6}Z\.tar\.age$/);
  const file = join(await newDir("cli"), "file");
  await writeFile(file, body);
  expect(output.trim().split("\n")).toEqual([
    "สำรองและลองกู้แล้ว",
    `ไฟล์: ${path.replace("/backups/", "")}`,
    `SHA-256: ${await sha256(file)}`,
    `กุญแจ: ${key.recipient}`,
  ]);
}, 60_000);

test("AC-1 ส่งสำเร็จแต่คำตอบหาย ถือว่าสำเร็จและมีไฟล์เดียว", async () => {
  storage.mode = "lose_reply";
  await createBackup(readBackupConfig(env));
  expect(storage.objects.size).toBe(1);
}, 90_000);

test("AC-2 สำรองครบแม้มีคนเขียนข้อมูลระหว่างนั้น", async () => {
  let writing = true;
  const writer = (async () => {
    while (writing) await signIn(app);
  })();
  try {
    await createBackup(readBackupConfig(env));
  } finally {
    writing = false;
    await writer;
  }
  expect(storage.objects.size).toBe(1);
}, 60_000);

test("AC-3 AC-10 ส่งไม่ได้แล้วล้มเหลวโดยไม่มีไฟล์", async () => {
  storage.mode = "reject";
  await expect(createBackup(readBackupConfig(env))).rejects.toThrow("ส่งไฟล์ขึ้นที่เก็บไม่สำเร็จ");
  expect(storage.objects.size).toBe(0);
}, 60_000);

test("AC-3 AC-5 ลองกู้ไม่ได้แล้วไม่ส่ง ไม่มีข้อมูลหลุดใน log และปลายทางยังว่าง", async () => {
  // แถวนี้ผ่านเงื่อนไขในต้นทาง แต่ไม่ผ่านตอนกู้ เพราะตารางที่เงื่อนไขอ่านยังไม่มีข้อมูล
  await owner.query(`
    CREATE TABLE zz_ready (id int);
    INSERT INTO zz_ready VALUES (1);
    CREATE FUNCTION is_ready() RETURNS boolean LANGUAGE plpgsql AS
      'BEGIN RETURN EXISTS (SELECT 1 FROM public.zz_ready); END';
    CREATE TABLE aa_fails (note text CHECK (is_ready()));
    INSERT INTO aa_fails VALUES ('${CANARY}');`);
  try {
    const { code, output } = await startCli("create-cli.ts", [], env).done;
    expect(code).toBe(1);
    expect(output.trim()).toBe("กู้ข้อมูลไม่สำเร็จ (รหัส EXIT_1)");
    expect(storage.objects.size).toBe(0);

    await withScratchDatabase(async (target) => {
      const dir = await newDir("fails");
      const counts = await dumpDatabase(parseDatabaseUrl("ต้นทาง", source.backupUrl), dir);
      const dump = join(dir, "database.dump");
      await expect(restoreDump(dump, dir, target, expectedCounts(counts))).rejects.toThrow(
        "กู้ข้อมูลไม่สำเร็จ",
      );
      expect(await tablesIn(target)).toEqual([]);
      // รันซ้ำด้วยไฟล์ที่ดีได้เลย
      await restoreBackup({
        ...{ file: good.file, expectedSha256: good.sha256 },
        ...{ identity: key.identity, target },
      });
    });
  } finally {
    await owner.query("DROP TABLE aa_fails, zz_ready; DROP FUNCTION is_ready()");
  }
}, 90_000);

test("AC-3 AC-10 ไม่สำรองฐานข้อมูลที่ไม่มีประวัติ migration หรือใหม่กว่าเครื่องมือ", async () => {
  const database = parseDatabaseUrl("ต้นทาง", source.backupUrl);
  await expect(dumpDatabase(database, await newDir("old"), 1)).rejects.toThrow("ใหม่กว่าเครื่องมือ");

  await owner.query("CREATE TABLE saved AS TABLE schema_migrations; DELETE FROM schema_migrations");
  try {
    const dump = dumpDatabase(database, await newDir("empty"));
    await expect(dump).rejects.toThrow("ไม่พบประวัติ migration");
  } finally {
    await owner.query("INSERT INTO schema_migrations TABLE saved; DROP TABLE saved");
  }
});

test("AC-5 ฐานข้อมูลชั่วคราวไม่เก็บ log", async () => {
  await withScratchDatabase(async ({ client }) => {
    const ids = execFileSync("docker", ["ps", "-q", "--filter", `publish=${client.port}`]);
    const format = ["--format", "{{.HostConfig.LogConfig.Type}}"];
    const type = execFileSync("docker", ["inspect", ...format, ids.toString().trim()]);
    expect(type.toString().trim()).toBe("none");
  });
}, 60_000);

test("AC-14 ฐานข้อมูลชั่วคราวไม่ทิ้งข้อมูลไว้ใน volume", async () => {
  const volume = await withScratchDatabase(async ({ client }) => {
    const ids = execFileSync("docker", ["ps", "-q", "--filter", `publish=${client.port}`]);
    const format = ["--format", "{{range .Mounts}}{{.Name}}{{end}}"];
    return execFileSync("docker", ["inspect", ...format, ids.toString().trim()])
      .toString()
      .trim();
  });
  expect(volume).not.toBe("");
  expect(execFileSync("docker", ["volume", "ls", "-q"]).toString().split("\n")).not.toContain(
    volume,
  );
}, 60_000);

test("AC-5 AC-10 ต่อฐานข้อมูลไม่ได้แล้วไม่บอกที่อยู่หรือรหัส", async () => {
  const url = "postgres://shiproom_backup:hunter2@127.0.0.1:1/secret_db";
  const { code, output } = await startCli("create-cli.ts", [], {
    ...env,
    BACKUP_DATABASE_URL: url,
  }).done;
  expect(code).toBe(1);
  expect(output.trim()).toBe("สำรองข้อมูลไม่สำเร็จ (รหัส ECONNREFUSED)");
});

test("AC-10 ตั้งค่าไม่ครบแล้วล้มเหลวและบอกชื่อที่ขาด", async () => {
  const { BACKUP_S3_BUCKET: _, ...missing } = env;
  const { code, output } = await startCli("create-cli.ts", [], missing).done;
  expect(code).toBe(1);
  expect(output.trim()).toBe("ยังไม่ได้ตั้ง BACKUP_S3_BUCKET");
});

test.each([
  ["กุญแจลับแทนกุญแจสาธารณะ", { BACKUP_AGE_RECIPIENT: "AGE-SECRET-KEY-1ABC" }],
  ["ที่เก็บไม่ใช่ https", { BACKUP_S3_ENDPOINT: "http://storage.example.com" }],
  ["ที่อยู่ฐานข้อมูลเปลี่ยนเครื่องปลายทาง", { BACKUP_DATABASE_URL: "postgres://u:p@localhost/d?host=x" }],
  ["ที่อยู่ฐานข้อมูลไม่เต็ม", { BACKUP_DATABASE_URL: "localhost" }],
])("AC-10 ไม่ยอมเริ่มเมื่อ%s", (_name, change) => {
  expect(() => readBackupConfig({ ...env, ...change })).toThrow();
});

test("AC-6 บัญชีสำรองอ่านได้ทุกองค์กร แต่แก้ข้อมูลและโครงไม่ได้", async () => {
  await withClient({ connectionString: source.backupUrl }, async (client) => {
    expect((await client.query("SELECT 1 FROM organizations")).rowCount).toBe(2);
    expect((await client.query("SELECT 1 FROM later")).rowCount).toBe(1);
    for (const sql of [
      "INSERT INTO later (note) VALUES ('x')",
      "UPDATE organizations SET name = 'x'",
      "DELETE FROM memberships",
      "TRUNCATE users",
      "DROP TABLE later",
      "ALTER TABLE organizations DISABLE ROW LEVEL SECURITY",
      "CREATE TABLE sneaky (id int)",
      "SET ROLE shiproom_migrate",
      "SELECT clean_up_accounts()",
    ]) {
      await expect(client.query(sql), sql).rejects.toThrow(/permission denied|must be owner/);
    }
  });
});

test("AC-6 แอปไม่ยอมเริ่มด้วยบัญชีสำรอง", async () => {
  const pool = new pg.Pool({ connectionString: source.backupUrl });
  try {
    await expect(assertSafeRole(pool)).rejects.toThrow("ข้าม RLS");
  } finally {
    await pool.end();
  }
});

test("AC-7 บัญชีที่ RLS กรองแถวทำให้งานล้มเหลว ไม่ใช่ได้สำเนาที่ขาด", async () => {
  await source.admin.query("ALTER ROLE shiproom_backup NOBYPASSRLS");
  try {
    const dump = dumpDatabase(parseDatabaseUrl("ต้นทาง", source.backupUrl), await newDir("rls"));
    await expect(dump).rejects.toThrow("BYPASSRLS");
    await withClient({ connectionString: source.backupUrl }, async (client) => {
      await expect(countRows(client)).rejects.toThrow("row-level security");
    });
  } finally {
    await source.admin.query("ALTER ROLE shiproom_backup BYPASSRLS");
  }
});

test("AC-13 สร้างบัญชีสำรองด้วยรหัสตัวอย่างหรือรหัสสั้นไม่ได้", async () => {
  const sql = (await backupRoleSql()).replaceAll("shiproom_backup", "shiproom_test_sample");
  for (const text of [sql, sql.replace("'CHANGE_ME_BACKUP'", "'short'")]) {
    await expect(source.admin.query(text)).rejects.toThrow("เปลี่ยนรหัสตัวอย่าง");
    await source.admin.query("ROLLBACK");
  }
  const { rowCount } = await source.admin.query(
    "SELECT 1 FROM pg_roles WHERE rolname = 'shiproom_test_sample'",
  );
  expect(rowCount).toBe(0);

  // บัญชีชื่อเดียวกันที่ได้สิทธิ์จาก role อื่น แบบที่สร้างจากหน้าเว็บของ Neon
  await source.admin.query(
    "CREATE ROLE shiproom_test_sample LOGIN BYPASSRLS IN ROLE pg_write_all_data",
  );
  try {
    await expect(source.admin.query(sql)).rejects.toThrow("สิทธิ์ไม่ถูกต้อง");
    await source.admin.query("ROLLBACK");
  } finally {
    await source.admin.query("DROP ROLE shiproom_test_sample");
  }
});

test("AC-15 ตารางที่เก็บ token ต้องระบุว่าหลังกู้ใช้ไม่ได้อย่างไร", async () => {
  const { rows } = await owner.query(
    `SELECT table_name FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'token_hash' ORDER BY table_name`,
  );
  // ถ้าไม่ผ่านเพราะมีตารางใหม่ ให้ตัดสินใจในสเปกของตารางนั้นก่อน แล้วจึงเพิ่มที่นี่
  expect(rows.map((row) => row.table_name)).toEqual(EMPTY_TABLES);
});

const describeSchema = async (client: pg.Client) => {
  const { rows } = await client.query(`
    SELECT 'table' AS kind, relname AS name, relrowsecurity::text AS detail,
      ARRAY(SELECT unnest(relacl)::text ORDER BY 1) AS acl
    FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'S')
    UNION ALL
    SELECT 'index', indexname, indexdef, '{}' FROM pg_indexes WHERE schemaname = 'public'
    UNION ALL
    SELECT 'policy', tablename || policyname, concat(permissive, roles, cmd, qual, with_check), '{}'
    FROM pg_policies WHERE schemaname = 'public'
    UNION ALL
    SELECT 'constraint', conrelid::regclass || conname, pg_get_constraintdef(oid), '{}'
    FROM pg_constraint WHERE connamespace = 'public'::regnamespace
    UNION ALL
    SELECT 'function', oid::regprocedure::text, pg_get_functiondef(oid) || proowner::regrole,
      ARRAY(SELECT unnest(proacl)::text ORDER BY 1)
    FROM pg_proc WHERE pronamespace = 'public'::regnamespace
    UNION ALL
    SELECT 'default', defaclrole::regrole || defaclobjtype::text, defaclnamespace::regnamespace::text,
      ARRAY(SELECT unnest(defaclacl)::text ORDER BY 1)
    FROM pg_default_acl WHERE defaclrole = 'shiproom_migrate'::regrole
    ORDER BY 1, 2, 3`);
  return rows;
};

test("AC-2 AC-11 กู้ด้วยคำสั่งจริงแล้วโครง สิทธิ์ และข้อมูลเหมือนต้นทาง", async () => {
  await withScratchDatabase(async (target) => {
    const args = [good.file, good.sha256, key.identity];
    const run = startCli("restore-cli.ts", args, { RESTORE_DATABASE_URL: urlOf(target) });
    const { code, output } = await run.done;
    expect(code, output).toBe(0);
    expect(output).toContain("จำนวนแถวตรงกับตอนสำรอง");

    await withClient(target.client, async (client) => {
      expect(await describeSchema(client)).toEqual(
        await withClient({ connectionString: source.migrateUrl }, describeSchema),
      );
      for (const table of ["organizations", "memberships", "later", "schema_migrations"]) {
        const sql = `SELECT t::text AS row FROM ${table} t ORDER BY 1`;
        expect((await client.query(sql)).rows, table).toEqual((await owner.query(sql)).rows);
      }
      for (const table of EMPTY_TABLES) {
        expect((await owner.query(`SELECT 1 FROM ${table}`)).rowCount, table).toBeGreaterThan(0);
        expect((await client.query(`SELECT 1 FROM ${table}`)).rowCount, table).toBe(0);
      }
      // ฟังก์ชันที่สร้างหลังกู้ต้องยังปิดไว้ก่อน เพราะ migration 0001 จะไม่รันซ้ำ
      await client.query("CREATE FUNCTION fresh() RETURNS int LANGUAGE sql AS 'SELECT 1'");
      const { rows } = await client.query(
        "SELECT has_function_privilege('shiproom_app', 'fresh()', 'EXECUTE') AS allowed",
      );
      expect(rows[0].allowed).toBe(false);
    });
  });
}, 60_000);

/** เรียกระบบจริงบนฐานข้อมูลหนึ่ง */
function openApp(pool: pg.Pool) {
  const server = createTestApp({ pool });
  const origin = "http://localhost:3000";
  const agents = `/api/v1/orgs/${saved.orgId}/projects/${saved.projectId}/agents`;
  return {
    async connect(token: string) {
      const init = { method: "POST", headers: mcpHeaders(token), body: JSON.stringify(DISCOVER) };
      return (await new Browser(server, origin).request("/mcp", init)).status;
    },
    async list(user: TestUser) {
      const response = await new Browser(server, origin).as(user).request(agents);
      return ((await response.json()) as { agents: object[] }).agents;
    },
    async reissue(user: TestUser) {
      const response = await new Browser(server, origin)
        .as(user)
        .post(`${agents}/${saved.agent.id}/token`);
      return ((await response.json()) as { token: string }).token;
    },
  };
}
const withoutToken = () => ({
  id: saved.agent.id,
  name: saved.agent.name,
  token_created_at: null,
  token_expires_at: null,
  last_used_at: null,
});

test("agent-mcp/001 AC-13 หลังกู้ agent ยังอยู่ แต่ token เดิมใช้ไม่ได้ ออกใหม่แล้วใช้ได้", async () => {
  await withScratchDatabase(async (target) => {
    await restoreBackup({
      ...{ file: good.file, expectedSha256: good.sha256 },
      ...{ identity: key.identity, target },
    });
    const pool = new pg.Pool({ connectionString: urlOf(target) });
    try {
      const { connect, list, reissue } = openApp(pool);
      expect(await connect(saved.agent.token)).toBe(401);
      const user = await signIn(pool, { googleSub: saved.user.googleSub });
      expect(await list(user)).toEqual([withoutToken()]);
      expect(await connect(await reissue(user))).toBe(200);
    } finally {
      await pool.end();
    }
  });
}, 60_000);

test("agent-mcp/001 AC-13 คำสั่งล้างใน RUNBOOK ทำให้สิ่งที่ออกไว้ก่อนใช้ไม่ได้", async () => {
  const runbook = await readFile("docs/operations/RUNBOOK.md", "utf8");
  const blocks = [...runbook.matchAll(/```sql\n(.*?)```/gs)].map(([, sql = ""]) => sql);
  const ofOwner = blocks.find((sql) => /agent_tokens[^;]*someone@example.com/.test(sql));
  const ofEveryone = blocks.find((sql) => sql.includes("DELETE FROM public.agent_tokens;"));
  if (!ofOwner || !ofEveryone) throw new Error("ไม่พบคำสั่งล้างใน RUNBOOK");

  const { connect, list, reissue } = openApp(app);
  const { user, orgId, projectId } = saved;
  const email = "revoked-owner@example.com";
  const other = await signIn(app, { email });
  const otherOrg = await newOrgId(app, other);
  const otherProject = await newProject(app, other, otherOrg, "TEA");
  const others = await newAgent(app, other, otherOrg, otherProject.id);
  // เป็นแค่สมาชิกขององค์กรแรก token ขององค์กรนั้นจึงต้องไม่โดน
  await joinOrg(app, user, orgId, other);
  const kept = await newAgent(app, user, orgId, projectId, "อีกตัว");
  await newInvite(app, other, otherOrg, "waiting-for-other@example.com");
  await newInvite(app, user, orgId, "still-waiting@example.com");
  await source.admin.query(ofOwner.replaceAll("someone@example.com", email));
  const invites = "SELECT 1 FROM invites WHERE org_id = $1";
  expect((await owner.query(invites, [otherOrg])).rowCount).toBe(0);
  expect((await owner.query(invites, [orgId])).rowCount).toBeGreaterThan(0);
  expect(await connect(others.token)).toBe(401);
  expect(await connect(kept.token)).toBe(200);

  await source.admin.query(ofEveryone);
  for (const table of EMPTY_TABLES) {
    expect((await owner.query(`SELECT 1 FROM ${table}`)).rowCount, table).toBe(0);
  }
  expect(await connect(kept.token)).toBe(401);
  const again = await signIn(app, { googleSub: user.googleSub });
  expect(await list(again)).toContainEqual(withoutToken());
  expect(await connect(await reissue(again))).toBe(200);
}, 30_000);

test("AC-11 จำนวนแถวไม่ตรงแล้วบอกว่าห้ามใช้", async () => {
  await withScratchDatabase(async (target) => {
    const dir = await newDir("mismatch");
    const { rowCounts } = await unseal(good.file, key.identity, dir);
    const wrong = { ...rowCounts, organizations: 99 };
    await expect(restoreDump(join(dir, "database.dump"), dir, target, wrong)).rejects.toThrow(
      "ห้ามใช้ฐานข้อมูลที่กู้นี้",
    );
  });
}, 60_000);

test("AC-4 AC-13 หยุดก่อนแตะปลายทางเมื่อไฟล์ กุญแจ หรือปลายทางไม่ถูกต้อง", async () => {
  await withScratchDatabase(async (target) => {
    const request = {
      ...{ file: good.file, expectedSha256: good.sha256 },
      ...{ identity: key.identity, target },
    };
    const refuse = (change: Partial<typeof request>) =>
      expect(restoreBackup({ ...request, ...change })).rejects;

    await refuse({ expectedSha256: "" }).toThrow("ต้องใส่ SHA-256");

    // ไฟล์ปลอมที่เข้ารหัสด้วยกุญแจถูกตัวและ manifest ถูกต้อง
    const forgery = await newDir("forgery");
    const manifest = await unseal(good.file, key.identity, forgery);
    const forged = await seal(forgery, manifest, key.recipient);
    await refuse({ file: forged }).toThrow("SHA-256 ไม่ตรง");

    await refuse({ identity: newKey(work.dir, "other").identity }).toThrow("ถอดรหัสไม่สำเร็จ");

    const broken = join(await newDir("broken"), "broken.age");
    await writeFile(broken, (await readFile(good.file)).subarray(0, -100));
    await refuse({ file: broken, expectedSha256: await sha256(broken) }).toThrow("ถอดรหัสไม่สำเร็จ");

    await withClient(target.client, async (client) => {
      await client.query("ALTER ROLE shiproom_migrate PASSWORD 'CHANGE_ME_MIGRATE'");
      const sample = { ...target, client: { ...target.client, password: "CHANGE_ME_MIGRATE" } };
      await refuse({ target: sample }).toThrow("ยังใช้รหัสตัวอย่าง");
      await client.query(`ALTER ROLE shiproom_migrate PASSWORD '${target.client.password}'`);
      expect(await countRows(client)).toEqual({});

      await client.query("CREATE TABLE existing (id int)");
      await refuse({}).toThrow("ปลายทางมีข้อมูลอยู่แล้ว");
      expect(await countRows(client)).toEqual({ existing: 0 });
    });
  });
}, 60_000);

test("AC-13 นอกเครื่องต้องตรวจใบรับรองเสมอ แม้ที่อยู่บอกว่าไม่ต้อง", async () => {
  const fake = await startSelfSignedPostgres(await newDir("tls"));
  try {
    const url = `postgres://u:p@127.0.0.2:${fake.port}/d?sslmode=disable`;
    const remote = parseDatabaseUrl("ปลายทาง", url);
    await expect(withClient(remote.client, async () => {})).rejects.toMatchObject({
      code: "DEPTH_ZERO_SELF_SIGNED_CERT",
    });
    const dir = await newDir("libpq");
    const toolEnv = await remote.toolEnv(dir);
    expect(toolEnv.PGSSLMODE).toBe("verify-full");
    await expect(runPostgresTool("pg_dump", [], { dir, env: toolEnv })).rejects.toThrow();
    // ทั้งสองตัวไปถึงขั้น TLS แต่ไม่ส่งชื่อหรือรหัสให้
    expect(fake.handshakes).toBeGreaterThanOrEqual(2);
    expect(fake.received).toBe(0);
  } finally {
    fake.close();
  }
}, 30_000);

test("AC-14 ไม่เหลือไฟล์ที่ถอดรหัสแล้ว ทั้งตอนล้มเหลวและถูกสั่งหยุด", async () => {
  const temp = await newDir("temp");
  const file = join(work.dir, "copy.tar.age");
  await copyFile(good.file, file);
  const args = [file, good.sha256, key.identity];

  // ปลายทางมีข้อมูลอยู่แล้ว จึงล้มเหลวหลังถอดรหัส
  const failed = startCli("restore-cli.ts", args, {
    TMPDIR: temp,
    RESTORE_DATABASE_URL: source.migrateUrl,
  });
  expect((await failed.done).output).toContain("ปลายทางมีข้อมูลอยู่แล้ว");
  expect(await readdir(temp)).toEqual([]);

  for (const [signal, expectedCode] of [
    ["SIGHUP", 129],
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ] as const) {
    const stopped = startCli("restore-cli.ts", args, {
      TMPDIR: temp,
      RESTORE_DATABASE_URL: source.migrateUrl,
    });
    let seen: string[] = [];
    while (!seen.includes("database.dump") && stopped.child.exitCode === null) {
      const [folder] = await readdir(temp);
      seen = folder ? await readdir(join(temp, folder)).catch(() => []) : [];
      await sleep(2);
    }
    stopped.child.kill(signal);
    expect((await stopped.done).code, signal).toBe(expectedCode);
    expect(await readdir(temp), signal).toEqual([]);
  }
}, 60_000);
