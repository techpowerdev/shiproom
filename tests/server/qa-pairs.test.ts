import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, expect, inject, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { withOrg } from "../../src/db/with-org.ts";
import { joinOrg, newOrgId, signIn, type TestUser } from "../support/accounts.ts";
import { createTestApp } from "../support/app.ts";
import { Browser } from "../support/browser.ts";
import { whileLocked } from "../support/locks.ts";
import { newProject, putOnBoard } from "../support/projects.ts";

const ORIGIN = "http://localhost:3000";
const { appUrl, migrateUrl } = inject("database");
const pool = createPool(appUrl);
const db = new pg.Pool({ connectionString: migrateUrl });
const app = createTestApp({ pool });
afterAll(() => Promise.all([pool.end(), db.end()]));

type Pair = {
  number: number;
  title: string | null;
  status: string | null;
  deleted: boolean;
  restorable: boolean;
};
type Card = {
  number: number;
  type: string;
  title: string;
  status: string;
  pair: Pair | null;
  subtasks: { id: string; title: string; done: boolean }[];
  sprint: { id: string; name: string } | null;
};
type Created = { card: Card; qa_card: Card | null };
type Problem = { message: string; details: Record<string, unknown>[] };
type Change = { action: string } & Record<string, unknown>;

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
const read = async <T>(rest = ""): Promise<T> => {
  const response = await asMember.request(`/api/v1/orgs/${orgId}/projects/${projectId}${rest}`);
  expect(response.ok, await response.clone().text()).toBe(true);
  return (await response.json()) as T;
};
const ok = async <T = { card: Card }>(sent: Promise<Response>, status = 200): Promise<T> => {
  const response = await sent;
  expect(response.status, await response.clone().text()).toBe(status);
  return (response.status === 204 ? null : await response.json()) as T;
};
const problemOf = async (sent: Promise<Response>, status: number): Promise<Problem> => {
  const response = await sent;
  expect(response.status, await response.clone().text()).toBe(status);
  return ((await response.json()) as { error: Problem }).error;
};
const reasonsOf = async (sent: Promise<Response>, status = 422) =>
  (await problemOf(sent, status)).details.map(({ reason }) => reason);

const getCard = async (number: number) => (await read<{ card: Card }>(`/cards/${number}`)).card;
const boardCards = async () => {
  await putOnBoard(db, projectId);
  return (await read<{ cards: Card[] }>()).cards;
};
const column = async (status: string) =>
  (await boardCards()).filter((card) => card.status === status).map(({ number }) => number);
/** สิ่งที่หน้าประวัติได้ จากเก่าไปใหม่ */
const historyOf = async (number: number) =>
  (await read<{ events: { change: Change }[] }>(`/cards/${number}/events`)).events
    .map(({ change }) => change)
    .reverse();
const changesAfter = async (number: number, work: () => Promise<unknown>) => {
  const before = (await historyOf(number)).length;
  await work();
  return (await historyOf(number)).slice(before);
};

const create = (body: object = {}, target?: Target) =>
  act("create_card", { title: "ทำเมนู", type: "build", ...body }, target);
/** งานสร้างพร้อมคู่ คืนเลขของทั้งสองใบ */
const newPair = async (body: object = {}) => {
  const { card, qa_card } = await ok<Created>(create({ with_qa: true, ...body }), 201);
  return { build: card.number, qa: qa_card?.number as number };
};
const addQa = (card: number, target?: Target) => act("add_qa_card", { card }, target);
const move = (cards: number[], status: string, before?: number | null, target?: Target) =>
  act("move_cards", { cards, status, before }, target);
const remove = (card: number) => ok(act("delete_card", { card }), 204);
const restore = (card: number) => act("restore_card", { card });
const addSubtasks = async (card: number, titles: string[]) =>
  (await ok(act("add_subtasks", { card, titles }), 201)).card.subtasks.map(({ id }) => id);
const tick = (card: number, subtask: string | undefined, done = true) =>
  act("tick_subtask", { card, subtask, done });
const doneCount = async (card: number) =>
  (await getCard(card)).subtasks.filter(({ done }) => done).length;

/** คู่ที่กำลังตรวจ งานสร้างอยู่รอตรวจ การ์ด QA อยู่กำลังทำและติ๊กครบสองข้อ */
async function newChecking() {
  const pair = await newPair();
  const subtasks = await addSubtasks(pair.qa, ["เปิดเมนู", "กดสั่ง"]);
  await ok(move([pair.build], "review"));
  for (const id of subtasks) await ok(tick(pair.qa, id));
  return { ...pair, subtasks };
}

const newSprint = async (name: string) => {
  const body = { name, goal: "", starts_on: "2030-01-01", ends_on: "2030-01-14" };
  return (await ok<{ sprint: { id: string } }>(act("create_sprint", body), 201)).sprint.id;
};
const schedule = (cards: number[], sprint: string | null) =>
  ok(act("schedule_cards", { cards, sprint }));

