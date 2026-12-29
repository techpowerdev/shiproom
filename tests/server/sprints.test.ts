import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, expect, inject, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { withOrg } from "../../src/db/with-org.ts";
import { joinOrg, newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { createTestApp } from "../support/app.ts";
import { Browser } from "../support/browser.ts";
import { whileLocked } from "../support/locks.ts";
import { addCard, newProject, putOnBoard } from "../support/projects.ts";

const ORIGIN = "http://localhost:3000";
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const db = new pg.Pool({ connectionString: migrateUrl });
const app = createTestApp({ pool });
afterAll(() => Promise.all([pool.end(), db.end()]));

type Sprint = {
  id: string;
  name: string;
  goal: string;
  starts_on: string;
  ends_on: string;
  status: string;
  version: number;
};
type Backlog = {
  today: string;
  members: unknown[];
  sprints: (Sprint & { done_total: number })[];
  cards: { number: number; status: string; sprint_id: string | null; assignee_id: string | null }[];
  done_total: number;
  sprint_count: number;
};
type Problem = {
  code: string;
  message: string;
  details?: { reason?: string; field?: string; rule?: string; today?: string; sprint?: Sprint }[];
};

let owner: TestUser;
let member: TestUser;
let orgId: string;
let projectId: string;
let asMember: Browser;
let today: string;
beforeEach(async () => {
  owner = await signIn(pool);
  member = await signIn(pool, { email: `${randomUUID()}@example.com` });
  orgId = await newOrgId(pool, owner);
  await joinOrg(pool, owner, orgId, member);
  projectId = (await newProject(pool, owner, orgId, "CAFE")).id;
  asMember = new Browser(app, ORIGIN).as(member);
  today = (await backlog()).today;
});

type Target = { from?: Browser; org?: string; project?: string; key?: string };
const act = (
  name: string,
  body: unknown,
  { from = asMember, org = orgId, project = projectId, key = randomUUID() }: Target = {},
) =>
  from.request(`/api/v1/orgs/${org}/projects/${project}/actions/${name}`, {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(body),
  });
const read = (rest = "", { from = asMember, org = orgId, project = projectId }: Target = {}) =>
  from.request(`/api/v1/orgs/${org}/projects/${project}${rest}`);

const json = async <T>(response: Response) => (await response.json()) as T;
const ok = async <T>(response: Response) => {
  expect(response.ok, await response.clone().text()).toBe(true);
  return json<T>(response);
};
const problemOf = async (response: Response) => (await json<{ error: Problem }>(response)).error;
async function expectProblem(response: Response, status: number, reason?: string) {
  const problem = await problemOf(response);
  expect([response.status, problem.details?.[0]?.reason], problem.message).toEqual([
    status,
    reason,
  ]);
  return problem;
}
const backlog = async () => ok<Backlog>(await read("/backlog"));
const sprintOf = async (response: Response) => (await ok<{ sprint: Sprint }>(response)).sprint;

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const plan = (change: object = {}) => ({
  name: "สปรินต์ 1",
  goal: "",
  starts_on: today,
  ends_on: addDays(today, 13),
  ...change,
});
const create = async (change: object = {}) => sprintOf(await act("create_sprint", plan(change)));
const editOf = ({ id, status, ...fields }: Sprint, change: object = {}) => ({
  sprint: id,
  ...fields,
  ...change,
});
const start = ({ id, version }: Sprint, change: object = {}) =>
  act("start_sprint", {
    sprint: id,
    version,
    starts_on: today,
    ends_on: addDays(today, 13),
    ...change,
  });
const schedule = (cards: number[], sprint: string | null) =>
  act("schedule_cards", { cards, sprint });

/** เพิ่มการ์ดเลขถัดไปตรงในฐานข้อมูล */
async function seed(
  count: number,
  { status = "todo", project = projectId, org = orgId, sprint = null as string | null } = {},
) {
  await db.query(
    `WITH project AS (
       UPDATE projects SET last_card_no = last_card_no + $3 WHERE id = $2
       RETURNING last_card_no - $3 AS last_no
     )
     INSERT INTO cards (org_id, project_id, number, type, title, status, done_at, position,
       create_key, create_hash, sprint_id)
     SELECT $1, $2, last_no + n, 'build', 'การ์ด ' || n, $4,
       CASE WHEN $4 = 'done' THEN now() + n * interval '1 second' END,
       last_no + n, gen_random_uuid(), sha256('seed'), $5
     FROM project, generate_series(1, $3) n`,
    [org, project, count, status, sprint],
  );
}
const events = async (number: number) =>
  (
    await db.query<{ action: string; detail: unknown }>(
      `SELECT e.action, e.detail FROM events e JOIN cards c ON c.id = e.card_id
       WHERE e.project_id = $1 AND c.number = $2 ORDER BY e.at`,
      [projectId, number],
    )
  ).rows;
const placesOf = async () =>
  Object.fromEntries((await backlog()).cards.map(({ number, sprint_id }) => [number, sprint_id]));

const snapshot = async (org = orgId) => {
  const tables = ["projects", "sprints", "cards", "subtasks", "events"];
  const reads = tables.map((table) =>
    db.query(`SELECT to_jsonb(t)::text AS row FROM ${table} t WHERE org_id = $1 ORDER BY 1`, [org]),
  );
  return (await Promise.all(reads)).map(({ rows }) => rows);
};
async function expectUnchanged(work: () => Promise<void>, org = orgId) {
  const before = await snapshot(org);
  await work();
  expect(await snapshot(org)).toEqual(before);
}

test("หน้า Backlog แสดงทุกใบที่ยังไม่เสร็จใบละหนึ่งที่ เรียงตามส่วนและสถานะ (AC-1, AC-2)", async () => {
  const late = await create({
    name: "หลัง",
    starts_on: addDays(today, 20),
    ends_on: addDays(today, 30),
  });
  const first = await create({ name: "ก่อน" });
  const second = await create({ name: "วันเดียวกัน", goal: " ขายได้ " });
  await seed(1, { status: "review" });
  await seed(2);
  await seed(1, { status: "in_progress", sprint: first.id });
  await seed(3, { status: "done", sprint: first.id });
  await seed(2, { status: "done" });
  await seed(1);
  await act("delete_card", { card: 10 });

  const page = await backlog();
  expect(page.sprints.map(({ id, done_total }) => [id, done_total])).toEqual([
    [first.id, 3],
    [second.id, 0],
    [late.id, 0],
  ]);
  expect(page.sprints[1]).toEqual({ ...second, goal: "ขายได้", done_total: 0 });
  expect(page.cards.map(({ number, sprint_id }) => [number, sprint_id])).toEqual([
    [2, null],
    [3, null],
    [4, first.id],
    [1, null],
  ]);
  expect(page.done_total).toBe(2);
  expect(page.sprint_count).toBe(3);
  expect(JSON.stringify(page)).not.toMatch(/create_key|create_hash|started_by|@example/);

  // สปรินต์ที่กำลังรันมาก่อน แม้วันเริ่มเดิมอยู่หลังสุด
  await schedule([2], late.id);
  await ok(await start(late));
  expect((await backlog()).sprints[0]?.id).toBe(late.id);
  const board = await ok<{ sprints: unknown[] }>(await read());
  expect(board.sprints).toEqual([
    { id: late.id, name: "หลัง", status: "running" },
    { id: first.id, name: "ก่อน", status: "planned" },
    { id: second.id, name: "วันเดียวกัน", status: "planned" },
  ]);
});

test("ดูใบที่เสร็จของแต่ละส่วนจนครบโดยไม่ซ้ำและไม่ข้าม (AC-1)", async () => {
  const sprint = await create();
  await seed(120, { status: "done", sprint: sprint.id });
  await seed(3, { status: "done" });
  const readAll = async (place: string) => {
    const numbers: number[] = [];
    let cursor: string | null = null;
    do {
      const next: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
      const page: { cards: { number: number }[]; next_cursor: string | null } = await ok(
        await read(`/cards?status=done&sprint=${place}${next}`),
      );
      expect(page.cards.length).toBeLessThanOrEqual(50);
      numbers.push(...page.cards.map(({ number }) => number));
      cursor = page.next_cursor;
    } while (cursor);
    return numbers;
  };
  expect(await readAll(sprint.id)).toEqual(Array.from({ length: 120 }, (_, i) => 120 - i));
  expect(await readAll("none")).toEqual([123, 122, 121]);
});

test("ค่าที่ผิดได้ 400 และไม่มีอะไรเปลี่ยน (AC-3, AC-18)", async () => {
  const sprint = await create();
  await expectUnchanged(async () => {
    const wrong: [string, object][] = [
      ["name", { name: "" }],
      ["name", { name: "ก".repeat(81) }],
      ["goal", { goal: "ก".repeat(201) }],
      ["goal", { goal: undefined }],
      ["starts_on", { starts_on: "2026-02-30" }],
      ["starts_on", { starts_on: 1 }],
      ["ends_on", { ends_on: "x" }],
      ["ends_on", { ends_on: addDays(today, -1) }],
      ["ends_on", { ends_on: addDays(today, 90) }],
    ];
    for (const [field, change] of wrong) {
      for (const response of [
        await act("create_sprint", plan(change)),
        await act("update_sprint", editOf(sprint, change)),
      ]) {
        expect([response.status, (await problemOf(response)).details?.[0]?.field]).toEqual([
          400,
          field,
        ]);
      }
    }
    for (const response of [
      await act("update_sprint", editOf(sprint, { version: 0 })),
      await act("update_sprint", editOf(sprint, { sprint: "x" })),
      await act("delete_sprint", { sprint: "x" }),
      await act("delete_sprint", { sprint: null }),
      await start(sprint, { sprint: 1 }),
      await start(sprint, { version: "1" }),
      await start(sprint, { ends_on: addDays(today, 90) }),
      await act("create_card", { title: "ก", type: "build", sprint: "x" }),
      await act("create_sprint", plan(), { key: "" }),
      await read("/cards?status=done&sprint=x"),
      await read("/cards?deleted=true&sprint=none"),
    ]) {
      expect(response.status, await response.clone().text()).toBe(400);
    }
  });
  expect(await create({ ends_on: addDays(today, 89) })).toMatchObject({ version: 1 });
});

test("สร้างซ้ำด้วยคีย์เดิมได้อันเดิม และข้อมูลใหม่ได้ 409 (AC-4)", async () => {
  const key = randomUUID();
  const replies = await Promise.all([1, 2, 3].map(() => act("create_sprint", plan(), { key })));
  const sprints = await Promise.all(replies.map(sprintOf));
  expect(new Set(sprints.map(({ id }) => id)).size).toBe(1);
  await expectProblem(
    await act("create_sprint", plan({ name: "อื่น" }), { key }),
    409,
    "idempotency_mismatch",
  );
  expect((await backlog()).sprints).toHaveLength(1);
});

test("วางสปรินต์ได้ไม่เกิน 20 แม้ส่งพร้อมกัน และส่งซ้ำของเดิมยังได้ (AC-4)", async () => {
  const key = randomUUID();
  await act("create_sprint", plan(), { key });
  for (let i = 0; i < 17; i++) await create();
  const replies = await Promise.all([1, 2, 3, 4].map(() => act("create_sprint", plan())));
  expect(replies.map(({ status }) => status).sort()).toEqual([201, 201, 409, 409]);
  await expectProblem(await act("create_sprint", plan()), 409, "limit");
  expect((await act("create_sprint", plan(), { key })).status).toBe(200);
});

/** ย้อนวันเริ่มของสปรินต์ที่กำลังรันให้เหมือนเริ่มมาแล้วหลายวัน */
const shiftBack = (id: string, days: number, length: number) =>
  db.query(
    "UPDATE sprints SET starts_on = $2::date, ends_on = $2::date + $3::integer WHERE id = $1",
    [id, addDays(today, -days), length - 1],
  );
const readSprint = async (id: string) => {
  const sprint = (await backlog()).sprints.find((one) => one.id === id);
  if (!sprint) throw new Error("ไม่พบสปรินต์");
  const { done_total, ...rest } = sprint;
  return rest;
};

test("แก้สปรินต์ที่วางไว้ได้ทุกช่อง ที่กำลังรันได้ตามกติกา (AC-5)", async () => {
  const sprint = await create();
  const change = { name: "ใหม่", goal: "ข", starts_on: "2026-01-01", ends_on: "2026-01-02" };
  expect(await sprintOf(await act("update_sprint", editOf(sprint, change)))).toEqual({
    ...sprint,
    ...change,
    version: 2,
  });

  await seed(1, { sprint: sprint.id });
  await ok(await start(await readSprint(sprint.id)));
  await shiftBack(sprint.id, 10, 8);
  const running = await readSprint(sprint.id);
  const edit = (next: object) => act("update_sprint", editOf(running, next));
  await expectUnchanged(async () => {
    await expectProblem(await edit({ starts_on: addDays(today, -9) }), 422, "start_date_fixed");
    await expectProblem(await edit({ ends_on: addDays(today, -1) }), 422, "ends_before_today");
  });
  // เลยกำหนดแล้วแก้เฉพาะชื่อได้
  const renamed = await sprintOf(await edit({ name: "ยังไม่จบ" }));
  expect(renamed).toEqual({ ...running, name: "ยังไม่จบ", version: running.version + 1 });
  expect((await act("update_sprint", editOf(renamed, { ends_on: today }))).status).toBe(200);
});

test("คนอื่นแก้หรือเริ่มไปก่อน ค่าเก่าบันทึกทับและกดเริ่มไม่ได้ (AC-6)", async () => {
  const sprint = await create();
  await seed(1, { sprint: sprint.id });
  const edited = await sprintOf(await act("update_sprint", editOf(sprint, { name: "ของเขา" })));
  await expectUnchanged(async () => {
    const stale = await act("update_sprint", editOf(sprint, { name: "ของฉัน" }));
    expect((await expectProblem(stale, 409, "stale")).details?.[0]?.sprint).toEqual(edited);
    expect((await expectProblem(await start(sprint), 409, "stale")).details?.[0]?.sprint).toEqual(
      edited,
    );
    // ค่าตรงกับปัจจุบันถือว่าสำเร็จ แม้ version เก่า
    expect(await sprintOf(await act("update_sprint", editOf(sprint, { name: "ของเขา" })))).toEqual(
      edited,
    );
  });
  await ok(await start(edited, { ends_on: addDays(today, 3) }));
  const late = editOf(edited, { starts_on: addDays(today, 5), ends_on: addDays(today, 9) });
  await expectProblem(await act("update_sprint", late), 409, "stale");
});

test("ลบสปรินต์แล้วการ์ดทุกใบไปท้าย Backlog ตามลำดับเดิมพร้อมประวัติ (AC-7, AC-17)", async () => {
  const sprint = await create({ name: "รอบแรก" });
  await seed(2, { sprint: sprint.id });
  await seed(1);
  await seed(1, { status: "done", sprint: sprint.id });
  await seed(1, { sprint: sprint.id });
  await act("delete_card", { card: 5 });
  const { rows: before } = await db.query(
    "SELECT done_at FROM cards WHERE number = 4 AND project_id = $1",
    [projectId],
  );

  expect((await act("delete_sprint", { sprint: sprint.id })).status).toBe(204);
  const page = await backlog();
  expect(page.sprints).toEqual([]);
  expect(page.cards.map(({ number, sprint_id }) => [number, sprint_id])).toEqual([
    [3, null],
    [1, null],
    [2, null],
  ]);
  expect(page.done_total).toBe(1);
  const { rows: after } = await db.query(
    "SELECT done_at FROM cards WHERE number = 4 AND project_id = $1",
    [projectId],
  );
  expect(after).toEqual(before);
  const moved = {
    action: "card_scheduled",
    detail: { from: { sprint_id: sprint.id, name: "รอบแรก" }, to: null, cause: "sprint_deleted" },
  };
  for (const number of [1, 2, 4]) expect(await events(number)).toEqual([moved]);
  expect((await events(5)).at(-1)).toEqual(moved);

  const deleted = await ok<{ cards: { sprint: unknown }[] }>(await read("/cards?deleted=true"));
  expect(deleted.cards.map((card) => card.sprint)).toEqual([null]);
  const restored = await ok<{ card: { sprint: unknown } }>(await act("restore_card", { card: 5 }));
  expect(restored.card.sprint).toBeNull();
  expect((await placesOf())[5]).toBeNull();
  await expectProblem(await act("delete_sprint", { sprint: sprint.id }), 404, "sprint_not_found");

  const history = await ok<{ events: { change: unknown }[] }>(await read("/cards/1/events"));
  expect(history.events[0]?.change).toEqual({
    action: "card_scheduled",
    from: "รอบแรก",
    to: null,
    cause: "sprint_deleted",
  });
});

test("ลบสปรินต์ที่กำลังรันไม่ได้ ทั้งที่มีการ์ดและที่ว่าง (AC-7)", async () => {
  const sprint = await create();
  await seed(1, { sprint: sprint.id });
  await ok(await start(sprint));
  await expectProblem(await act("delete_sprint", { sprint: sprint.id }), 422, "sprint_running");
  await ok(await schedule([1], null));
  await expectProblem(await act("delete_sprint", { sprint: sprint.id }), 422, "sprint_running");
  expect((await backlog()).sprints).toHaveLength(1);
});

test("กู้คืนการ์ดกลับไปสปรินต์เดิมที่ยังอยู่ และบอกว่าอยู่ที่ไหน (AC-7)", async () => {
  const sprint = await create({ name: "รอบแรก" });
  await seed(1, { sprint: sprint.id });
  await act("delete_card", { card: 1 });
  const place = { id: sprint.id, name: "รอบแรก", status: "planned" };
  const deleted = await ok<{ cards: { sprint: unknown }[] }>(await read("/cards?deleted=true"));
  expect(deleted.cards[0]?.sprint).toEqual(place);
  const restored = await ok<{ card: { sprint: unknown } }>(await act("restore_card", { card: 1 }));
  expect(restored.card.sprint).toEqual(place);
  const full = await ok<{ card: { sprint: unknown } }>(await read("/cards/1"));
  expect(full.card.sprint).toEqual(place);
});

test("ลบสปรินต์ที่มีการ์ดเสร็จ 5,000 ใบภายใน 3 วินาที (AC-7)", async () => {
  const sprint = await create();
  await seed(5000, { status: "done", sprint: sprint.id });
  // ระบบจริงเก็บสถิติเองหลังข้อมูลเพิ่ม ถ้าไม่มีสถิติ การตรวจ foreign key ของประวัติไล่ทุกการ์ดซ้ำทุกใบ
  await db.query("ANALYZE cards");
  const began = performance.now();
  expect((await act("delete_sprint", { sprint: sprint.id })).status).toBe(204);
  expect(performance.now() - began).toBeLessThan(3000);
  expect((await backlog()).done_total).toBe(5000);
  const { rows } = await db.query(
    "SELECT count(DISTINCT card_id)::integer AS cards, count(*)::integer AS total FROM events WHERE project_id = $1",
    [projectId],
  );
  expect(rows).toEqual([{ cards: 5000, total: 5000 }]);
});

test("สร้าง ใส่การ์ด แล้วลบสปรินต์ซ้ำหลายรอบ ตำแหน่งไม่โตเป็นเท่าตัว (AC-7)", async () => {
  await seed(3);
  for (let i = 0; i < 12; i++) {
    const sprint = await create();
    await ok(await act("move_cards", { cards: [1], status: "in_progress" }));
    await ok(await schedule([1, 3], sprint.id));
    await ok(await act("move_cards", { cards: [1], status: "todo", before: 2 }));
    expect((await act("delete_sprint", { sprint: sprint.id })).status).toBe(204);
  }
  const { rows } = await db.query("SELECT max(position) AS top FROM cards WHERE project_id = $1", [
    projectId,
  ]);
  expect(rows[0].top).toBeLessThan(100);
});

test("ย้ายการ์ดแล้วสถานะ ผู้รับผิดชอบ และงานย่อยคงเดิม และไปท้ายสถานะเดิมตามลำดับที่ส่ง (AC-8, AC-17)", async () => {
  const sprint = await create({ name: "รอบแรก" });
  await seed(4);
  await seed(1, { status: "review" });
  await seed(2, { status: "done" });
  await ok(await act("assign_cards", { cards: [3], user: member.id }));
  await ok(await act("add_subtasks", { card: 3, titles: ["ก"] }));
  await ok(await schedule([4], sprint.id));

  const target = sprint.id.toUpperCase();
  const reply = await ok<{ cards: { number: number }[] }>(await schedule([3, 1, 5, 4, 6], target));
  expect(reply.cards.map(({ number }) => number)).toEqual([3, 1, 5, 4, 6]);
  const page = await backlog();
  expect(page.cards.map(({ number, sprint_id }) => [number, sprint_id])).toEqual([
    [2, null],
    [4, sprint.id],
    [3, sprint.id],
    [1, sprint.id],
    [5, sprint.id],
  ]);
  expect(page.cards.find(({ number }) => number === 3)).toMatchObject({
    status: "todo",
    assignee_id: member.id,
    subtasks: { total: 1, done: 0 },
  });
  expect([page.sprints[0]?.done_total, page.done_total]).toEqual([1, 1]);
  const scheduled = async (number: number) =>
    (await events(number)).filter(({ action }) => action === "card_scheduled");
  expect(await scheduled(4)).toHaveLength(1);
  expect(await scheduled(1)).toEqual([
    {
      action: "card_scheduled",
      detail: { from: null, to: { sprint_id: sprint.id, name: "รอบแรก" }, cause: "user" },
    },
  ]);
  await expectUnchanged(async () => {
    await ok(await schedule([3, 1], sprint.id));
  });
});

test("ใบหนึ่งผิด ไม่มีใบไหนย้าย และรายการที่ผิดได้ 400 (AC-9)", async () => {
  const sprint = await create();
  await seed(201);
  await expectUnchanged(async () => {
    await expectProblem(await schedule([1, 999], sprint.id), 404, "card_not_found");
    await expectProblem(await schedule([1], randomUUID()), 404, "sprint_not_found");
    const everyCard = Array.from({ length: 201 }, (_, i) => i + 1);
    for (const body of [
      { cards: [], sprint: sprint.id },
      { cards: [1, 1], sprint: sprint.id },
      { cards: everyCard, sprint: sprint.id },
      { cards: [1], sprint: "x" },
      // ไม่ส่งสปรินต์ต้องไม่ถูกตีความว่าเป็น Backlog
      { cards: [1] },
    ]) {
      expect((await act("schedule_cards", body)).status).toBe(400);
    }
  });
  expect(
    (
      await schedule(
        Array.from({ length: 200 }, (_, i) => i + 1),
        sprint.id,
      )
    ).status,
  ).toBe(200);
});

test("เริ่มสปรินต์แล้ววันเริ่มเป็นวันนี้และวันจบตามที่ยืนยัน (AC-10, AC-12)", async () => {
  const sprint = await create({ starts_on: addDays(today, -30), ends_on: addDays(today, -20) });
  await seed(1, { sprint: sprint.id });
  const ends_on = addDays(today, 10);
  const running = await sprintOf(await start(sprint, { ends_on }));
  expect(running).toEqual({ ...sprint, status: "running", starts_on: today, ends_on, version: 2 });
  const { rows } = await db.query("SELECT started_by, started_at FROM sprints WHERE id = $1", [
    sprint.id,
  ]);
  expect(rows[0]).toEqual({ started_by: member.id, started_at: expect.any(Date) });

  await expectUnchanged(async () => {
    expect(await sprintOf(await start(sprint, { ends_on }))).toEqual(running);
    const other = await start(sprint, { ends_on: addDays(today, 11) });
    await expectProblem(other, 409, "already_started");
  });
  // ส่งซ้ำหลังข้ามวันยังสำเร็จ
  await shiftBack(sprint.id, 1, 5);
  const again = { starts_on: addDays(today, -1), ends_on: addDays(today, 3) };
  expect((await start(sprint, again)).status).toBe(200);
});

test("วันเปลี่ยนระหว่างยืนยันได้ 409 พร้อมวันใหม่ และใช้เขตเวลาขององค์กร (AC-10)", async () => {
  const sprint = await create();
  await seed(1, { sprint: sprint.id });
  // สองเขตนี้ห่างกัน 26 ชั่วโมง จึงเป็นคนละวันเสมอไม่ว่ารันเวลาไหน
  const setZone = (zone: string) =>
    db.query("UPDATE organizations SET time_zone = $2 WHERE id = $1", [orgId, zone]);
  await setZone("Etc/GMT+12");
  const west = (await backlog()).today;
  await setZone("Pacific/Kiritimati");
  const east = (await backlog()).today;
  expect(west < east).toBe(true);
  await expectUnchanged(async () => {
    const reply = await start(sprint, { starts_on: west, ends_on: addDays(west, 5) });
    expect((await expectProblem(reply, 409, "day_changed")).details?.[0]?.today).toBe(east);
  });
  const reply = await start(sprint, { starts_on: east, ends_on: addDays(east, 5) });
  expect((await sprintOf(reply)).starts_on).toBe(east);
});

test("เริ่มสปรินต์ที่ว่างไม่ได้ การ์ดที่ลบไม่นับ (AC-11)", async () => {
  const sprint = await create();
  await seed(1, { sprint: sprint.id });
  await act("delete_card", { card: 1 });
  const problem = await expectProblem(await start(sprint), 422, "sprint_empty");
  expect(problem.message).toBe("เพิ่มการ์ดอย่างน้อยหนึ่งใบก่อนเริ่ม");
});

test("BR-09 เริ่มสองสปรินต์พร้อมกันสำเร็จอันเดียว และบอกชื่ออันที่รันอยู่ (AC-11)", async () => {
  const sprints = [await create({ name: "หนึ่ง" }), await create({ name: "สอง" })];
  for (const { id } of sprints) await seed(1, { sprint: id });
  const replies = await Promise.all(sprints.map((sprint) => start(sprint)));
  expect(replies.map(({ status }) => status).sort()).toEqual([200, 422]);
  const lost = replies.find(({ status }) => status === 422) as Response;
  const problem = await expectProblem(lost, 422, "another_sprint_running");
  const [running] = (await backlog()).sprints;
  expect(running?.status).toBe("running");
  expect(problem.message).toContain(running?.name);
  expect(problem.details?.[0]?.rule).toBe("BR-09");
});

test("BR-09 ฐานข้อมูลไม่ยอมให้มีสองสปรินต์ที่รันอยู่ (AC-11)", async () => {
  const [one, two] = [await create(), await create()];
  await seed(1, { sprint: one.id });
  const run = "UPDATE sprints SET status = 'running', started_at = now() WHERE id = $1";
  await db.query(run, [one.id]);
  await expect(db.query(run, [two.id])).rejects.toThrow("one_running_sprint");
});

/** รันหนึ่งคำสั่งด้วยบัญชีของแอปในฐานะองค์กรนี้ */
const asApp = (sql: string, values: unknown[] = []) =>
  withOrg(pool, orgId, member.id, ({ client }) => client.query(sql, values));

test("บัญชีของแอปลบสปรินต์ที่มีการ์ด และชี้การ์ดไปสปรินต์ของโปรเจกต์หรือองค์กรอื่นไม่ได้ (AC-7, AC-18)", async () => {
  const mine = await create();
  await seed(1, { sprint: mine.id });
  await expect(asApp("DELETE FROM sprints WHERE id = $1", [mine.id])).rejects.toThrow(
    "foreign key",
  );
  const sibling = await newProject(pool, owner, orgId, "OTHER");
  const inSibling = await sprintOf(await act("create_sprint", plan(), { project: sibling.id }));
  for (const id of [inSibling.id, (await sprintOfOtherOrg()).id]) {
    await expect(
      asApp("UPDATE cards SET sprint_id = $1 WHERE project_id = $2", [id, projectId]),
    ).rejects.toThrow("foreign key");
  }
  expect(await placesOf()).toEqual({ 1: mine.id });
});

test("บัญชีของแอปอ่าน แก้ และลบสปรินต์ขององค์กรอื่นไม่ได้ และแก้คีย์ไม่ได้ (AC-18)", async () => {
  const { id } = await sprintOfOtherOrg();
  for (const sql of [
    "SELECT * FROM sprints WHERE id = $1",
    "UPDATE sprints SET name = 'x' WHERE id = $1",
    "DELETE FROM sprints WHERE id = $1",
  ]) {
    expect((await asApp(sql, [id])).rowCount, sql).toBe(0);
  }
  await expect(asApp("UPDATE sprints SET create_key = 'x'")).rejects.toThrow("permission denied");
});

async function sprintOfOtherOrg(): Promise<Sprint> {
  const stranger = await signIn(pool);
  const org = await newOrgId(pool, stranger);
  const { id: project } = await newProject(pool, stranger, org, "THEIRS");
  const from = new Browser(app, ORIGIN).as(stranger);
  return sprintOf(await act("create_sprint", plan(), { from, org, project }));
}

test("เพิ่มการ์ดเข้าสปรินต์หรือ Backlog และส่งซ้ำได้แม้สปรินต์ถูกลบ (AC-16, AC-17)", async () => {
  const sprint = await create({ name: "รอบแรก" });
  const key = randomUUID();
  const body = { title: "ก", type: "build", sprint: sprint.id };
  await ok(await act("create_card", body, { key }));
  await ok(await act("create_card", { title: "ข", type: "build" }));
  await ok(await act("create_card", { title: "ค", type: "build", sprint: null }));
  expect(await placesOf()).toEqual({ 1: sprint.id, 2: null, 3: null });
  expect(await events(1)).toEqual([
    {
      action: "card_created",
      detail: { type: "build", title: "ก", sprint: { sprint_id: sprint.id, name: "รอบแรก" } },
    },
  ]);
  expect((await events(2))[0]?.detail).toEqual({ type: "build", title: "ข" });

  await act("delete_sprint", { sprint: sprint.id });
  await expectUnchanged(async () => {
    const upper = { ...body, sprint: sprint.id.toUpperCase() };
    const again = await act("create_card", upper, { key });
    expect([again.status, (await json<{ card: { number: number } }>(again)).card.number]).toEqual([
      200, 1,
    ]);
    await expectProblem(
      await act("create_card", { ...body, sprint: null }, { key }),
      409,
      "idempotency_mismatch",
    );
    // เลขการ์ดไม่เดิน
    await expectProblem(await act("create_card", body), 404, "sprint_not_found");
  });
});

test("บันทึกประวัติไม่ได้ ไม่มีอะไรเปลี่ยน (AC-17)", async () => {
  const sprint = await create();
  await seed(1);
  const filled = await create();
  await seed(1, { sprint: filled.id });
  await db.query(
    `ALTER TABLE events ADD CONSTRAINT no_events_${projectId.replaceAll("-", "")}
     CHECK (project_id <> '${projectId}')`,
  );
  try {
    await expectUnchanged(async () => {
      expect((await schedule([1], sprint.id)).status).toBe(500);
      const card = { title: "ก", type: "build", sprint: sprint.id };
      expect((await act("create_card", card)).status).toBe(500);
      expect((await act("delete_sprint", { sprint: filled.id })).status).toBe(500);
    });
  } finally {
    await db.query(`ALTER TABLE events DROP CONSTRAINT no_events_${projectId.replaceAll("-", "")}`);
  }
});

test("รหัสของโปรเจกต์อื่น องค์กรอื่น และที่ไม่มีอยู่ ตอบเหมือนกันทุกตัวอักษร (AC-18)", async () => {
  const mine = await create();
  await seed(1);
  const stranger = await signIn(pool);
  const otherOrg = await newOrgId(pool, stranger);
  const theirs = await newProject(pool, stranger, otherOrg, "THEIRS");
  const asStranger = new Browser(app, ORIGIN).as(stranger);
  const inOtherOrg = await sprintOf(
    await act("create_sprint", plan(), { from: asStranger, org: otherOrg, project: theirs.id }),
  );
  const sibling = await newProject(pool, owner, orgId, "SIBLING");
  const inSibling = await sprintOf(await act("create_sprint", plan(), { project: sibling.id }));

  const requests: ((sprint: string) => Promise<Response>)[] = [
    (sprint) => act("update_sprint", editOf(mine, { sprint })),
    (sprint) => act("delete_sprint", { sprint }),
    (sprint) => start(mine, { sprint }),
    (sprint) => act("schedule_cards", { cards: [1], sprint }),
    (sprint) => act("create_card", { title: "ก", type: "build", sprint }),
    (sprint) => read(`/cards?status=done&sprint=${sprint}`),
  ];
  const work = async () => {
    for (const request of requests) {
      const answers = new Set<string>();
      for (const id of [inSibling.id, inOtherOrg.id, randomUUID()]) {
        const response = await request(id);
        expect(response.status).toBe(404);
        answers.add((await response.text()).replace(/"request_id":"[^"]*"/, ""));
      }
      expect(answers.size).toBe(1);
    }
  };
  await expectUnchanged(() => expectUnchanged(work), otherOrg);
});

test("คนที่ถูกเอาออกระหว่างรอคิวได้ 404 และไม่มีอะไรเปลี่ยน (AC-19)", async () => {
  const sprint = await create();
  await seed(1, { sprint: sprint.id });
  const requests = () => [
    act("create_sprint", plan()),
    act("update_sprint", editOf(sprint, { name: "ใหม่" })),
    act("delete_sprint", { sprint: sprint.id }),
    start(sprint),
    schedule([1], null),
  ];
  await expectUnchanged(async () => {
    const replies = await whileLocked(db, projectId, async (waitForQueue) => {
      const waiting = requests();
      await waitForQueue(waiting.length);
      await db.query("DELETE FROM memberships WHERE org_id = $1 AND user_id = $2", [
        orgId,
        member.id,
      ]);
      return waiting;
    });
    for (const reply of await Promise.all(replies)) expect(reply.status).toBe(404);
    for (const reply of await Promise.all(requests())) expect(reply.status).toBe(404);
    expect((await read("/backlog")).status).toBe(404);
  });
});

test("รอคิวนานเกินกำหนดได้ 503 พร้อม Retry-After และไม่มีอะไรเปลี่ยน (AC-19)", async () => {
  const sprint = await create();
  await seed(1, { sprint: sprint.id });
  await expectUnchanged(() =>
    whileLocked(db, projectId, async () => {
      const replies = await Promise.all([
        act("create_sprint", plan()),
        act("update_sprint", editOf(sprint, { name: "ใหม่" })),
        act("delete_sprint", { sprint: sprint.id }),
        start(sprint),
        schedule([1], null),
      ]);
      for (const reply of replies) {
        expect([reply.status, reply.headers.get("Retry-After")]).toEqual([503, "2"]);
      }
    }),
  );
}, 15_000);

test("ลบสปรินต์พร้อมกับย้ายการ์ดเข้าหรือเริ่ม ไม่มีการ์ดหาย (AC-7, AC-9)", async () => {
  await seed(1);
  for (let i = 0; i < 5; i++) {
    const sprint = await create();
    const [removed, moved] = await Promise.all([
      act("delete_sprint", { sprint: sprint.id }),
      schedule([1], sprint.id),
    ]);
    expect(removed.status).toBe(204);
    expect([200, 404]).toContain(moved.status);
    expect(await placesOf()).toEqual({ 1: null });
  }
  const sprint = await create();
  await ok(await schedule([1], sprint.id));
  const [removed, started] = await Promise.all([
    act("delete_sprint", { sprint: sprint.id }),
    start(sprint),
  ]);
  expect([
    [204, 404],
    [422, 200],
  ]).toContainEqual([removed.status, started.status]);
  expect(await placesOf()).toEqual({ 1: removed.status === 204 ? null : sprint.id });
});

test("เอาคนที่เริ่มสปรินต์ออกและลบบัญชีแล้วสปรินต์ยังอยู่ (AC-10)", async () => {
  const sprint = await create();
  await seed(1, { sprint: sprint.id });
  await ok(await start(sprint));
  await db.query("DELETE FROM memberships WHERE user_id = $1", [member.id]);
  await db.query("DELETE FROM users WHERE id = $1", [member.id]);
  const { rows } = await db.query("SELECT status, started_by FROM sprints WHERE id = $1", [
    sprint.id,
  ]);
  expect(rows).toEqual([{ status: "running", started_by: null }]);
});

type Board = {
  today: string;
  sprint: (Sprint & { total: number; done: number }) | null;
  cards: { number: number; status: string }[];
  done: { total: number; next_cursor: string | null };
};
const board = async () => ok<Board>(await read());

test("บอร์ดมีเฉพาะการ์ดของสปรินต์ที่กำลังรัน และนับตรงกับหัวบอร์ด (AC-13, AC-15)", async () => {
  const sprint = await create({ goal: "ขายได้" });
  const other = await create({ name: "รอบหน้า" });
  await seed(3, { sprint: sprint.id });
  await seed(60, { status: "done", sprint: sprint.id });
  await seed(2, { sprint: other.id });
  await seed(2, { status: "done" });
  await seed(1);
  // วางไว้แต่ยังไม่เริ่ม บอร์ดจึงยังว่าง
  expect(await board()).toMatchObject({
    today,
    sprint: null,
    cards: [],
    done: { total: 0, next_cursor: null },
  });

  expect((await act("delete_card", { card: 1 })).status).toBe(204);
  const started = await sprintOf(await start(sprint));
  const page = await board();
  expect(page.sprint).toEqual({ ...started, total: 62, done: 60 });
  expect(page.done.total).toBe(60);
  expect(page.cards.map(({ number }) => number)).toEqual([
    2,
    3,
    ...Array.from({ length: 50 }, (_, n) => 63 - n),
  ]);
  const rest = await ok<{ cards: { number: number }[]; next_cursor: string | null }>(
    await read(`/cards?status=done&sprint=${sprint.id}&cursor=${page.done.next_cursor}`),
  );
  expect(rest.cards.map(({ number }) => number)).toEqual(
    Array.from({ length: 10 }, (_, n) => 13 - n),
  );
  expect(rest.next_cursor).toBeNull();
});

test("ย้ายการ์ดออกจากสปรินต์ที่รันจนหมด สปรินต์ยังรันอยู่และนับเป็นศูนย์ (AC-13, AC-15)", async () => {
  const sprint = await create();
  await seed(1, { sprint: sprint.id });
  await ok(await start(sprint));
  await ok(await schedule([1], null));
  expect(await board()).toMatchObject({
    sprint: { id: sprint.id, status: "running", total: 0, done: 0 },
    cards: [],
  });
});

test("สองโปรเจกต์ขององค์กรเดียวกันรันพร้อมกัน บอร์ดไม่ปนกัน (AC-13, AC-18)", async () => {
  const sprint = await create({ name: "ของเรา" });
  await seed(1, { sprint: sprint.id });
  await seed(2, { status: "done", sprint: sprint.id });
  await ok(await start(sprint));
  const other = await newProject(pool, owner, orgId, "OTHER");
  await addCard(pool, owner, orgId, other.id, "ของอีกโปรเจกต์");
  await putOnBoard(db, other.id);

  type Full = Omit<Board, "cards"> & { sprints: { name: string }[]; cards: { title: string }[] };
  const [ours, theirs] = [
    await ok<Full>(await read()),
    await ok<Full>(await read("", { project: other.id })),
  ];
  expect(ours).toMatchObject({ sprint: { name: "ของเรา", total: 3, done: 2 }, done: { total: 2 } });
  expect(ours.sprints.map(({ name }) => name)).toEqual(["ของเรา"]);
  expect(ours.cards).toHaveLength(3);
  expect(theirs).toMatchObject({ sprint: { name: "รอบทดสอบ", total: 1, done: 0 } });
  expect(theirs.sprints.map(({ name }) => name)).toEqual(["รอบทดสอบ"]);
  expect(theirs.cards.map(({ title }) => title)).toEqual(["ของอีกโปรเจกต์"]);
  expect(theirs.done.total).toBe(0);
});
