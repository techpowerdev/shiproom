import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, expect, inject, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { joinOrg, newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { createTestApp } from "../support/app.ts";
import { Browser } from "../support/browser.ts";
import { addCard, newProject, putOnBoard } from "../support/projects.ts";

const ORIGIN = "http://localhost:3000";
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const db = new pg.Pool({ connectionString: migrateUrl });
const app = createTestApp({ pool });
afterAll(() => Promise.all([pool.end(), db.end()]));

type Project = { id: string; key: string; name: string };
type Card = { number: number; type: string; title: string; status: string };

let owner: TestUser;
let member: TestUser;
let orgId: string;
let asOwner: Browser;
let asMember: Browser;
beforeEach(async () => {
  owner = await signIn(pool);
  member = await signIn(pool, { email: `${randomUUID()}@example.com` });
  orgId = await newOrgId(pool, owner);
  await joinOrg(pool, owner, orgId, member);
  asOwner = new Browser(app, ORIGIN).as(owner);
  asMember = new Browser(app, ORIGIN).as(member);
});

const post = (from: Browser, path: string, body: unknown, headers: Record<string, string> = {}) =>
  from.request(`/api/v1/orgs/${path}`, {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const create = (from: Browser, name: unknown, key: unknown, org = orgId) =>
  post(from, `${org}/projects`, { name, key });
const rename = (from: Browser, id: string, name: unknown) =>
  post(from, `${orgId}/projects/${id}/actions/update_project`, { name });
const add = (from: Browser, id: string, body: unknown, key: string = randomUUID()) =>
  post(from, `${orgId}/projects/${id}/actions/create_card`, body, { "Idempotency-Key": key });
const board = (from: Browser, id: string, org = orgId) =>
  from.request(`/api/v1/orgs/${org}/projects/${id}`);

const json = async <T>(response: Response) => (await response.json()) as T;
const projectOf = async (response: Response) =>
  (await json<{ project: Project }>(response)).project;
const cardOf = async (response: Response) => (await json<{ card: Card }>(response)).card;
const listProjects = async (from: Browser) =>
  (await json<{ projects: Project[] }>(await from.request(`/api/v1/orgs/${orgId}`))).projects;
const cardsOf = async (id: string) => {
  await putOnBoard(db, id);
  return (await json<{ cards: Card[] }>(await board(asOwner, id))).cards;
};

test("เจ้าของสร้างโปรเจกต์แล้วสมาชิกเห็น เรียงตามชื่อแล้วรหัส (AC-1)", async () => {
  const response = await create(asOwner, " ร้านกาแฟ ", "cafe");
  expect(response.status).toBe(201);
  const project = await projectOf(response);
  expect(project).toEqual({ id: expect.any(String), key: "CAFE", name: "ร้านกาแฟ" });
  const b = await projectOf(await create(asOwner, "AAA", "ZB"));
  const a = await projectOf(await create(asOwner, "AAA", "ZA"));
  expect(await listProjects(asMember)).toEqual([a, b, project]);
  expect(await json(await board(asMember, project.id))).toEqual({
    project,
    // ชื่อกับ id เท่านั้น ไม่มีอีเมลหรือบทบาท
    members: [owner, member].map(({ id }) => ({ id, name: "ทดสอบ" })),
    today: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
    sprints: [],
    sprint: null,
    cards: [],
    done: { total: 0, next_cursor: null },
  });
});

test("สมาชิกสร้างหรือเปลี่ยนชื่อโปรเจกต์ไม่ได้ แม้ข้อมูลผิดหรือโปรเจกต์ไม่มีอยู่ (AC-2)", async () => {
  const project = await newProject(pool, owner, orgId, "CAFE");
  for (const response of [
    await create(asMember, "ชื่อ", "NEW"),
    await create(asMember, "", ""),
    await rename(asMember, project.id, "ชื่อใหม่"),
    await rename(asMember, randomUUID(), "ชื่อใหม่"),
  ]) {
    expect(response.status).toBe(403);
  }
  expect(await listProjects(asOwner)).toEqual([project]);
});

test("ชื่อหรือรหัสผิดบอกช่องที่ผิดและไม่มีอะไรเปลี่ยน (AC-3)", async () => {
  const project = await newProject(pool, owner, orgId, "CAFE");
  const cases: [Response, string][] = [
    [await create(asOwner, "\u200b", "NEW"), "name"],
    [await create(asOwner, "ก".repeat(81), "NEW"), "name"],
    [await create(asOwner, "ชื่อ", "N"), "key"],
    [await create(asOwner, "ชื่อ", undefined), "key"],
    [await rename(asOwner, project.id, " "), "name"],
  ];
  for (const [response, field] of cases) {
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { details: [{ field }] } });
  }
  expect(await listProjects(asOwner)).toEqual([project]);
});

test("ส่งคำขอเดิมพร้อมกันได้โปรเจกต์เดียว (AC-4)", async () => {
  const responses = await Promise.all(
    Array.from({ length: 5 }, () => create(asOwner, "ชื่อ", "SAME")),
  );
  expect(responses.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 201]);
  expect(await listProjects(asOwner)).toHaveLength(1);
});