const expire = (card: number) =>
  db.query(
    "UPDATE cards SET deleted_at = now() - interval '31 days' WHERE project_id = $1 AND number = $2",
    [projectId, card],
  );

const snapshot = async (org = orgId) => {
  const tables = ["projects", "cards", "subtasks", "subtask_requests", "events"];
  const reads = tables.map((table) =>
    db.query(`SELECT to_jsonb(t)::text AS row FROM ${table} t WHERE org_id = $1 ORDER BY 1`, [org]),
  );
  return (await Promise.all(reads)).map(({ rows }) => rows);
};
async function expectUnchanged(work: () => Promise<unknown>, org = orgId) {
  const before = await snapshot(org);
  await work();
  expect(await snapshot(org)).toEqual(before);
}
/** เติมการ์ดให้ที่ยังไม่เสร็จครบจำนวน */
const fillTo = (count: number) =>
  db.query(
    `WITH existing AS (
       SELECT max(number) AS last,
         count(*) FILTER (WHERE status <> 'done' AND deleted_at IS NULL) AS open
       FROM cards WHERE project_id = $2
     )
     INSERT INTO cards (org_id, project_id, number, type, title, position, create_key, create_hash)
     SELECT $1, $2, last + n, 'general', 'x', last + n, gen_random_uuid(), sha256('x')
     FROM existing, generate_series(1, $3 - open) n`,
    [orgId, projectId, count],
  );

test("เพิ่มงานสร้างพร้อมคู่ได้สองใบที่ผูกกันในคำสั่งเดียว ไม่ขอได้ใบเดียว (AC-1, AC-14)", async () => {
  const { card, qa_card } = await ok<Created>(create({ with_qa: true }), 201);
  const live = { status: "todo", deleted: false, restorable: false };
  expect(card).toMatchObject({
    number: 1,
    type: "build",
    status: "todo",
    pair: { ...live, number: 2, title: "ตรวจ: ทำเมนู" },
  });
  expect(qa_card).toMatchObject({
    number: 2,
    type: "qa",
    title: "ตรวจ: ทำเมนู",
    status: "todo",
    assignee_id: null,
    subtasks: { total: 0, done: 0 },
    pair: { ...live, number: 1, title: "ทำเมนู" },
  });
  expect(await historyOf(1)).toEqual([
    { action: "card_created", title: "ทำเมนู" },
    { action: "qa_added", card: 2 },
  ]);
  expect(await historyOf(2)).toEqual([{ action: "card_created", title: "ตรวจ: ทำเมนู", checks: 1 }]);

  for (const body of [{}, { with_qa: false }, { type: "general" }]) {
    const single = await ok<Created>(create(body), 201);
    expect(single).toMatchObject({ card: { pair: null }, qa_card: null });
  }
  expect((await boardCards()).map(({ number, pair }) => [number, pair?.number])).toEqual([
    [1, 2],
    [2, 1],
    [3, undefined],
    [4, undefined],
    [5, undefined],
  ]);
});

test("ขอคู่ให้งานทั่วไปหรือส่งค่าผิดชนิดได้ 400 และไม่มีการ์ดใหม่ (AC-1)", async () => {
  await expectUnchanged(async () => {
    await problemOf(create({ type: "general", with_qa: true }), 400);
    for (const with_qa of ["true", 1, 0, null, []]) {
      const { details } = await problemOf(create({ with_qa }), 400);
      expect(details).toEqual([{ field: "with_qa" }]);
    }
  });
});

test("สร้างใบที่สองไม่ได้ต้องไม่ได้ทั้งคู่ (AC-1)", async () => {
  await db.query(
    `CREATE FUNCTION fail_qa_card() RETURNS trigger LANGUAGE plpgsql AS
     $$ BEGIN IF NEW.project_id = '${projectId}' AND NEW.type = 'qa' THEN
       RAISE 'qa failed'; END IF; RETURN NEW; END $$;
     CREATE TRIGGER fail_qa_card BEFORE INSERT ON cards
       FOR EACH ROW EXECUTE FUNCTION fail_qa_card()`,
  );
  try {
    await expectUnchanged(async () => expect((await create({ with_qa: true })).status).toBe(500));
  } finally {
    await db.query("DROP TRIGGER fail_qa_card ON cards; DROP FUNCTION fail_qa_card()");
  }
});

