import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, expect, inject, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { lockAllProjects } from "../../src/db/projects.ts";
import { withOrg } from "../../src/db/with-org.ts";
import { joinOrg, newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { createTestApp } from "../support/app.ts";
import { Browser } from "../support/browser.ts";
import { whileLocked } from "../support/locks.ts";
import { addCard, newProject } from "../support/projects.ts";

const ORIGIN = "http://localhost:3000";
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const db = new pg.Pool({ connectionString: migrateUrl });
const app = createTestApp({ pool });
afterAll(() => Promise.all([pool.end(), db.end()]));

let owner: TestUser;
let member: TestUser;
let orgId: string;
let projectId: string;
let asOwner: Browser;
let asMember: Browser;
beforeEach(async () => {
  owner = await signIn(pool);
  member = await signIn(pool, { email: `${randomUUID()}@example.com` });
  orgId = await newOrgId(pool, owner);
  await joinOrg(pool, owner, orgId, member);
  projectId = (await newProject(pool, owner, orgId, "CAFE")).id;
  asOwner = new Browser(app, ORIGIN).as(owner);
  asMember = new Browser(app, ORIGIN).as(member);
});

const headers = { Origin: ORIGIN, "Content-Type": "application/json" };
const remove = (from = asOwner, user = member.id, org = orgId) =>
  from.request(`/api/v1/orgs/${org}/members/${user}`, { method: "DELETE", headers });
const post = (path: string, body: unknown, from = asOwner) =>
  from.request(`/api/v1/orgs/${path}`, { method: "POST", headers, body: JSON.stringify(body) });
const assign = (project: string, cards: number[], org = orgId, from = asOwner) =>
  post(`${org}/projects/${project}/actions/assign_cards`, { cards, user: member.id }, from);

const assignedCards = async (org = orgId) =>
  (
    await db.query("SELECT 1 FROM cards WHERE org_id = $1 AND assignee_user_id = $2", [
      org,
      member.id,
    ])
  ).rowCount;
const removalEvents = async () =>
  (
    await db.query(
      `SELECT p.key, c.number, e.actor_id, e.actor_name, e.detail
       FROM events e JOIN cards c ON (c.org_id, c.project_id, c.id) = (e.org_id, e.project_id, e.card_id)
       JOIN projects p ON p.id = e.project_id
       WHERE e.org_id = $1 AND e.action = 'card_unassigned' ORDER BY p.key, c.number`,
      [orgId],
    )
  ).rows;
const isMember = async () =>
  (
    await db.query("SELECT 1 FROM memberships WHERE org_id = $1 AND user_id = $2", [
      orgId,
      member.id,
    ])
  ).rowCount === 1;

test("เอาออกแล้วการ์ดทุกโปรเจกต์ไม่มีผู้รับผิดชอบ รวมที่ลบแล้ว แต่องค์กรอื่นไม่เปลี่ยน (AC-13)", async () => {
  const second = await newProject(pool, owner, orgId, "TEA");
  for (const id of [projectId, projectId, second.id]) await addCard(pool, owner, orgId, id);
  await assign(projectId, [1, 2]);
  await assign(second.id, [1]);
  await post(`${orgId}/projects/${projectId}/actions/delete_card`, { card: 2 });

  const otherOrg = await newOrgId(pool, owner);
  await joinOrg(pool, owner, otherOrg, member);
  const elsewhere = await newProject(pool, owner, otherOrg, "CAFE");
  await addCard(pool, owner, otherOrg, elsewhere.id);
  await assign(elsewhere.id, [1], otherOrg);

  await db.query("UPDATE users SET name = email WHERE id = $1", [owner.id]);
  expect((await remove()).status).toBe(204);
  expect(await isMember()).toBe(false);
  expect(await assignedCards()).toBe(0);
  expect(await assignedCards(otherOrg)).toBe(1);
  // ชื่อผู้ทำที่เป็นอีเมลต้องไม่ถูกเก็บถาวร
  const event = {
    actor_id: owner.id,
    actor_name: "สมาชิก",
    detail: { user_id: member.id, cause: "member_removed" },
  };
  expect(await removalEvents()).toEqual([
    { key: "CAFE", number: 1, ...event },
    { key: "CAFE", number: 2, ...event },
    { key: "TEA", number: 1, ...event },
  ]);
});

test("ออกเองได้ผลเดียวกัน และชื่อยาวเกินถูกตัดในประวัติ (AC-13)", async () => {
  await addCard(pool, owner, orgId, projectId);
  await assign(projectId, [1]);
  await db.query("UPDATE users SET name = repeat('ก', 300) WHERE id = $1", [member.id]);
  expect((await remove(asMember)).status).toBe(204);
  expect(await assignedCards()).toBe(0);
  expect(await removalEvents()).toEqual([
    expect.objectContaining({ actor_id: member.id, actor_name: "ก".repeat(200) }),
  ]);
});

test("คนที่ถือการ์ด 5,000 ใบถูกเอาออกได้ (AC-13)", async () => {
  await db.query(
    `INSERT INTO cards (org_id, project_id, number, type, title, position, create_key, create_hash,
       assignee_user_id)
     SELECT $1, $2, n, 'build', 'x', n, n::text, sha256('x'), $3 FROM generate_series(1, 5000) n`,
    [orgId, projectId, member.id],
  );
  // ระบบจริงเก็บสถิติเองหลังข้อมูลเพิ่ม ถ้าไม่มีสถิติ การตรวจ foreign key ของประวัติไล่ทุกการ์ดซ้ำทุกใบ
  await db.query("ANALYZE cards");
  expect((await remove()).status).toBe(204);
  expect(await assignedCards()).toBe(0);
  expect(await removalEvents()).toHaveLength(5000);
});

test("เอาเจ้าของหรือคนที่ไม่ได้อยู่ออกไม่สำเร็จ โดยไม่รอล็อกและไม่มีอะไรเปลี่ยน (AC-13)", async () => {
  await addCard(pool, owner, orgId, projectId);
  await post(`${orgId}/projects/${projectId}/actions/assign_cards`, { cards: [1], user: owner.id });
  await whileLocked(db, projectId, async () => {
    expect((await remove(asOwner, owner.id)).status).toBe(409);
    expect((await remove(asOwner, randomUUID())).status).toBe(404);
    expect((await remove(asMember, owner.id)).status).toBe(403);
  });
  const { rows } = await db.query("SELECT assignee_user_id FROM cards WHERE org_id = $1", [orgId]);
  expect(rows).toEqual([{ assignee_user_id: owner.id }]);
  expect(await removalEvents()).toEqual([]);
});

test("มอบหมายพร้อมกับเอาคนนั้นออก ไม่เหลือการ์ดที่คนนั้นถือ (AC-13)", async () => {
  for (let i = 0; i < 6; i++) await addCard(pool, owner, orgId, projectId);
  const { sent } = await whileLocked(db, projectId, async (waitForQueue) => {
    // สลับลำดับเข้าคิว ให้มีทั้งมอบหมายก่อนและหลังการเอาออก
    const requests = [assign(projectId, [1]), assign(projectId, [2]), assign(projectId, [3])];
    await waitForQueue(3);
    requests.push(remove());
    await waitForQueue(4);
    requests.push(assign(projectId, [4]), assign(projectId, [5]), assign(projectId, [6]));
    await waitForQueue(7);
    return { sent: Promise.all(requests) };
  });
  const statuses = (await sent).map(({ status }) => status);
  expect(statuses[3]).toBe(204);
  expect(statuses.filter((status) => ![200, 204, 400].includes(status))).toEqual([]);
  expect(await assignedCards()).toBe(0);
  const assigned = statuses.filter((status) => status === 200).length;
  expect(await removalEvents()).toHaveLength(assigned);
});

test("สร้างโปรเจกต์ใหม่แล้วมอบหมายระหว่างเอาออก ไม่หลุดรายการ (AC-13)", async () => {
  const create = async () => {
    const response = await post(`${orgId}/projects`, { name: "ใหม่", key: "NEW" });
    const { project } = (await response.json()) as { project: { id: string } };
    await addCard(pool, owner, orgId, project.id);
    return assign(project.id, [1]);
  };
  const { removing, creating } = await whileLocked(db, projectId, async (waitForQueue) => {
    const removing = remove();
    await waitForQueue(1);
    // ต้องรอการเอาออกก่อน จึงมอบหมายให้คนที่ออกไปแล้วไม่ได้
    const creating = create();
    await waitForQueue(2);
    return { removing, creating };
  });
  expect((await removing).status).toBe(204);
  expect((await creating).status).toBe(400);
  expect(await assignedCards()).toBe(0);
});

test("ผู้สั่งออกจากระบบระหว่างรอล็อก ได้ 401 และไม่มีอะไรเปลี่ยน (AC-13)", async () => {
  await addCard(pool, owner, orgId, projectId);
  await assign(projectId, [1]);
  const { removing } = await whileLocked(db, projectId, async (waitForQueue) => {
    const removing = remove();
    await waitForQueue(1);
    await db.query("DELETE FROM sessions WHERE user_id = $1", [owner.id]);
    return { removing };
  });
  expect((await removing).status).toBe(401);
  expect(await isMember()).toBe(true);
  expect(await assignedCards()).toBe(1);
  expect(await removalEvents()).toEqual([]);
});

test("รอล็อกนานเกิน ได้ 503 พร้อม Retry-After ไม่มีอะไรเปลี่ยน และส่งใหม่ได้ (AC-24)", {
  timeout: 15_000,
}, async () => {
  await addCard(pool, owner, orgId, projectId);
  await assign(projectId, [1]);
  const response = await whileLocked(db, projectId, () => remove());
  expect(response.status).toBe(503);
  expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
  expect(await isMember()).toBe(true);
  expect(await assignedCards()).toBe(1);
  expect(await removalEvents()).toEqual([]);
  expect((await remove()).status).toBe(204);
});

test("รอล็อกหลายโปรเจกต์ต่อกัน จำกัดเวลารวม ไม่ใช่ต่อโปรเจกต์ (AC-24)", {
  timeout: 15_000,
}, async () => {
  const second = await newProject(pool, owner, orgId, "TEA");
  const [first, last] = [projectId, second.id].sort() as [string, string];
  const { removing } = await whileLocked(db, last, async () => {
    const removing = whileLocked(db, first, async (waitForQueue) => {
      const removing = remove();
      await waitForQueue(1);
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return { removing };
    });
    const started = Date.now();
    const response = await (await removing).removing;
    // รอใบแรก 3 วินาทีแล้ว จึงเหลือให้ใบที่สองไม่ถึง 5 วินาที
    expect(Date.now() - started).toBeLessThan(6500);
    return { removing: response };
  });
  expect(removing.status).toBe(503);
  expect(await isMember()).toBe(true);
});

test("จำกัดเวลาเฉพาะตอนรอล็อก การแก้การ์ดหลังจากนั้นใช้ค่าเดิม (AC-13)", async () => {
  const setting = await withOrg(pool, orgId, owner.id, async (context) => {
    await context.client.query("SET LOCAL statement_timeout = '77s'");
    await lockAllProjects(context);
    const { rows } = await context.client.query("SHOW statement_timeout");
    return rows[0].statement_timeout;
  });
  expect(setting).toBe("77s");
});