test("รหัสซ้ำได้ 409 พร้อมโปรเจกต์ที่ใช้อยู่ แต่องค์กรอื่นใช้ได้ (AC-4)", async () => {
  await newProject(pool, owner, orgId, "CAFE", "เดิม");
  const response = await create(asOwner, "ใหม่", "cafe");
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    error: { details: [{ reason: "key_taken", project: { key: "CAFE", name: "เดิม" } }] },
  });

  // ชื่อและรหัสตรงกันแต่คนอื่นสร้าง ไม่ใช่การส่งซ้ำ
  await newProject(pool, member, orgId, "TEAM", "ทีม");
  expect((await create(asOwner, "ทีม", "TEAM")).status).toBe(409);

  const otherOrg = await newOrgId(pool, owner);
  expect((await create(asOwner, "เดิม", "CAFE", otherOrg)).status).toBe(201);
});

test("เปลี่ยนชื่อแล้วทุกที่เห็นชื่อใหม่ รหัสคงเดิม (AC-5)", async () => {
  const { id } = await newProject(pool, owner, orgId, "CAFE");
  const response = await rename(asOwner, id, " ชื่อ\u200bใหม่ ");
  expect(response.status).toBe(200);
  const renamed = { id, key: "CAFE", name: "ชื่อใหม่" };
  expect(await projectOf(response)).toEqual(renamed);
  expect(await listProjects(asMember)).toEqual([renamed]);
  expect(await json(await board(asMember, id))).toMatchObject({ project: renamed });
});

test("บอร์ดคืนการ์ดทุกสถานะตามลำดับที่เก็บ (AC-6)", async () => {
  const { id } = await newProject(pool, owner, orgId, "CAFE");
  for (const title of ["ก", "ข", "ค", "ง"]) await addCard(pool, owner, orgId, id, title);
  await db.query(
    `UPDATE cards SET position = 10 - number,
       status = (ARRAY['todo', 'in_progress', 'review', 'done'])[number],
       done_at = CASE WHEN number = 4 THEN now() END WHERE project_id = $1`,
    [id],
  );
  expect((await cardsOf(id)).map(({ number, status }) => [number, status])).toEqual([
    [3, "review"],
    [2, "in_progress"],
    [1, "todo"],
    [4, "done"],
  ]);
});

test("สมาชิกเพิ่ม 20 ใบพร้อมกันได้เลข 1 ถึง 20 ต่อท้ายช่องรอทำ (AC-7)", async () => {
  const { id } = await newProject(pool, owner, orgId, "CAFE");
  const responses = await Promise.all(
    Array.from({ length: 20 }, (_, i) => add(asMember, id, { title: `งาน ${i}`, type: "general" })),
  );
  expect(responses.every(({ status }) => status === 201)).toBe(true);
  const numbers = Array.from({ length: 20 }, (_, i) => i + 1);
  expect((await cardsOf(id)).map(({ number }) => number)).toEqual(numbers);

  const card = await cardOf(await add(asMember, id, { title: " สุดท้าย ", type: "build" }));
  expect(card).toEqual({
    number: 21,
    type: "build",
    title: "สุดท้าย",
    status: "todo",
    assignee_id: null,
    pair: null,
    subtasks: { total: 0, done: 0 },
  });
});