test("ส่งเพิ่มคู่ซ้ำได้คู่เดิม ข้อมูลต่างได้ 409 และคู่ที่ถูกลบเป็น null (AC-1, AC-3)", async () => {
  const send = (body: object = {}, target: Target = {}) =>
    create({ with_qa: true, ...body }, { key: "k", ...target });
  const all = await Promise.all([1, 2, 3].map(() => send()));
  expect(all.map(({ status }) => status).sort()).toEqual([200, 200, 201]);
  for (const response of all) {
    expect(await response.json()).toMatchObject({ card: { number: 1 }, qa_card: { number: 2 } });
  }
  await expectUnchanged(async () => {
    for (const sent of [
      send({ with_qa: false }),
      send({ title: "อื่น" }),
      send({}, { from: asOwner }),
    ]) {
      expect(await reasonsOf(sent, 409)).toEqual(["idempotency_mismatch"]);
    }
  });
  await remove(2);
  expect(await ok<Created>(send())).toMatchObject({ card: { number: 1 }, qa_card: null });
  await ok(addQa(1), 201);
  expect(await ok<Created>(send())).toMatchObject({ qa_card: { number: 3 } });

  // แฮชเดิมของคำขอที่ไม่มีคู่ต้องไม่เปลี่ยน การส่งซ้ำคร่อมการขึ้นรุ่นจึงได้ใบเดิม
  await ok(create({}, { key: "old" }), 201);
  const { rows } = await db.query(
    `SELECT create_hash = sha256(convert_to($2, 'UTF8')) AS is_same FROM cards
     WHERE project_id = $1 AND create_key = 'old'`,
    [projectId, JSON.stringify([member.id, "build", "ทำเมนู"])],
  );
  expect(rows).toEqual([{ is_same: true }]);
});

test("สร้างการ์ด QA ให้งานสร้างที่มีอยู่ ชื่อยาวถูกตัด และพร้อมตรวจทันทีถ้าอยู่รอตรวจ (AC-2, AC-8)", async () => {
  await ok(create({ title: "ก".repeat(200) }), 201);
  await ok(move([1], "review"));
  const { card } = await ok(addQa(1), 201);
  expect(card).toMatchObject({ number: 2, type: "qa", status: "todo", pair: { number: 1 } });
  expect(card.title).toBe(`ตรวจ: ${"ก".repeat(194)}`);
  expect((await historyOf(1)).at(-1)).toEqual({ action: "qa_added", card: 2 });
  await ok(move([2], "in_progress"));
});

test("สร้างการ์ด QA ให้งานที่เสร็จแล้วหรือไม่ใช่งานสร้างได้ 422 (AC-2)", async () => {
  await ok(create({ type: "general" }), 201);
  await ok(create(), 201);
  await ok(move([2], "review"));
  await ok(move([2], "done"));
  const { qa } = await newPair();
  await expectUnchanged(async () => {
    for (const [number, reason] of [
      [1, "not_a_build"],
      [2, "build_done"],
      [qa, "not_a_build"],
    ] as const) {
      const { message, details } = await problemOf(addQa(number), 422);
      expect(details).toEqual([{ reason, card: `CAFE-${number}` }]);
      expect(message).toMatch(new RegExp(`^CAFE-${number} .+`));
    }
    for (const card of [undefined, null, "1", 0, 1.5]) {
      await problemOf(act("add_qa_card", { card }), 400);
    }
    await problemOf(addQa(2, { key: "a b" }), 400);
  });
});

test("สร้างการ์ด QA พร้อมกันหรือส่งซ้ำได้ใบเดียว และคีย์ที่ใช้แล้วกับข้อมูลอื่นได้ 409 (AC-3)", async () => {
  await ok(create({}, { key: "build-key" }), 201);
  await ok(create(), 201);
  const sent = await whileLocked(db, projectId, async (waitForQueue) => {
    const all = Promise.all([
      addQa(1, { key: "a" }),
      addQa(1, { key: "a" }),
      addQa(1, { key: "b", from: asOwner }),
    ]);
    await waitForQueue(3);
    return { all };
  });
  const responses = await sent.all;
  expect(responses.map(({ status }) => status).sort()).toEqual([200, 200, 201]);
  for (const response of responses) {
    expect(await response.json()).toMatchObject({ card: { number: 3 } });
  }
  const { rows } = await db.query(
    "SELECT create_key FROM cards WHERE project_id = $1 AND type = 'qa'",
    [projectId],
  );
  expect(rows).toHaveLength(1);
  const usedKey = rows[0].create_key as string;
  const from = usedKey === "a" ? asMember : asOwner;
  await expectUnchanged(async () => {
    // คีย์เดิมกับงานสร้างใบอื่น คีย์ของการ์ดที่เพิ่มด้วยคำสั่งอื่น และคนอื่นใช้คีย์เดียวกัน
    for (const again of [
      addQa(2, { key: usedKey, from }),
      addQa(1, { key: "build-key" }),
      addQa(1, { key: usedKey, from: from === asMember ? asOwner : asMember }),
      create({}, { key: usedKey, from }),
    ]) {
      expect(await reasonsOf(again, 409)).toEqual(["idempotency_mismatch"]);
    }
  });
  // คำขอที่ได้ใบเดิมเพราะมีคู่อยู่แล้วไม่จำคีย์
  await ok(addQa(2, { key: usedKey === "a" ? "b" : "a" }), 201);

  await remove(3);
  expect((await problemOf(addQa(1, { key: usedKey, from }), 404)).details).toEqual([
    { reason: "card_not_found", card: "CAFE-3" },
  ]);
});

