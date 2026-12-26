import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, expect, inject, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { tickSubtask } from "../../src/db/subtasks.ts";
import { withOrg } from "../../src/db/with-org.ts";
import { joinOrg, newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { createTestApp } from "../support/app.ts";
import { Browser } from "../support/browser.ts";
import { addCard, newProject } from "../support/projects.ts";

const ORIGIN = "http://localhost:3000";
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const db = new pg.Pool({ connectionString: migrateUrl });
const app = createTestApp({ pool });
afterAll(() => Promise.all([pool.end(), db.end()]));

type Subtask = { id: string; title: string; done: boolean };
type Card = {
  number: number;
  title: string;
  status: string;
  detail: string;
  version: number;
  subtasks: Subtask[];
};
type Listed = {
  number: number;
  status: string;
  assignee_id: string | null;
  subtasks: { total: number; done: number };
};
type Problem = { code: string; message: string; details?: Record<string, unknown>[] };

let owner: TestUser;
let member: TestUser;
let orgId: string;
let projectId: string;
let asMember: Browser;
beforeEach(async () => {
  owner = await signIn(pool);
  member = await signIn(pool, { email: `${randomUUID()}@example.com` });
  orgId = await newOrgId(pool, owner);
  await joinOrg(pool, owner, orgId, member);
  projectId = (await newProject(pool, owner, orgId, "CAFE")).id;
  asMember = new Browser(app, ORIGIN).as(member);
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
const problemOf = async (response: Response) => (await json<{ error: Problem }>(response)).error;
const cardOf = async (response: Response) => {
  expect(response.ok, await response.clone().text()).toBe(true);
  return (await json<{ card: Card }>(response)).card;
};
const getCard = async (number: number) => cardOf(await read(`/cards/${number}`));
const board = async (target?: Target) =>
  json<{ cards: Listed[]; done: { total: number; next_cursor: string | null } }>(
    await read("", target),
  );
const column = async (status: string) =>
  (await board()).cards.filter((card) => card.status === status).map(({ number }) => number);

/** เพิ่มการ์ดเลข 1 ถึง n ตรงในฐานข้อมูล */
async function seed(
  count: number,
  { type = "build", status = "todo", project = projectId, org = orgId } = {},
) {
  await db.query(
    `WITH project AS (
       UPDATE projects SET last_card_no = last_card_no + $3 WHERE id = $2
       RETURNING last_card_no - $3 AS last_no
     )
     INSERT INTO cards (org_id, project_id, number, type, title, status, done_at, position,
       create_key, create_hash)
     SELECT $1, $2, last_no + n, $4, 'การ์ด ' || n, $5, CASE WHEN $5 = 'done' THEN now() END,
       last_no + n, gen_random_uuid(), sha256('seed')
     FROM project, generate_series(1, $3) n`,
    [org, project, count, type, status],
  );
}
const addSubtasks = async (number: number, titles: string[]) =>
  (await cardOf(await act("add_subtasks", { card: number, titles }))).subtasks;
const tick = (number: number, subtask: Subtask | undefined, done = true) =>
  act("tick_subtask", { card: number, subtask: subtask?.id, done });
const assign = (cards: number[], user: unknown) => act("assign_cards", { cards, user });
const move = (cards: number[], status: string, before?: number | null) =>
  act("move_cards", { cards, status, before });

/** ประวัติตามเวลาที่บันทึก */
const events = async (project = projectId) =>
  (
    await db.query<{ action: string; detail: unknown; number: number; actor_id: string }>(
      `SELECT e.action, e.detail, c.number, e.actor_id FROM events e
       JOIN cards c ON c.id = e.card_id WHERE e.project_id = $1 ORDER BY e.at`,
      [project],
    )
  ).rows;

/** ทุกแถวขององค์กร ใช้ตรวจว่าไม่มีอะไรเปลี่ยน */
const snapshot = async (org = orgId) => {
  const tables = ["projects", "cards", "subtasks", "subtask_requests", "events"];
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

test("แก้ชื่อและรายละเอียด การขึ้นบรรทัดคงอยู่ และบันทึกประวัติโดยไม่เก็บรายละเอียด (AC-2, AC-18)", async () => {
  await seed(1);
  const edit = { card: 1, version: 1, title: " ใหม่ ", detail: "ก\r\n\nข <b>" };
  const saved = await cardOf(await act("update_card", edit));
  expect(saved).toEqual({
    number: 1,
    type: "build",
    title: "ใหม่",
    status: "todo",
    assignee_id: null,
    detail: "ก\n\nข <b>",
    version: 2,
    subtasks: [],
  });
  expect(await getCard(1)).toEqual(saved);
  await cardOf(await act("update_card", { ...edit, version: 2, detail: "" }));
  expect(await events()).toEqual([
    {
      action: "card_updated",
      detail: { title: { from: "การ์ด 1", to: "ใหม่" }, detail_changed: true },
      number: 1,
      actor_id: member.id,
    },
    { action: "card_updated", detail: { detail_changed: true }, number: 1, actor_id: member.id },
  ]);
});

test("ข้อมูลที่แก้ผิดได้ 400 พร้อมช่องที่ผิด (AC-2, AC-19)", async () => {
  await seed(1);
  const edit = { card: 1, version: 1, title: "ก", detail: "" };
  await expectUnchanged(async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ ...edit, title: " " }, "title"],
      [{ ...edit, title: "ก".repeat(201) }, "title"],
      [{ ...edit, title: undefined }, "title"],
      [{ ...edit, detail: "ก".repeat(10_001) }, "detail"],
      [{ ...edit, detail: undefined }, "detail"],
      [{ ...edit, version: undefined }, "version"],
      [{ ...edit, version: "1" }, "version"],
      ...[undefined, null, "1", 0, -1, 1.5, 2_147_483_648, 1e300, [1], {}].map(
        (card): [Record<string, unknown>, string] => [{ ...edit, card }, "card"],
      ),
    ];
    for (const [body, field] of cases) {
      const response = await act("update_card", body);
      expect(response.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect((await problemOf(response)).details).toEqual([{ field }]);
    }
  });
});

test("คนอื่นแก้ไปก่อนได้ 409 พร้อมค่าล่าสุด ส่งค่าเดียวกับปัจจุบันถือว่าสำเร็จ (AC-3)", async () => {
  await seed(1);
  const first = { card: 1, version: 1, title: "คนแรก", detail: "ก" };
  const latest = await cardOf(await act("update_card", first));
  await expectUnchanged(async () => {
    const response = await act("update_card", { ...first, title: "คนที่สอง" });
    expect(response.status).toBe(409);
    expect((await problemOf(response)).details).toEqual([{ reason: "stale", card: latest }]);
    expect(await cardOf(await act("update_card", first))).toEqual(latest);
  });
  // การติ๊กและย้ายไม่ทำให้คนที่กำลังพิมพ์บันทึกไม่ได้
  const [subtask] = await addSubtasks(1, ["ข้อ"]);
  await tick(1, subtask);
  expect((await act("update_card", { ...first, version: 2, title: "ทับ" })).status).toBe(200);
});

test("แก้พร้อมกันจาก version เดียวกันสำเร็จคนเดียว (AC-3)", async () => {
  await seed(1);
  const responses = await Promise.all(
    ["ก", "ข", "ค"].map((title) => act("update_card", { card: 1, version: 1, title, detail: "" })),
  );
  expect(responses.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
});

test("เพิ่มงานย่อยตามลำดับ ส่งซ้ำได้ผลเดิมแม้ข้อถูกลบและการ์ดย้ายไปแล้ว (AC-4)", async () => {
  await seed(1);
  const body = { card: 1, titles: ["ก", "", " ข ", "ค"] };
  const sends = await Promise.all([1, 2, 3].map(() => act("add_subtasks", body, { key: "k" })));
  expect(sends.map(({ status }) => status).sort()).toEqual([200, 200, 201]);
  const { subtasks } = await getCard(1);
  expect(subtasks.map(({ title, done }) => [title, done])).toEqual([
    ["ก", false],
    ["ข", false],
    ["ค", false],
  ]);

  await act("remove_subtask", { card: 1, subtask: subtasks[0]?.id });
  await move([1], "review");
  await expectUnchanged(async () => {
    const again = await cardOf(await act("add_subtasks", body, { key: "k" }));
    expect(again).toMatchObject({ status: "review", subtasks: [{ title: "ข" }, { title: "ค" }] });
    for (const response of [
      await act("add_subtasks", { card: 1, titles: ["อื่น"] }, { key: "k" }),
      await act("add_subtasks", body, { key: "k", from: new Browser(app, ORIGIN).as(owner) }),
    ]) {
      expect(response.status).toBe(409);
      expect((await problemOf(response)).details).toEqual([{ reason: "idempotency_mismatch" }]);
    }
  });
  await move([1], "done");
  expect((await act("add_subtasks", body, { key: "k" })).status).toBe(200);
});

test("เกิน 50 ข้อต่อครั้งหรือ 100 ข้อต่อการ์ด ไม่มีข้อไหนถูกเพิ่ม (AC-4)", async () => {
  await seed(1);
  const lines = (count: number) => Array.from({ length: count }, (_, i) => `ข้อ ${i}`);
  expect((await act("add_subtasks", { card: 1, titles: lines(51) })).status).toBe(400);
  expect((await act("add_subtasks", { card: 1, titles: lines(50) }, { key: "" })).status).toBe(400);
  await addSubtasks(1, lines(50));
  await addSubtasks(1, lines(49));
  const over = await act("add_subtasks", { card: 1, titles: lines(2) });
  expect(over.status).toBe(409);
  expect((await problemOf(over)).details).toEqual([{ reason: "limit" }]);
  expect((await act("add_subtasks", { card: 1, titles: ["ร้อย"] }, { key: "k" })).status).toBe(201);
  // ครบเพดานแล้วยังส่งซ้ำได้ และข้อใหม่อยู่ท้ายสุด
  const again = await cardOf(await act("add_subtasks", { card: 1, titles: ["ร้อย"] }, { key: "k" }));
  expect(again.subtasks).toHaveLength(100);
  expect(again.subtasks.at(-1)?.title).toBe("ร้อย");
});

test("BR-01 ติ๊กข้อใดก็ตามขณะรอทำ การ์ดไปกำลังทำท้ายช่อง (AC-5)", async () => {
  await seed(3);
  await move([3], "in_progress");
  const [, second, third] = await addSubtasks(1, ["ก", "ข", "ค"]);
  expect(await cardOf(await tick(1, second))).toMatchObject({ status: "in_progress" });
  expect(await column("in_progress")).toEqual([3, 1]);

  // ถูกย้ายกลับมารอทำทั้งที่มีข้อที่ติ๊กแล้ว
  await move([1], "todo");
  expect(await cardOf(await tick(1, third))).toMatchObject({ status: "in_progress" });
  expect((await board()).cards.find(({ number }) => number === 1)?.subtasks).toEqual({
    total: 3,
    done: 2,
  });
});

test.each([
  ["build", "review"],
  ["general", "done"],
])("BR-02 ติ๊กครบแล้ว %s ไป %s แม้มีข้อเดียวหรือติ๊กพร้อมกัน (AC-6)", async (type, end) => {
  await seed(2, { type });
  const [only] = await addSubtasks(1, ["ข้อเดียว"]);
  expect(await cardOf(await tick(1, only))).toMatchObject({ status: end });

  const [a, b] = await addSubtasks(2, ["ก", "ข"]);
  expect((await Promise.all([tick(2, a), tick(2, b)])).every(({ ok }) => ok)).toBe(true);
  expect((await getCard(2)).status).toBe(end);
  const moves = (await events()).filter(({ action }) => action === "card_moved");
  expect(moves.map(({ number, detail }) => [number, detail])).toEqual([
    [1, { from: "todo", to: end, cause: "subtask_ticked" }],
    [2, { from: "todo", to: "in_progress", cause: "subtask_ticked" }],
    [2, { from: "in_progress", to: end, cause: "subtask_ticked" }],
  ]);
});

test("ขอค่าที่เป็นอยู่แล้ว สำเร็จโดยไม่มีอะไรเปลี่ยน แม้การ์ดเสร็จแล้ว (AC-7)", async () => {
  await seed(1, { type: "general" });
  const [a, b] = await addSubtasks(1, ["ก", "ข"]);
  await tick(1, a);
  await move([1], "todo");
  await expectUnchanged(async () => {
    expect((await tick(1, a, true)).status).toBe(200);
    expect((await tick(1, b, false)).status).toBe(200);
  });
  await move([1], "done");
  await expectUnchanged(async () => {
    expect((await tick(1, a, true)).status).toBe(200);
    expect((await tick(1, b, false)).status).toBe(200);
  });
});

test("เพิ่มหรือเอาติ๊กออกขณะรอตรวจ การ์ดกลับไปกำลังทำ ลบแล้วอยู่ที่เดิม (AC-8, AC-22)", async () => {
  await seed(1);
  const [a, b] = await addSubtasks(1, ["ก", "ข"]);
  await tick(1, a);
  await tick(1, b);
  expect(await cardOf(await tick(1, b, false))).toMatchObject({ status: "in_progress" });
  // เหลือแต่ข้อที่ติ๊กแล้ว ให้คนย้ายเอง
  const removed = await cardOf(await act("remove_subtask", { card: 1, subtask: b?.id }));
  expect(removed).toMatchObject({ status: "in_progress", subtasks: [{ title: "ก", done: true }] });
  await move([1], "review");
  await addSubtasks(1, ["ค"]);
  expect((await getCard(1)).status).toBe("in_progress");
  await move([1], "review");
  expect(await cardOf(await act("remove_subtask", { card: 1, subtask: a?.id }))).toMatchObject({
    status: "review",
  });

  const causes = (await events())
    .filter(({ action }) => action === "card_moved")
    .map(({ detail }) => (detail as { cause: string }).cause);
  expect(causes).toEqual([
    "subtask_ticked",
    "subtask_ticked",
    "subtask_unticked",
    "user",
    "subtasks_added",
    "user",
  ]);
  const { rows } = await db.query("SELECT returned_count FROM cards WHERE project_id = $1", [
    projectId,
  ]);
  expect(rows[0].returned_count).toBe(0);
});

test("การ์ดที่เสร็จแล้วแก้งานย่อยไม่ได้ แต่แก้ชื่อได้ (AC-8)", async () => {
  await seed(1, { type: "general" });
  const [a, b] = await addSubtasks(1, ["ก", "ข"]);
  await tick(1, a);
  await move([1], "done");
  await expectUnchanged(async () => {
    for (const response of [
      await act("add_subtasks", { card: 1, titles: ["ค"] }),
      await act("remove_subtask", { card: 1, subtask: a?.id }),
      await tick(1, a, false),
      await tick(1, b, true),
    ]) {
      expect(response.status).toBe(422);
      expect(await problemOf(response)).toMatchObject({
        code: "RULE_REJECTED",
        message: expect.stringContaining("CAFE-1"),
        details: [{ reason: "card_done", card: "CAFE-1" }],
      });
    }
  });
  const edit = { card: 1, version: 1, title: "แก้คำผิด", detail: "" };
  expect(await cardOf(await act("update_card", edit))).toMatchObject({ status: "done" });
});

test("ย้ายผิดกติกาได้ 422 พร้อมเหตุผล และการ์ดอยู่ที่เดิม (AC-9)", async () => {
  await seed(1);
  await seed(1, { type: "general" });
  await seed(1, { type: "qa" });
  const cases: [number, string, Record<string, unknown>][] = [
    [1, "done", { reason: "build_needs_review", rule: "BR-04", card: "CAFE-1" }],
    [2, "review", { reason: "general_has_no_review", card: "CAFE-2" }],
    [3, "in_progress", { reason: "qa_not_supported", card: "CAFE-3" }],
  ];
  await expectUnchanged(async () => {
    for (const [number, status, detail] of cases) {
      const response = await move([number], status);
      expect(response.status).toBe(422);
      expect((await problemOf(response)).details).toEqual([detail]);
    }
  });
  await move([2], "done");
  const reopened = await move([2], "todo");
  expect(reopened.status).toBe(422);
  expect((await problemOf(reopened)).details).toEqual([
    { reason: "done_reopens_to_in_progress", card: "CAFE-2" },
  ]);
});

test("แทรก ย้ายไปท้ายช่อง และหลายใบ ได้ลำดับที่สั่ง (AC-10)", async () => {
  await seed(6);
  expect((await move([5], "todo", 2)).status).toBe(200);
  expect(await column("todo")).toEqual([1, 5, 2, 3, 4, 6]);
  await move([4, 1], "todo", 5);
  expect(await column("todo")).toEqual([4, 1, 5, 2, 3, 6]);
  await move([4], "todo", null);
  expect(await column("todo")).toEqual([1, 5, 2, 3, 6, 4]);
  await move([1], "todo", 5);
  expect(await column("todo")).toEqual([1, 5, 2, 3, 6, 4]);

  await move([3, 1], "in_progress");
  await move([2], "in_progress", 1);
  expect(await column("in_progress")).toEqual([3, 2, 1]);
  // ไม่ระบุจุดแทรก ใบที่อยู่ช่องนั้นแล้วไม่ขยับ
  await move([3, 4], "in_progress");
  expect(await column("in_progress")).toEqual([3, 2, 1, 4]);
  await move([6, 3], "review", null);
  expect(await column("review")).toEqual([6, 3]);
  expect(await column("todo")).toEqual([5]);
});

test("แทรกจุดเดิมซ้ำ 100 ครั้งลำดับยังถูก แม้ตำแหน่งเคยซ้ำกัน (AC-10)", async () => {
  await seed(5);
  await db.query("UPDATE cards SET position = 1 WHERE project_id = $1", [projectId]);
  let expected = [1, 2, 3, 4, 5];
  for (let i = 0; i < 100; i++) {
    const moved = (i % 2) + 1;
    await move([moved], "todo", 5);
    expected = [...expected.filter((n) => n !== moved && n !== 5), moved, 5];
    expect(await column("todo"), `ครั้งที่ ${i}`).toEqual(expected);
  }
});

test("BR-11 ใบหนึ่งผิดกติกาหรือไม่พบ ไม่มีใบไหนเปลี่ยน และบอกทุกใบที่ผิด (AC-11)", async () => {
  await seed(3);
  await move([2], "review");
  await expectUnchanged(async () => {
    const rejected = await move([2, 1, 3], "done");
    expect(rejected.status).toBe(422);
    expect((await problemOf(rejected)).details?.map(({ card }) => card)).toEqual([
      "CAFE-1",
      "CAFE-3",
    ]);
    const missing = await move([1, 99], "in_progress");
    expect(missing.status).toBe(404);
    expect((await problemOf(missing)).details).toEqual([
      { reason: "card_not_found", card: "CAFE-99" },
    ]);
  });
});

test("รายการการ์ดหรือจุดแทรกผิดได้ 400 (AC-11, AC-19)", async () => {
  await seed(3);
  await move([3], "in_progress");
  const many = Array.from({ length: 201 }, (_, i) => i + 1);
  await expectUnchanged(async () => {
    for (const body of [
      { cards: [], status: "todo" },
      { cards: [1, 1], status: "in_progress" },
      { cards: many, status: "in_progress" },
      { cards: 1, status: "in_progress" },
      { cards: [1, "2"], status: "in_progress" },
      { cards: [1], status: "later" },
      { cards: [1] },
      { cards: [1], status: "todo", before: 1 },
      { cards: [1], status: "todo", before: 3 },
      { cards: [1], status: "todo", before: 99 },
      { cards: [1], status: "todo", before: "2" },
      { cards: [1], status: "todo", before: 2_147_483_648 },
      { cards: [1], status: "done", before: null },
      { cards: [1], status: "done", before: 2 },
    ]) {
      const response = await act("move_cards", body);
      expect(response.status, JSON.stringify(body).slice(0, 80)).toBe(400);
    }
  });
});

test("ย้าย 200 ใบในคำสั่งเดียว มีประวัติใบละรายการ (AC-11, AC-18)", async () => {
  await seed(200);
  const numbers = Array.from({ length: 200 }, (_, i) => 200 - i);
  expect((await move(numbers, "in_progress")).status).toBe(200);
  expect(await column("in_progress")).toEqual(numbers);
  expect(await events()).toHaveLength(200);
});

test("มอบหมายหลายใบ เปลี่ยนคน และเอาออก มีประวัติเฉพาะใบที่เปลี่ยน (AC-11, AC-12, AC-18)", async () => {
  await seed(2);
  await seed(1, { type: "general", status: "done" });
  await db.query("UPDATE users SET name = email WHERE id = $1", [member.id]);
  const response = await assign([2, 1, 3], member.id.toUpperCase());
  expect(response.status).toBe(200);
  const { cards } = await json<{ cards: Listed[] }>(response);
  expect(cards.map(({ number, assignee_id }) => [number, assignee_id])).toEqual([
    [2, member.id],
    [1, member.id],
    [3, member.id],
  ]);
  expect(await getCard(1)).toMatchObject({ assignee_id: member.id, version: 1, status: "todo" });
  await assign([1, 2], owner.id);
  await assign([2, 3], null);
  await expectUnchanged(async () => {
    expect((await assign([1], owner.id)).status).toBe(200);
    expect((await assign([2, 3], null)).status).toBe(200);
  });

  const byCard = Map.groupBy(await events(), ({ number }) => number);
  const historyOf = (number: number) =>
    byCard.get(number)?.map(({ action, detail }) => [action, detail]);
  // ชื่อที่เป็นอีเมลต้องไม่ถูกเก็บถาวร
  const toMember = ["card_assigned", { user_id: member.id, name: "สมาชิก" }];
  const toOwner = ["card_assigned", { user_id: owner.id, name: "ทดสอบ" }];
  const removed = (user_id: string) => ["card_unassigned", { user_id, cause: "user" }];
  expect(historyOf(1)).toEqual([toMember, toOwner]);
  expect(historyOf(2)).toEqual([toMember, toOwner, removed(owner.id)]);
  expect(historyOf(3)).toEqual([toMember, removed(member.id)]);
});

test("มอบหมายให้คนนอก คนที่ไม่มีอยู่ หรือ id ผิดรูปแบบ ได้ 400 เหมือนกัน (AC-12, AC-19)", async () => {
  await seed(2);
  const stranger = await signIn(pool);
  await newOrgId(pool, stranger);
  await expectUnchanged(async () => {
    const answers = new Set<string>();
    for (const user of [stranger.id, randomUUID(), "x", "", 5, undefined, [member.id], {}]) {
      const response = await assign([1], user);
      expect(response.status).toBe(400);
      const { message, details } = await problemOf(response);
      answers.add(JSON.stringify([message, details]));
    }
    expect([...answers]).toEqual([expect.stringContaining('[{"field":"user"}]')]);
    for (const cards of [[], [1, 1], 1, ["1"]]) {
      expect((await act("assign_cards", { cards, user: member.id })).status).toBe(400);
    }
    const missing = await assign([1, 99, 2], member.id);
    expect((await problemOf(missing)).details).toEqual([
      { reason: "card_not_found", card: "CAFE-99" },
    ]);
  });
});

test("ลบแล้วหายจากทุกที่ กู้คืนแล้วกลับมาครบที่ท้ายช่องเดิม (AC-14, AC-18)", async () => {
  await seed(3);
  const [a] = await addSubtasks(1, ["ก", "ข"]);
  await tick(1, a);
  await move([1], "todo", 2);
  const before = await getCard(1);
  expect((await act("delete_card", { card: 1 })).status).toBe(204);
  expect(await column("todo")).toEqual([2, 3]);

  await expectUnchanged(async () => {
    const edit = { card: 1, version: 1, title: "ก", detail: "" };
    for (const response of [
      await read("/cards/1"),
      await act("update_card", edit),
      await move([1], "in_progress"),
      await move([2, 1], "in_progress"),
      await assign([2, 1], owner.id),
      await act("delete_card", { card: 1 }),
      await act("add_subtasks", { card: 1, titles: ["ค"] }),
      await tick(1, a, false),
      await act("remove_subtask", { card: 1, subtask: a?.id }),
      await act("restore_card", { card: 2 }),
    ]) {
      expect(response.status).toBe(404);
      expect((await problemOf(response)).details?.[0]?.reason).toBe("card_not_found");
    }
    expect((await move([2], "todo", 1)).status).toBe(400);
  });

  const deleted = await json<{ cards: unknown[]; next_cursor: null }>(
    await read("/cards?deleted=true"),
  );
  expect(deleted).toEqual({
    cards: [expect.objectContaining({ number: 1, deleted_at: expect.stringMatching(/Z$/) })],
    next_cursor: null,
  });
  expect((await act("restore_card", { card: 1 })).status).toBe(200);
  expect(await getCard(1)).toEqual(before);
  expect(await column("todo")).toEqual([2, 3, 1]);
  expect((await act("restore_card", { card: 1 })).status).toBe(404);
  expect((await events()).slice(-2).map(({ action, detail }) => [action, detail])).toEqual([
    ["card_deleted", {}],
    ["card_restored", {}],
  ]);
});

test("กู้คืนได้ภายใน 30 วันเท่านั้น (AC-14)", async () => {
  await seed(2);
  await act("delete_card", { card: 1 });
  await act("delete_card", { card: 2 });
  await db.query(
    `UPDATE cards SET deleted_at = now() - interval '30 days'
       + CASE number WHEN 1 THEN interval '1 minute' ELSE interval '-1 minute' END
     WHERE project_id = $1`,
    [projectId],
  );
  const { cards } = await json<{ cards: Listed[] }>(await read("/cards?deleted=true"));
  expect(cards.map(({ number }) => number)).toEqual([1]);
  expect((await act("restore_card", { card: 2 })).status).toBe(404);
  expect((await act("restore_card", { card: 1 })).status).toBe(200);
});

test("การ์ดที่เสร็จแล้วกู้คืนกลับไปตามเวลาที่เสร็จเดิม (AC-14)", async () => {
  await seed(3, { type: "general" });
  for (const number of [1, 2, 3]) await move([number], "done");
  await act("delete_card", { card: 2 });
  expect(await board()).toMatchObject({ done: { total: 2 } });
  await act("restore_card", { card: 2 });
  expect(await column("done")).toEqual([3, 2, 1]);
});

test("เปิดใหม่หรือกู้คืนจนเกินเพดานได้ 409 และการ์ดที่ลบไม่นับ (AC-15)", async () => {
  await seed(1, { status: "done" });
  await seed(1000);
  const isFull = async (response: Response) => {
    expect(response.status).toBe(409);
    expect((await problemOf(response)).details).toEqual([{ reason: "limit" }]);
  };
  await expectUnchanged(async () => isFull(await move([1], "in_progress")));
  await act("delete_card", { card: 2 });
  const added = await cardOf(await act("create_card", { title: "แทน", type: "build" }));
  await expectUnchanged(async () => {
    await isFull(await act("restore_card", { card: 2 }));
    await isFull(await act("create_card", { title: "เกิน", type: "build" }));
  });
  await act("delete_card", { card: added.number });
  expect((await move([1], "in_progress")).status).toBe(200);
});

test("ส่งเพิ่มการ์ดซ้ำด้วยคีย์ของการ์ดที่ลบแล้วได้ 404 โดยไม่เกิดใบใหม่ (AC-15)", async () => {
  const body = { title: "งาน", type: "build" };
  const { number } = await cardOf(await act("create_card", body, { key: "k" }));
  await act("delete_card", { card: number });
  await expectUnchanged(async () => {
    for (const again of [body, { ...body, title: "อื่น" }]) {
      const response = await act("create_card", again, { key: "k" });
      expect(response.status).toBe(404);
      expect((await problemOf(response)).details).toEqual([
        { reason: "card_not_found", card: `CAFE-${number}` },
      ]);
    }
  });
});

async function readAllDone() {
  const first = await board();
  const numbers = first.cards.filter(({ status }) => status === "done").map((c) => c.number);
  const sizes = [numbers.length];
  let cursor = first.done.next_cursor;
  while (cursor) {
    const page = await json<{ cards: Listed[]; next_cursor: string | null }>(
      await read(`/cards?status=done&cursor=${cursor}`),
    );
    numbers.push(...page.cards.map(({ number }) => number));
    sizes.push(page.cards.length);
    cursor = page.next_cursor;
  }
  return { numbers, sizes, total: first.done.total };
}

test("ช่องเสร็จแบ่งหน้าจนครบโดยไม่ซ้ำและไม่ข้าม แม้เสร็จพร้อมกันหรือต่างกันไมโครวินาที (AC-17)", async () => {
  await seed(120, { type: "general" });
  const numbers = Array.from({ length: 120 }, (_, i) => i + 1);
  await move(numbers, "done");
  const expected = { numbers: numbers.toReversed(), sizes: [50, 50, 20], total: 120 };
  expect(await readAllDone()).toEqual(expected);

  await db.query(
    `UPDATE cards SET done_at = '2026-01-01T00:00:00.123Z'::timestamptz
       + number * interval '1 microsecond' WHERE project_id = $1`,
    [projectId],
  );
  expect(await readAllDone()).toEqual(expected);
  // พอดีหนึ่งหน้าต้องไม่มีหน้าถัดไป
  await move(numbers.slice(0, 70), "in_progress");
  expect(await readAllDone()).toMatchObject({ sizes: [50], total: 50 });
});

test("การ์ดที่ย้ายเข้าออกช่องเสร็จระหว่างอ่านบอร์ด อยู่ช่องเดียวเสมอและไม่หาย (AC-17)", async () => {
  await seed(1, { type: "general" });
  let isMoving = true;
  const moves = (async () => {
    for (let i = 0; i < 40; i++) await move([1], i % 2 === 0 ? "done" : "in_progress");
    isMoving = false;
  })();
  while (isMoving) {
    const { cards, done } = await board();
    expect(cards.map(({ number }) => number)).toEqual([1]);
    expect(done.total).toBe(cards[0]?.status === "done" ? 1 : 0);
  }
  await moves;
});

test("cursor ผิดได้ 400 และใช้ cursor ของโปรเจกต์อื่นไม่เห็นข้อมูลของโปรเจกต์นั้น (AC-17, AC-19)", async () => {
  const encode = (text: string) => Buffer.from(text).toString("base64url");
  for (const query of [
    "",
    "?status=todo",
    "?status=done&deleted=true",
    "?deleted=false",
    "?status=done&cursor=",
    "?status=done&cursor=x",
    ...[
      "2026-01-01T00:00:00.000000Z",
      "2026-02-30T00:00:00.000000Z|1",
      "2026-01-01T25:00:00.000000Z|1",
      "0000-01-01T00:00:00.000000Z|1",
      "now|1",
      "2026-01-01T00:00:00.000000Z|0",
      "2026-01-01T00:00:00.000000Z|2147483648",
      "2026-01-01T00:00:00.000000Z|1|1",
    ].map((text) => `?status=done&cursor=${encode(text)}`),
  ]) {
    expect((await read(`/cards${query}`)).status, query).toBe(400);
  }

  const other = await newProject(pool, owner, orgId, "TEA");
  await seed(60, { status: "done", project: other.id });
  const { next_cursor } = (await board({ project: other.id })).done;
  expect(next_cursor).toEqual(expect.any(String));
  const response = await read(`/cards?status=done&cursor=${next_cursor}`);
  expect(await json(response)).toEqual({ cards: [], next_cursor: null });
});

test("BR-08 จัดลำดับในช่องเดิมและคำสั่งที่ไม่เปลี่ยนอะไรไม่มีประวัติ (AC-18)", async () => {
  await seed(3);
  await move([3], "todo", 1);
  await move([1, 2], "todo");
  await move([1], "todo", null);
  expect(await events()).toEqual([]);
});

test("BR-08 เวลาในประวัติเรียงตามลำดับที่เกิดจริง แม้คำสั่งหลังเริ่มก่อนแต่รอคิว (AC-18)", async () => {
  await seed(1);
  const [subtask] = await addSubtasks(1, ["ก"]);
  await withOrg(pool, orgId, member.id, async (context) => {
    // transaction นี้เริ่มก่อน แต่ได้ทำทีหลัง
    await move([1], "in_progress");
    const request = { number: 1, subtaskId: subtask?.id as string, done: true };
    await tickSubtask({ ...context, actorName: "ก" }, projectId, request);
  });
  expect(
    (await events()).map(({ action, detail }) => [action, (detail as { to?: string }).to]),
  ).toEqual([
    ["subtasks_added", undefined],
    ["card_moved", "in_progress"],
    ["subtask_ticked", undefined],
    ["card_moved", "review"],
  ]);
});

test("BR-08 บันทึกประวัติไม่ได้แล้วไม่มีอะไรเปลี่ยนในทุกคำสั่ง (AC-18)", async () => {
  await seed(4);
  const [a, b] = await addSubtasks(1, ["ก", "ข"]);
  await tick(1, a);
  await act("delete_card", { card: 4 });
  await db.query("UPDATE users SET name = $2 WHERE id = $1", [member.id, `ล้มเหลว ${projectId}`]);
  await db.query(`
    CREATE FUNCTION fail_card_event() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'event failed'; END $$;
    REVOKE ALL ON FUNCTION fail_card_event() FROM PUBLIC;
    CREATE TRIGGER fail_card_event BEFORE INSERT ON events FOR EACH ROW
      WHEN (NEW.actor_name = 'ล้มเหลว ${projectId}') EXECUTE FUNCTION fail_card_event();`);
  try {
    await expectUnchanged(async () => {
      for (const response of [
        await act("create_card", { title: "ใหม่", type: "build" }),
        await act("update_card", { card: 1, version: 1, title: "ใหม่", detail: "" }),
        await move([2, 3], "in_progress"),
        await assign([2, 3], owner.id),
        await act("delete_card", { card: 2 }),
        await act("restore_card", { card: 4 }),
        await act("add_subtasks", { card: 1, titles: ["ค"] }),
        await tick(1, b),
        await tick(1, a, false),
        await act("remove_subtask", { card: 1, subtask: b?.id }),
      ]) {
        expect(response.status).toBe(500);
      }
    });
  } finally {
    await db.query("DROP TRIGGER fail_card_event ON events; DROP FUNCTION fail_card_event()");
  }
});

/** ทุกคำสั่งที่รับเลขการ์ดหรืองานย่อย */
const commandsOn = (card: number, subtask: string): [string, Record<string, unknown>][] => [
  ["update_card", { card, version: 1, title: "ยึด", detail: "" }],
  ["move_cards", { cards: [card], status: "in_progress" }],
  ["assign_cards", { cards: [card], user: owner.id }],
  ["delete_card", { card }],
  ["restore_card", { card }],
  ["add_subtasks", { card, titles: ["แทรก"] }],
  ["tick_subtask", { card, subtask, done: true }],
  ["remove_subtask", { card, subtask }],
];

test("เลขการ์ดที่มีเฉพาะในโปรเจกต์หรือองค์กรอื่น ตอบเหมือนไม่เคยมี (AC-19)", async () => {
  await seed(1);
  const sibling = await newProject(pool, owner, orgId, "TEA");
  await seed(5, { project: sibling.id });
  const stranger = await signIn(pool);
  const theirOrg = await newOrgId(pool, stranger);
  const theirs = await newProject(pool, stranger, theirOrg, "CAFE");
  await seed(6, { project: theirs.id, org: theirOrg });

  const answer = async (response: Response, number: number) => {
    const { message, details } = await problemOf(response);
    const text = JSON.stringify([response.status, message, details]);
    return text.replaceAll(`CAFE-${number}`, "CAFE-n");
  };
  const theirsBefore = await snapshot(theirOrg);
  await expectUnchanged(async () => {
    // 5 มีในโปรเจกต์ข้างเคียง 6 มีเฉพาะองค์กรอื่น 7 ไม่มีที่ไหนเลย
    const answers = await Promise.all(
      [5, 6, 7].map(async (number) => {
        const results = [await answer(await read(`/cards/${number}`), number)];
        for (const [name, body] of commandsOn(number, randomUUID())) {
          results.push(await answer(await act(name, body), number));
        }
        results.push(await answer(await move([1, number], "in_progress"), number));
        return results;
      }),
    );
    expect(answers[0]?.every((text) => text.startsWith("[404"))).toBe(true);
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);

    const inserts = await Promise.all(
      [5, 6, 7].map(async (number) => answer(await move([1], "todo", number), number)),
    );
    expect(inserts[0]).toMatch(/^\[400/);
    expect(new Set(inserts).size).toBe(1);
  });
  expect(await snapshot(theirOrg)).toEqual(theirsBefore);
});

test("งานย่อยของการ์ดอื่น โปรเจกต์อื่น หรือองค์กรอื่น ได้ 404 เหมือนกัน (AC-19)", async () => {
  await seed(2);
  await addSubtasks(1, ["ของใบนี้"]);
  const [sameProject] = await addSubtasks(2, ["ใบอื่น"]);
  const sibling = await newProject(pool, owner, orgId, "TEA");
  await addCard(pool, owner, orgId, sibling.id);
  const stranger = await signIn(pool);
  const theirOrg = await newOrgId(pool, stranger);
  const theirs = await newProject(pool, stranger, theirOrg, "CAFE");
  await addCard(pool, stranger, theirOrg, theirs.id);
  const body = { card: 1, titles: ["ลับ"] };
  const inSibling = await cardOf(await act("add_subtasks", body, { project: sibling.id }));
  const from = new Browser(app, ORIGIN).as(stranger);
  const inTheirs = await cardOf(
    await act("add_subtasks", body, { from, org: theirOrg, project: theirs.id }),
  );
  const ids = [sameProject?.id, inSibling.subtasks[0]?.id, inTheirs.subtasks[0]?.id, randomUUID()];
  const theirsBefore = await snapshot(theirOrg);
  await expectUnchanged(async () => {
    for (const subtask of ids) {
      for (const response of [
        await act("tick_subtask", { card: 1, subtask, done: true }),
        await act("tick_subtask", { card: 1, subtask, done: false }),
        await act("remove_subtask", { card: 1, subtask }),
      ]) {
        expect(response.status).toBe(404);
        expect((await problemOf(response)).details).toEqual([{ reason: "subtask_not_found" }]);
      }
    }
    for (const subtask of [undefined, null, 5, "x", [ids[0]]]) {
      const response = await act("tick_subtask", { card: 1, subtask, done: true });
      expect(response.status).toBe(400);
      expect((await act("remove_subtask", { card: 1, subtask })).status).toBe(400);
    }
    const [own] = (await getCard(1)).subtasks;
    for (const done of [undefined, null, "true", 1]) {
      const response = await act("tick_subtask", { card: 1, subtask: own?.id, done });
      expect(response.status).toBe(400);
    }
  });
  expect(await snapshot(theirOrg)).toEqual(theirsBefore);
});

test("คนนอกส่งคำสั่งที่ถูกต้องไปที่โปรเจกต์ขององค์กรอื่นไม่ได้ (AC-19)", async () => {
  await seed(1);
  const [subtask] = await addSubtasks(1, ["ก"]);
  const stranger = await signIn(pool);
  const theirOrg = await newOrgId(pool, stranger);
  const from = new Browser(app, ORIGIN).as(stranger);
  await expectUnchanged(async () => {
    for (const org of [orgId, theirOrg]) {
      const commands = commandsOn(1, subtask?.id as string);
      commands.push(["create_card", { title: "แทรก", type: "build" }]);
      for (const [name, body] of commands) {
        const response = await act(name, body, { from, org });
        expect(response.status, name).toBe(404);
        expect((await problemOf(response)).details, name).toBeUndefined();
      }
      for (const path of ["/cards/1", "/cards?status=done", "/cards?deleted=true"]) {
        expect((await read(path, { from, org })).status, path).toBe(404);
      }
    }
  });
});

test("เลขการ์ดใน path ที่ผิดชนิดหรือเกินช่วงได้ 404 (AC-19)", async () => {
  await seed(1);
  for (const no of ["0", "-1", "1.5", "01", "1e0", "abc", "2147483648", "99999999999", "%00"]) {
    const response = await read(`/cards/${no}`);
    expect(response.status, no).toBe(404);
    expect((await problemOf(response)).details?.[0]?.reason, no).toBe("card_not_found");
  }
});

test("เปิดการ์ดที่เสร็จแล้วใหม่นับเพิ่มครั้งละหนึ่ง การย้ายอื่นไม่นับ (AC-22)", async () => {
  await seed(1);
  const returned = async () =>
    (await db.query("SELECT returned_count, done_at FROM cards WHERE project_id = $1", [projectId]))
      .rows[0];
  for (const status of ["in_progress", "review", "in_progress", "todo", "review", "done"]) {
    expect((await move([1], status)).status, status).toBe(200);
  }
  expect(await returned()).toEqual({ returned_count: 0, done_at: expect.any(Date) });
  await move([1], "in_progress");
  expect(await returned()).toEqual({ returned_count: 1, done_at: null });
  await move([1], "review");
  await move([1], "done");
  await move([1], "in_progress");
  expect((await returned()).returned_count).toBe(2);
});

/** ถือล็อกของโปรเจกต์ไว้ระหว่าง work เหมือนมีคำสั่งอื่นที่ยังไม่จบ */
async function whileLocked<T>(work: () => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT 1 FROM projects WHERE id = $1 FOR UPDATE", [projectId]);
    return await work();
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}
async function waitForLockQueue(count: number) {
  await expect
    .poll(async () => {
      const { rows } = await db.query(
        `SELECT count(DISTINCT l.pid)::integer AS count
         FROM pg_locks l JOIN pg_stat_activity a USING (pid)
         WHERE a.datname = current_database() AND NOT l.granted`,
      );
      return rows[0].count;
    })
    .toBeGreaterThanOrEqual(count);
}

test("คนที่ถูกเอาออกระหว่างรอคิวได้ 404 ทุกคำสั่ง และข้อมูลไม่เปลี่ยน (AC-23)", async () => {
  await seed(2);
  const [a] = await addSubtasks(1, ["ก"]);
  await act("delete_card", { card: 2 });
  const commands: [string, Record<string, unknown>][] = [
    ...commandsOn(1, a?.id as string).filter(([name]) => name !== "restore_card"),
    ["restore_card", { card: 2 }],
    ["create_card", { title: "ใหม่", type: "build" }],
  ];
  await expectUnchanged(async () => {
    const { removed, sent } = await whileLocked(async () => {
      // การเอาออกเข้าคิวก่อน จึงได้ทำก่อนคำสั่งอื่น
      const asOwner = new Browser(app, ORIGIN).as(owner);
      const removed = asOwner.request(`/api/v1/orgs/${orgId}/members/${member.id}`, {
        method: "DELETE",
        headers: { Origin: ORIGIN },
      });
      await waitForLockQueue(1);
      const sent = Promise.all(commands.map(([name, body]) => act(name, body)));
      await waitForLockQueue(commands.length + 1);
      // ห่อไว้ในอ็อบเจกต์ ไม่อย่างนั้นจะรอคำตอบก่อนปล่อยล็อก
      return { removed, sent };
    });
    expect((await removed).status).toBe(204);
    const responses = await sent;
    expect(responses.map(({ status }) => status)).toEqual(commands.map(() => 404));
    for (const [name, body] of commands) expect((await act(name, body)).status, name).toBe(404);
    expect((await read("/cards/1")).status).toBe(404);
    expect((await read("/cards?deleted=true")).status).toBe(404);
  });
});

test("รอคิวนานเกินได้ 503 พร้อม Retry-After ไม่มีอะไรเปลี่ยน และส่งใหม่ได้ (AC-24)", {
  timeout: 15_000,
}, async () => {
  await seed(2);
  const [a] = await addSubtasks(1, ["ก"]);
  await act("delete_card", { card: 2 });
  const commands: [string, Record<string, unknown>][] = [
    ...commandsOn(1, a?.id as string).filter(([name]) => name !== "restore_card"),
    ["restore_card", { card: 2 }],
    ["create_card", { title: "ใหม่", type: "build" }],
  ];
  await expectUnchanged(async () => {
    const responses = await whileLocked(() =>
      Promise.all(commands.map(([name, body]) => act(name, body))),
    );
    for (const response of responses) {
      expect(response.status).toBe(503);
      expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
      expect((await problemOf(response)).code).toBe("BUSY");
    }
  });
  expect((await move([1], "in_progress")).status).toBe(200);
});