test("ส่งคีย์เดิมซ้ำได้การ์ดเดิม แม้การ์ดถูกแก้ไปแล้ว (AC-8)", async () => {
  const { id } = await newProject(pool, owner, orgId, "CAFE");
  const key = randomUUID();
  const send = () => add(asMember, id, { title: "งาน", type: "build" }, key);
  const statuses = (await Promise.all([send(), send(), send()])).map(({ status }) => status);
  expect(statuses.sort()).toEqual([200, 200, 201]);

  await db.query("UPDATE cards SET title = 'แก้แล้ว' WHERE project_id = $1", [id]);
  const again = await send();
  expect(again.status).toBe(200);
  expect(await cardOf(again)).toMatchObject({ number: 1, title: "แก้แล้ว" });
  expect(await cardsOf(id)).toHaveLength(1);
});

test("คีย์เดิมกับข้อมูลหรือคนที่ต่างไปได้ 409 พร้อมการ์ดที่เพิ่มแล้ว (AC-8)", async () => {
  const { id } = await newProject(pool, owner, orgId, "CAFE");
  const body = { title: "งาน", type: "build" };
  await add(asMember, id, body, "k");
  for (const response of [
    await add(asMember, id, { ...body, title: "อื่น" }, "k"),
    await add(asMember, id, { ...body, type: "general" }, "k"),
    await add(asOwner, id, body, "k"),
  ]) {
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { details: [{ reason: "idempotency_mismatch", card: { number: 1, title: "งาน" } }] },
    });
  }
  expect(await cardsOf(id)).toHaveLength(1);
});

test("ข้อมูลการ์ดผิดได้ 400 และเลขไม่เดิน (AC-9)", async () => {
  const { id } = await newProject(pool, owner, orgId, "CAFE");
  const valid = { title: "งาน", type: "build" };
  for (const response of [
    await add(asOwner, id, { ...valid, title: "" }),
    await add(asOwner, id, { ...valid, title: "\u200b" }),
    await add(asOwner, id, { ...valid, title: "ก".repeat(201) }),
    await add(asOwner, id, { ...valid, type: "qa" }),
    await add(asOwner, id, { ...valid, type: "other" }),
    await add(asOwner, id, valid, ""),
    await add(asOwner, id, valid, "a b"),
    await add(asOwner, id, valid, "x".repeat(101)),
  ]) {
    expect(response.status).toBe(400);
  }
  expect((await cardOf(await add(asOwner, id, valid, "x".repeat(100)))).number).toBe(1);
});

test("BR-08 เพิ่มการ์ดหนึ่งครั้งมีประวัติหนึ่งรายการ และไม่เก็บอีเมลแทนชื่อ (AC-10)", async () => {
  const { id } = await newProject(pool, owner, orgId, "CAFE");
  await db.query("UPDATE users SET name = email WHERE id = $1", [member.id]);
  const body = { title: "งาน", type: "build" };
  await add(asOwner, id, body, "k");
  await add(asOwner, id, body, "k");
  await add(asMember, id, body);
  const { rows } = await db.query(
    `SELECT e.actor_kind, e.actor_id, e.actor_name, e.action, e.detail, c.number,
       e.at > now() - interval '1 minute' AS is_recent
     FROM events e JOIN cards c ON c.id = e.card_id WHERE e.project_id = $1 ORDER BY c.number`,
    [id],
  );
  const event = { actor_kind: "user", action: "card_created", detail: body, is_recent: true };
  expect(rows).toEqual([
    { ...event, actor_id: owner.id, actor_name: "ทดสอบ", number: 1 },
    { ...event, actor_id: member.id, actor_name: "สมาชิก", number: 2 },
  ]);
});