test("ครบ 1,000 ใบแล้วสร้างหรือกู้คืนไม่ได้ และคู่นับเป็นสองใบ (AC-4)", async () => {
  const { qa } = await newPair();
  await remove(qa);
  await ok(create(), 201);
  await fillTo(1000);
  await expectUnchanged(async () => {
    expect(await reasonsOf(addQa(1), 409)).toEqual(["limit"]);
    expect(await reasonsOf(restore(qa), 409)).toEqual(["limit"]);
  });
  const removeLast = async (count: number) => {
    const numbers = (await column("todo")).slice(-count);
    await db.query(
      "UPDATE cards SET deleted_at = now() WHERE project_id = $1 AND number = ANY ($2)",
      [projectId, numbers],
    );
  };
  await removeLast(1);
  await expectUnchanged(async () => {
    expect(await reasonsOf(create({ with_qa: true }), 409)).toEqual(["limit"]);
  });
  await ok(restore(qa));
  await removeLast(2);
  // ขอบบนพอดี เลขที่เซิร์ฟเวอร์จะใช้ต้องต่อจากที่เติมไว้
  await db.query(
    `UPDATE projects SET last_card_no = (SELECT max(number) FROM cards WHERE project_id = $1)
     WHERE id = $1`,
    [projectId],
  );
  await ok(create({ with_qa: true }), 201);
  expect(await boardCards()).toHaveLength(1000);
});

test("BR-03 งานสร้างที่มีคู่ไปเสร็จไม่ได้จากทุกช่อง แม้เจ้าของสั่ง และหลายใบไม่มีใบไหนเปลี่ยน (AC-5)", async () => {
  const { build, qa } = await newPair();
  await ok(create({ type: "general" }), 201);
  const expected = {
    reason: "qa_not_passed",
    rule: "BR-03",
    card: `CAFE-${build}`,
    qa_card: `CAFE-${qa}`,
  };
  for (const status of ["todo", "in_progress", "review"]) {
    await ok(move([build], status));
    await expectUnchanged(async () => {
      for (const from of [asMember, asOwner]) {
        const { message, details } = await problemOf(
          move([build], "done", undefined, { from }),
          422,
        );
        expect(details).toEqual([expected]);
        expect(message).toBe(`CAFE-${build} ยังเสร็จไม่ได้ ต้องให้การ์ด QA CAFE-${qa} ผ่านก่อน`);
      }
      expect((await problemOf(move([3, build], "done"), 422)).details).toEqual([expected]);
      expect((await problemOf(move([build, qa], "done"), 422)).details).toEqual([
        expected,
        { reason: "qa_needs_result", card: `CAFE-${qa}` },
      ]);
    });
  }
});

test("BR-03 ติ๊กงานย่อยของงานสร้างครบไปได้แค่รอตรวจ (AC-5)", async () => {
  const { build } = await newPair();
  const [a] = await addSubtasks(build, ["ก"]);
  expect((await ok(tick(build, a))).card.status).toBe("review");
  await ok(tick(build, a));
  expect((await getCard(build)).status).toBe("review");
});

test("BR-04 งานสร้างที่ไม่มีคู่หรือคู่ถูกลบ คนย้ายจากรอตรวจไปเสร็จได้ (AC-6)", async () => {
  const { build, qa } = await newPair();
  await ok(create(), 201);
  await ok(move([build, 3], "review"));
  await remove(qa);
  expect((await getCard(build)).pair).toBeNull();
  await ok(move([build, 3], "done"));
});

test("ยังไม่พร้อมตรวจย้ายไปกำลังทำหรือติ๊กไม่ได้ แต่เตรียมการ์ดได้ (AC-7)", async () => {
  const { build, qa } = await newPair();
  const other = await newPair();
  const [a, b] = await addSubtasks(qa, ["ก", "ข"]);
  await expectUnchanged(async () => {
    for (const sent of [move([qa], "in_progress"), tick(qa, a)]) {
      const { message, details } = await problemOf(sent, 422);
      expect(details).toEqual([{ reason: "qa_not_ready", card: `CAFE-${qa}` }]);
      expect(message).toContain(`รอ CAFE-${build}`);
    }
  });
  await ok(act("remove_subtask", { card: qa, subtask: b }));
  await ok(act("update_card", { card: qa, version: 1, title: "ตรวจเมนู", detail: "ดูราคา" }));
  await ok(act("assign_cards", { cards: [qa], user: member.id }));
  await ok(move([other.qa], "todo", build));
  expect(await column("todo")).toEqual([other.qa, build, qa, other.build]);
});

test("พร้อมตรวจแล้วติ๊กข้อใดก็ไปกำลังทำ ครบแล้วยังอยู่ และย้ายไปมาได้โดยติ๊กคงอยู่ (AC-8)", async () => {
  const { build, qa } = await newPair();
  const [a, b] = await addSubtasks(qa, ["ก", "ข"]);
  await ok(move([build], "review"));
  expect((await ok(tick(qa, b))).card.status).toBe("in_progress");
  expect((await ok(tick(qa, a))).card.status).toBe("in_progress");
  await ok(move([qa], "todo"));
  expect(await doneCount(qa)).toBe(2);
  // เอาติ๊กออกแล้วติ๊กข้อสุดท้ายขณะอยู่รอทำ
  expect((await ok(tick(qa, a, false))).card.status).toBe("todo");
  expect((await ok(tick(qa, a))).card.status).toBe("in_progress");
  await expectUnchanged(async () => {
    expect(await reasonsOf(move([qa], "review"))).toEqual(["qa_has_no_review"]);
    expect(await reasonsOf(move([qa], "done"))).toEqual(["qa_needs_result"]);
  });
});

const CLEARED = {
  action: "qa_checks_cleared",
  titles: ["เปิดเมนู", "กดสั่ง"],
  cause: "build_left_review",
};
const SENT_BACK = {
  action: "card_moved",
  from: "in_progress",
  to: "todo",
  cause: "build_left_review",
};

test.each<[string, (build: number) => Promise<unknown>]>([
  ["คนย้ายไปกำลังทำ", (build) => ok(move([build], "in_progress"))],
  ["คนย้ายไปรอทำ", (build) => ok(move([build], "todo", null))],
  ["เพิ่มงานย่อย", (build) => addSubtasks(build, ["แก้เพิ่ม"])],
])("งานสร้างออกจากรอตรวจเพราะ%s การ์ด QA เริ่มตรวจใหม่ (AC-9, AC-14)", async (_name, leave) => {
  const { build, qa } = await newChecking();
  const changes = await changesAfter(qa, () => leave(build));
  expect(await getCard(qa)).toMatchObject({ status: "todo" });
  expect(await doneCount(qa)).toBe(0);
  expect(changes).toEqual([CLEARED, SENT_BACK]);
  expect((await column("todo")).at(-1)).toBe(qa);
});

test("เอาติ๊กของงานสร้างออกก็เริ่มตรวจใหม่ และบันทึกชื่อคนที่ทำ (AC-9, AC-14)", async () => {
  const { build, qa } = await newPair();
  const [work] = await addSubtasks(build, ["ทำ"]);
  const [check] = await addSubtasks(qa, ["ตรวจ"]);
  await ok(tick(build, work));
  await ok(tick(qa, check));
  await ok(tick(build, work, false));
  expect(await getCard(qa)).toMatchObject({ status: "todo", subtasks: [{ done: false }] });
  const { rows } = await db.query(
    `SELECT e.actor_id, e.detail FROM events e
     WHERE e.project_id = $1 AND e.action = 'qa_checks_cleared'`,
    [projectId],
  );
  expect(rows).toEqual([
    {
      actor_id: member.id,
      detail: { subtasks: [{ subtask_id: check, title: "ตรวจ" }], cause: "build_left_review" },
    },
  ]);
});

test("จัดลำดับในรอตรวจและแก้งานสร้างไม่ล้างติ๊ก (AC-9)", async () => {
  const { build, qa } = await newPair();
  const [a, b] = await addSubtasks(build, ["ก", "ข"]);
  const [check] = await addSubtasks(qa, ["ตรวจ"]);
  await ok(create(), 201);
  await ok(move([3], "review"));
  await ok(tick(build, a));
  await ok(tick(build, b));
  await ok(tick(qa, check));
  const changes = await changesAfter(qa, async () => {
    await ok(move([build], "review", 3));
    await ok(act("update_card", { card: build, version: 1, title: "แก้ชื่อ", detail: "แก้" }));
    await ok(act("remove_subtask", { card: build, subtask: b }));
  });
  expect(changes).toEqual([]);
  expect(await getCard(qa)).toMatchObject({ status: "in_progress", subtasks: [{ done: true }] });
});

test("การ์ด QA ที่รอทำอยู่แล้วตำแหน่งไม่เปลี่ยน และไม่มีติ๊กก็ไม่มีรายการเพิ่ม (AC-9, AC-14)", async () => {
  const { build, qa } = await newPair();
  const [check] = await addSubtasks(qa, ["ตรวจ"]);
  await ok(create(), 201);
  await ok(move([build], "review"));
  expect(await changesAfter(qa, () => ok(move([build], "in_progress")))).toEqual([]);
  expect(await column("todo")).toEqual([qa, 3]);

  await ok(move([build], "review"));
  await ok(tick(qa, check));
  await ok(move([qa], "todo", 3));
  const changes = await changesAfter(qa, () => ok(move([build], "in_progress")));
  expect(changes.map(({ action }) => action)).toEqual(["qa_checks_cleared"]);
  expect(await column("todo")).toEqual([qa, 3]);
});

test("หลายคู่ออกจากรอตรวจพร้อมกัน เริ่มใหม่ทุกคู่ตามลำดับเดิม (AC-9)", async () => {
  const first = await newChecking();
  const second = await newChecking();
  await ok(move([second.qa], "in_progress", first.qa));
  await ok(move([first.build, second.build], "in_progress"));
  expect(await column("todo")).toEqual([second.qa, first.qa]);
  for (const { qa } of [first, second]) expect(await doneCount(qa)).toBe(0);
});