test("ครบเพดานแล้วได้ 409 พร้อมเหตุผล (AC-11)", async () => {
  await db.query(
    `INSERT INTO projects (org_id, name, key)
     SELECT $1, 'เต็ม', 'P' || n FROM generate_series(1, 50) n`,
    [orgId],
  );
  const full = await create(asOwner, "ใหม่", "NEW");
  expect(full.status).toBe(409);
  expect(await full.json()).toMatchObject({ error: { details: [{ reason: "limit" }] } });

  const id = (await listProjects(asOwner))[0]?.id as string;
  await db.query(
    `INSERT INTO cards (org_id, project_id, number, type, title, position, create_key, create_hash)
     SELECT $1, $2, n, 'build', 'x', n, n::text, sha256('x') FROM generate_series(1, 1000) n`,
    [orgId, id],
  );
  const response = await add(asOwner, id, { title: "ใหม่", type: "build" });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: { details: [{ reason: "limit" }] } });
});

test("โปรเจกต์ขององค์กรอื่น ที่ไม่มีอยู่ และ id ผิดรูปแบบ ตอบเหมือนกัน (AC-12)", async () => {
  const stranger = await signIn(pool);
  const otherOrg = await newOrgId(pool, stranger);
  const theirs = await newProject(pool, stranger, otherOrg, "BBB");
  const read = async (response: Response) => {
    const { error } = await json<{ error: Record<string, unknown> }>(response);
    return { status: response.status, ...error, request_id: undefined };
  };
  const expected = await read(await board(asOwner, theirs.id, otherOrg));
  expect(expected.status).toBe(404);
  for (const id of [theirs.id, randomUUID(), "not-a-uuid", "%27"]) {
    expect(await read(await board(asOwner, id)), id).toEqual(expected);
    // เนื้อหาผิดด้วย ต้องยังตอบ 404 ก่อน
    expect(await read(await add(asOwner, id, {}, "")), id).toEqual(expected);
    expect(await read(await rename(asOwner, id, "")), id).toEqual(expected);
  }
  await addCard(pool, stranger, otherOrg, theirs.id);
  for (const org of [orgId, otherOrg]) {
    const path = `${org}/projects/${theirs.id}/actions`;
    const body = { name: "ยึด", title: "แทรก", type: "build" };
    expect((await post(asOwner, `${path}/update_project`, body)).status).toBe(404);
    const headers = { "Idempotency-Key": "k" };
    expect((await post(asOwner, `${path}/create_card`, body, headers)).status).toBe(404);
  }
  const asStranger = new Browser(app, ORIGIN).as(stranger);
  await putOnBoard(db, theirs.id);
  expect(await json(await board(asStranger, theirs.id, otherOrg))).toEqual({
    project: theirs,
    members: [{ id: stranger.id, name: "ทดสอบ" }],
    today: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
    sprints: [{ id: expect.any(String), name: "รอบทดสอบ", status: "running" }],
    sprint: expect.objectContaining({ name: "รอบทดสอบ", total: 1, done: 0 }),
    cards: [expect.objectContaining({ number: 1 })],
    done: { total: 0, next_cursor: null },
  });
});

test("คนที่ถูกเอาออกอ่าน เพิ่ม หรือส่งคีย์เดิมซ้ำไม่ได้ (AC-18)", async () => {
  const { id } = await newProject(pool, owner, orgId, "CAFE");
  const body = { title: "งาน", type: "build" };
  expect((await add(asMember, id, body, "k")).status).toBe(201);
  const removed = await asOwner.request(`/api/v1/orgs/${orgId}/members/${member.id}`, {
    method: "DELETE",
    headers: { Origin: ORIGIN },
  });
  expect(removed.status).toBe(204);
  expect((await board(asMember, id)).status).toBe(404);
  expect((await add(asMember, id, body, "k")).status).toBe(404);
  expect((await add(asMember, id, body)).status).toBe(404);
  expect(await cardsOf(id)).toHaveLength(1);
});