test("ย้ายทั้งคู่ ตรวจการ์ด QA กับสถานะของงานสร้างหลังคำสั่ง (AC-10, AC-14)", async () => {
  const { build, qa } = await newChecking();
  await ok(create(), 201);
  await expectUnchanged(async () => {
    for (const cards of [
      [build, qa],
      [qa, build],
    ]) {
      const { message, details } = await problemOf(move(cards, "in_progress"), 422);
      expect(details).toEqual([{ reason: "qa_not_ready", card: `CAFE-${qa}` }]);
      expect(message).toContain(`CAFE-${build}`);
    }
  });
  const changes = await changesAfter(qa, () => ok(move([qa, build], "todo", 3)));
  expect(await column("todo")).toEqual([qa, build, 3]);
  expect(await doneCount(qa)).toBe(0);
  expect(changes).toEqual([{ ...SENT_BACK, cause: "user" }, CLEARED]);
});

test("ลบงานสร้างแล้วการ์ด QA ยังอยู่แต่ตรวจไม่ได้ กู้คืนแล้วเป็นคู่เดิม (AC-11)", async () => {
  const { build, qa, subtasks } = await newChecking();
  await remove(build);
  expect((await getCard(qa)).pair).toEqual({
    number: build,
    title: "ทำเมนู",
    status: "review",
    deleted: true,
    restorable: true,
  });
  await expectUnchanged(async () => {
    const { message, details } = await problemOf(tick(qa, subtasks[0], false), 422);
    expect(details).toEqual([{ reason: "qa_not_ready", card: `CAFE-${qa}` }]);
    expect(message).toContain(`CAFE-${build} ถูกลบแล้ว`);
  });
  const deleted = await read<{ cards: Card[] }>("/cards?deleted=true");
  expect(deleted.cards).toMatchObject([{ number: build, pair: { number: qa } }]);

  expect((await ok(restore(build))).card.pair).toMatchObject({ number: qa });
  expect(await getCard(qa)).toMatchObject({
    status: "in_progress",
    pair: { number: build, deleted: false, restorable: false },
  });
  expect(await doneCount(qa)).toBe(2);
});

test("งานสร้างที่ลบเกิน 30 วันไม่แสดงชื่อและสถานะ และบอกให้ลบการ์ด QA แทน (AC-11)", async () => {
  const { build, qa } = await newChecking();
  await remove(build);
  await expire(build);
  const pair = { number: build, title: null, status: null, deleted: true, restorable: false };
  expect((await getCard(qa)).pair).toEqual(pair);
  expect((await boardCards()).find(({ number }) => number === qa)?.pair).toEqual(pair);
  await ok(move([qa], "todo"));
  const { message } = await problemOf(move([qa], "in_progress"), 422);
  expect(message).toContain("กู้คืนไม่ได้แล้ว");
  expect(message).not.toContain("ทำเมนู");
  await remove(qa);
});

test("ลบและกู้คืนการ์ด QA กลับไปท้ายรอทำโดยไม่มีติ๊ก และอยู่ในประวัติทั้งสองใบ (AC-12, AC-14)", async () => {
  const { build, qa } = await newChecking();
  await ok(create(), 201);
  const changes = await changesAfter(build, async () => {
    await remove(qa);
    await ok(restore(qa));
  });
  expect(changes).toEqual([
    { action: "qa_removed", card: qa },
    { action: "qa_restored", card: qa },
  ]);
  expect(await column("todo")).toEqual([3, qa]);
  expect(await doneCount(qa)).toBe(0);
  expect((await historyOf(qa)).slice(-4)).toEqual([
    { action: "card_deleted" },
    { action: "card_restored" },
    { ...CLEARED, cause: "restored" },
    { ...SENT_BACK, cause: "restored" },
  ]);
  // รอทำและไม่มีติ๊กอยู่แล้ว จึงไม่มีรายการย้ายหรือล้าง
  const again = await changesAfter(qa, async () => {
    await remove(qa);
    await ok(restore(qa));
  });
  expect(again.map(({ action }) => action)).toEqual(["card_deleted", "card_restored"]);
});

test("ลบและกู้คืนการ์ด QA ระหว่างที่งานสร้างถูกลบ ยังบันทึกที่งานสร้าง (AC-12, AC-14)", async () => {
  const { build, qa } = await newPair();
  await remove(build);
  await remove(qa);
  await ok(restore(qa));
  await ok(restore(build));
  expect((await historyOf(build)).slice(-4)).toEqual([
    { action: "card_deleted" },
    { action: "qa_removed", card: qa },
    { action: "qa_restored", card: qa },
    { action: "card_restored" },
  ]);
  expect((await getCard(build)).pair?.number).toBe(qa);
});

test("กู้คืนการ์ด QA ไม่ได้ถ้างานสร้างเสร็จแล้ว แม้ถูกลบ หรือมีใบใหม่ (AC-12)", async () => {
  const { build, qa } = await newPair();
  await remove(qa);
  await ok(move([build], "review"));
  await ok(move([build], "done"));
  const expectDone = () =>
    expectUnchanged(async () => {
      const { message, details } = await problemOf(restore(qa), 422);
      expect(details).toEqual([{ reason: "build_done", card: `CAFE-${qa}` }]);
      expect(message).toContain(`CAFE-${build}`);
    });
  await expectDone();
  await remove(build);
  await expectDone();
  await expire(build);
  await expectDone();

  const other = await newPair();
  await remove(other.qa);
  const { card } = await ok(addQa(other.build), 201);
  await expectUnchanged(async () => {
    const { message, details } = await problemOf(restore(other.qa), 422);
    expect(details).toEqual([{ reason: "build_has_qa", card: `CAFE-${other.qa}` }]);
    expect(message).toContain(`CAFE-${card.number}`);
  });
  await remove(card.number);
  await ok(restore(other.qa));
});

test("การ์ด QA ใหม่อยู่สปรินต์เดียวกับงานสร้าง และย้ายทั้งคู่ในคำสั่งเดียวได้ (AC-16)", async () => {
  const sprint = await newSprint("รอบ 1");
  const { build, qa } = await newPair({ sprint });
  expect((await getCard(qa)).sprint?.id).toBe(sprint);
  expect((await historyOf(qa))[0]).toMatchObject({ sprint: "รอบ 1", checks: build });
  await ok(create({ sprint }), 201);
  const { card } = await ok(addQa(3), 201);
  expect((await getCard(card.number)).sprint?.id).toBe(sprint);

  await schedule([build, qa], null);
  for (const number of [build, qa]) expect((await getCard(number)).sprint).toBeNull();
  const backlog = await read<{ cards: Card[] }>("/backlog");
  expect(backlog.cards.find(({ number }) => number === qa)?.pair?.number).toBe(build);
});

test("กู้คืนการ์ด QA ไปอยู่ที่เดียวกับงานสร้างตอนนั้น (AC-12, AC-14)", async () => {
  const first = await newSprint("รอบ 1");
  const second = await newSprint("รอบ 2");
  const { build, qa } = await newPair({ sprint: first });
  const restoreAfter = (work: () => Promise<unknown>) =>
    changesAfter(qa, async () => {
      await remove(qa);
      await work();
      await ok(restore(qa));
    });
  expect(await restoreAfter(() => schedule([build], second))).toContainEqual({
    action: "card_scheduled",
    from: "รอบ 1",
    to: "รอบ 2",
    cause: "user",
  });
  expect((await getCard(qa)).sprint?.id).toBe(second);
  expect(await restoreAfter(() => schedule([build], null))).toContainEqual({
    action: "card_scheduled",
    from: "รอบ 2",
    to: null,
    cause: "user",
  });
  expect((await getCard(qa)).sprint).toBeNull();

  // งานสร้างถูกลบอยู่ ใช้ที่เดิมของการ์ด QA เอง
  await schedule([build], first);
  await remove(build);
  const changes = await restoreAfter(async () => {});
  expect(changes.map(({ action }) => action)).toEqual(["card_deleted", "card_restored"]);
  expect((await getCard(qa)).sprint).toBeNull();
});

test("BR-03 สร้างหรือกู้คืนการ์ด QA พร้อมกับย้ายไปเสร็จ ไม่มีงานที่เสร็จโดย QA ค้าง (AC-13)", async () => {
  const deletedPair = await newPair();
  await remove(deletedPair.qa);
  await ok(create(), 201);
  const jobs: [number, () => Promise<Response>][] = [
    [deletedPair.build, () => restore(deletedPair.qa)],
    [3, () => addQa(3)],
  ];
  for (const [build, bringQa] of jobs) {
    await ok(move([build], "review"));
    const bringFirst = build === 3;
    const { sent } = await whileLocked(db, projectId, async (waitForQueue) => {
      const finish = () => move([build], "done");
      const first = bringFirst ? bringQa() : finish();
      await waitForQueue(1);
      const second = bringFirst ? finish() : bringQa();
      await waitForQueue(2);
      return { sent: Promise.all([first, second]) };
    });
    const statuses = (await sent).map(({ status }) => status);
    expect(statuses).toEqual([bringFirst ? 201 : 200, 422]);
  }
  const { rowCount } = await db.query(
    `SELECT 1 FROM cards b JOIN cards qa ON qa.checks_card_id = b.id
     WHERE b.project_id = $1 AND b.status = 'done' AND qa.status <> 'done'
       AND qa.deleted_at IS NULL`,
    [projectId],
  );
  expect(rowCount).toBe(0);
});

test("เลขขององค์กรอื่น โปรเจกต์อื่น หรือใบที่ลบ ได้ 404 แบบเดียวกัน และคีย์ไม่ข้ามโปรเจกต์ (AC-15)", async () => {
  await ok(create(), 201);
  await ok(create(), 201);
  await remove(2);
  const sibling = await newProject(pool, owner, orgId, "TEA");
  const stranger = await signIn(pool);
  const theirOrg = await newOrgId(pool, stranger);
  const theirs = await newProject(pool, stranger, theirOrg, "CAFE");
  const from = new Browser(app, ORIGIN).as(stranger);
  const inTheirs = { from, org: theirOrg, project: theirs.id };
  for (let n = 0; n < 5; n++) await ok(create({}, { project: sibling.id }), 201);
  for (let n = 0; n < 6; n++) await ok(create({}, inTheirs), 201);
  await ok(addQa(1, { project: sibling.id, key: "same" }), 201);
  await ok(addQa(1, { ...inTheirs, key: "same" }), 201);

  const theirsBefore = await snapshot(theirOrg);
  await expectUnchanged(async () => {
    // 2 ถูกลบ 5 มีในโปรเจกต์ข้างเคียง 6 มีเฉพาะองค์กรอื่น 9 ไม่มีที่ไหนเลย
    for (const number of [2, 5, 6, 9]) {
      const { message, details } = await problemOf(addQa(number, { key: "same" }), 404);
      expect({ message, details }).toEqual({
        message: "ไม่พบการ์ดนี้",
        details: [{ reason: "card_not_found", card: `CAFE-${number}` }],
      });
    }
    for (const org of [orgId, theirOrg]) {
      expect((await addQa(1, { from, org })).status).toBe(404);
      expect((await create({ with_qa: true }, { from, org })).status).toBe(404);
    }
  });
  expect((await ok(addQa(1, { key: "same" }), 201)).card).toMatchObject({
    number: 3,
    pair: { number: 1 },
  });
  expect(await snapshot(theirOrg)).toEqual(theirsBefore);
});

test("คนที่ถูกเอาออกระหว่างรอคิวได้ 404 และไม่มีการ์ดใหม่ (AC-15)", async () => {
  await ok(create(), 201);
  await expectUnchanged(async () => {
    const { removed, sent } = await whileLocked(db, projectId, async (waitForQueue) => {
      // การเอาออกเข้าคิวก่อน จึงได้ทำก่อนคำสั่งอื่น
      const removed = asOwner.request(`/api/v1/orgs/${orgId}/members/${member.id}`, {
        method: "DELETE",
        headers: { Origin: ORIGIN },
      });
      await waitForQueue(1);
      const sent = Promise.all([addQa(1), create({ with_qa: true })]);
      await waitForQueue(3);
      return { removed, sent };
    });
    expect((await removed).status).toBe(204);
    expect((await sent).map(({ status }) => status)).toEqual([404, 404]);
  });
});

test("รอคิวเกินเวลาได้ 503 และไม่มีอะไรเปลี่ยน (AC-15)", async () => {
  await ok(create(), 201);
  await expectUnchanged(() =>
    whileLocked(db, projectId, async () => {
      const responses = await Promise.all([addQa(1), create({ with_qa: true })]);
      expect(responses.map(({ status }) => status)).toEqual([503, 503]);
    }),
  );
}, 15_000);

test("ฐานข้อมูลไม่ให้ผูกข้ามที่ ผูกซ้ำ แก้คู่ หรือมีการ์ด QA ที่ไม่มีคู่ (AC-3, AC-15)", async () => {
  const { build } = await newPair();
  await ok(create(), 201);
  const sibling = await newProject(pool, owner, orgId, "TEA");
  await ok(create({}, { project: sibling.id }), 201);
  const stranger = await signIn(pool);
  const theirOrg = await newOrgId(pool, stranger);
  const theirs = await newProject(pool, stranger, theirOrg, "CAFE");
  const from = new Browser(app, ORIGIN).as(stranger);
  await ok(create({}, { from, org: theirOrg, project: theirs.id }), 201);
  const idOf = async (project: string, number: number) =>
    (
      await db.query("SELECT id FROM cards WHERE project_id = $1 AND number = $2", [
        project,
        number,
      ])
    ).rows[0].id as string;
  const insert = (type: string, checks: string | null) =>
    withOrg(pool, orgId, owner.id, ({ client }) =>
      client.query(
        `INSERT INTO cards (org_id, project_id, number, type, title, position, create_key,
           create_hash, checks_card_id)
         VALUES ($1, $2, 99, $3, 'x', 1, 'x', sha256('x'), $4)`,
        [orgId, projectId, type, checks],
      ),
    );
  await expectUnchanged(async () => {
    await expect(insert("qa", await idOf(sibling.id, 1))).rejects.toThrow("foreign key");
    await expect(insert("qa", await idOf(theirs.id, 1))).rejects.toThrow("foreign key");
    await expect(insert("qa", await idOf(projectId, build))).rejects.toThrow("one_qa_per_build");
    await expect(insert("qa", null)).rejects.toThrow("check constraint");
    await expect(insert("general", await idOf(projectId, 3))).rejects.toThrow("check constraint");
    await expect(
      withOrg(pool, orgId, owner.id, ({ client }) =>
        client.query("UPDATE cards SET checks_card_id = checks_card_id"),
      ),
    ).rejects.toThrow("permission denied");
  });
});
