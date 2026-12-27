import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, expect, inject, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import type { CardChange } from "../../src/domain/card-events.ts";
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

type HistoryEvent = {
  id: string;
  at: string;
  actor: { kind: string; name: string };
  change: CardChange | null;
};
type HistoryPage = { events: HistoryEvent[]; next_cursor: string | null };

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
  await addCard(pool, owner, orgId, projectId, "ใบแรก");
  asOwner = new Browser(app, ORIGIN).as(owner);
  asMember = new Browser(app, ORIGIN).as(member);
});

const request = (path: string, method: string, body?: unknown) =>
  asOwner.request(`/api/v1/orgs/${orgId}/${path}`, {
    method,
    headers: {
      Origin: ORIGIN,
      "Content-Type": "application/json",
      "Idempotency-Key": randomUUID(),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
type Answer = { card: { subtasks: { id: string }[] } };
async function act(name: string, body: unknown): Promise<Answer> {
  const response = await request(`projects/${projectId}/actions/${name}`, "POST", body);
  const text = await response.text();
  expect(response.ok, text).toBe(true);
  return JSON.parse(text || "{}") as Answer;
}

type Target = { from?: Browser; org?: string; project?: string };
const readHistory = (
  no: number | string,
  cursor?: string,
  { from = asMember, org = orgId, project = projectId }: Target = {},
) => {
  const query = cursor === undefined ? "" : `?cursor=${encodeURIComponent(cursor)}`;
  return from.request(`/api/v1/orgs/${org}/projects/${project}/cards/${no}/events${query}`);
};
async function historyOf(no: number, cursor?: string): Promise<HistoryPage> {
  const response = await readHistory(no, cursor);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as HistoryPage;
}
const changesOf = async (no: number) => (await historyOf(no)).events.map(({ change }) => change);

/** เพิ่มประวัติของการ์ดเลข 1 ตรงในฐานข้อมูล */
const insertEvent = (action: string, detail: unknown, at = "now()", kind = "user") =>
  db.query(
    `INSERT INTO events (org_id, project_id, card_id, actor_kind, actor_id, actor_name, action, detail, at)
     SELECT org_id, project_id, id, $3, gen_random_uuid(), 'ผู้ทำ', $4, $5, ${at}
     FROM cards WHERE org_id = $1 AND project_id = $2 AND number = 1`,
    [orgId, projectId, kind, action, JSON.stringify(detail)],
  );

test("BR-08 ทุกคำสั่งอ่านกลับได้จากใหม่ไปเก่า (AC-1, AC-2, AC-7)", async () => {
  await act("update_card", { card: 1, version: 1, title: "ใบใหม่", detail: "ยาว" });
  const { card } = await act("add_subtasks", { card: 1, titles: ["ล้าง", "หั่น"] });
  const [first, second] = card.subtasks;
  await act("tick_subtask", { card: 1, subtask: first?.id, done: true });
  await act("tick_subtask", { card: 1, subtask: first?.id, done: false });
  await act("remove_subtask", { card: 1, subtask: second?.id });
  await act("move_cards", { cards: [1], status: "review" });
  await act("assign_cards", { cards: [1], user: member.id });
  await act("assign_cards", { cards: [1], user: null });
  await act("delete_card", { card: 1 });
  expect((await readHistory(1)).status).toBe(404);
  await act("restore_card", { card: 1 });

  const page = await historyOf(1);
  expect(page.next_cursor).toBeNull();
  const { rows } = await db.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [
    member.id,
  ]);
  const name = rows[0]?.name;
  expect(page.events.map(({ change }) => change)).toEqual([
    { action: "card_restored" },
    { action: "card_deleted" },
    { action: "card_unassigned", name, cause: "user" },
    { action: "card_assigned", name },
    { action: "card_moved", from: "in_progress", to: "review", cause: "user" },
    { action: "subtask_removed", title: "หั่น" },
    { action: "subtask_unticked", title: "ล้าง" },
    { action: "card_moved", from: "todo", to: "in_progress", cause: "subtask_ticked" },
    { action: "subtask_ticked", title: "ล้าง" },
    { action: "subtasks_added", titles: ["ล้าง", "หั่น"] },
    { action: "card_updated", title: { from: "ใบแรก", to: "ใบใหม่" }, detail_changed: true },
    { action: "card_created", title: "ใบแรก" },
  ]);
  expect(page.events.at(-1)?.actor).toEqual({ kind: "user", name: "ทดสอบ" });
  for (const { at } of page.events) expect(at).toMatch(/^\d{4}-\d\d-\d\dT[\d:]{8}\.\d{6}Z$/);
});

test("แบ่งหน้าจนครบโดยไม่ซ้ำและไม่ข้าม แม้เวลาเท่ากันและมีรายการใหม่ระหว่างนั้น (AC-3)", async () => {
  for (let n = 1; n <= 45; n++) {
    // ทุก 15 รายการมีเวลาเดียวกัน
    const at = `now() + interval '${Math.ceil(n / 15)} microseconds'`;
    await insertEvent("subtask_ticked", { title: `ข้อ ${n}` }, at);
  }
  const seen: string[] = [];
  const sizes: number[] = [];
  let cursor: string | undefined;
  do {
    const page: HistoryPage = await historyOf(1, cursor);
    seen.push(
      ...page.events.map(({ change }) => (change && "title" in change ? String(change.title) : "")),
    );
    sizes.push(page.events.length);
    cursor = page.next_cursor ?? undefined;
    await insertEvent("subtask_ticked", { title: "มาทีหลัง" }, "now() + interval '1 hour'");
  } while (cursor);
  expect(sizes).toEqual([20, 20, 6]);
  expect(seen.at(-1)).toBe("ใบแรก");
  expect(new Set(seen)).toEqual(
    new Set(["ใบแรก", ...Array.from({ length: 45 }, (_, index) => `ข้อ ${index + 1}`)]),
  );
});

test("ชื่อเดิมคงอยู่หลังเปลี่ยนชื่อ ออกจากองค์กร และลบบัญชี และไม่มีรหัสผู้ใช้ (AC-5)", async () => {
  await addCard(pool, owner, orgId, projectId, "ใบสอง");
  await db.query("UPDATE events SET actor_id = $1, actor_name = 'มานี' WHERE org_id = $2", [
    member.id,
    orgId,
  ]);
  const rename = (name: string) =>
    db.query("UPDATE users SET name = $2 WHERE id = $1", [member.id, name]);
  await rename("มานี");
  await act("assign_cards", { cards: [1], user: member.id });
  await rename("มานา");
  await act("assign_cards", { cards: [2], user: member.id });
  await act("assign_cards", { cards: [1], user: owner.id });
  await act("assign_cards", { cards: [1], user: member.id });
  await rename("someone@example.com");
  await act("assign_cards", { cards: [1], user: null });
  await act("assign_cards", { cards: [1], user: member.id });
  expect((await request(`members/${member.id}`, "DELETE")).ok).toBe(true);
  await db.query("DELETE FROM users WHERE id = $1", [member.id]);

  asMember = asOwner;
  expect((await historyOf(1)).events.at(-1)?.actor).toEqual({ kind: "user", name: "มานี" });
  const [removed, again, unassigned, , , first] = await changesOf(1);
  expect(removed).toEqual({ action: "card_unassigned", name: "สมาชิก", cause: "member_removed" });
  expect(again).toEqual({ action: "card_assigned", name: "สมาชิก" });
  expect(unassigned).toEqual({ action: "card_unassigned", name: "มานา", cause: "user" });
  expect(first).toEqual({ action: "card_assigned", name: "มานี" });
  expect((await changesOf(2))[0]).toMatchObject({ name: "มานา", cause: "member_removed" });

  const text = await (await readHistory(1)).text();
  for (const secret of [member.id, owner.id, "@example.com"]) expect(text).not.toContain(secret);
});

test("ชนิดที่ไม่รู้จักและค่าที่เกินมาต้องไม่ออกไปกับคำตอบ (AC-11, AC-12)", async () => {
  await insertEvent("card_teleported", { note: "ความลับ" }, "now()", "agent");
  await insertEvent("card_assigned", { name: "มานี", user_id: "ความลับ", extra: ["ความลับ"] });
  await insertEvent("card_unassigned", { user_id: "ไม่ใช่รหัส", cause: "user", x: "ความลับ" });
  await insertEvent("card_unassigned", "ความลับ");
  const response = await readHistory(1);
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text).not.toContain("ความลับ");
  expect(text).not.toContain("teleported");
  const { events } = JSON.parse(text) as HistoryPage;
  expect(events).toHaveLength(5);
  expect(events.filter(({ change }) => change === null)).toHaveLength(2);
  expect(events.filter(({ actor }) => actor.kind === "agent")).toHaveLength(1);
});

test("การ์ดที่ไม่มี ของโปรเจกต์อื่น ขององค์กรอื่น และคนที่ถูกเอาออก ได้ 404 (AC-7)", async () => {
  const tea = await newProject(pool, owner, orgId, "TEA");
  const outsider = await signIn(pool);
  const otherOrg = await newOrgId(pool, outsider);
  const other = await newProject(pool, outsider, otherOrg, "CAFE");
  await addCard(pool, outsider, otherOrg, other.id);

  for (const no of [2, 0, "abc", "1.5", "99999999999"]) {
    // cursor ผิดต้องไม่ทำให้คำตอบต่างไป
    const response = await readHistory(no, "x");
    expect(response.status, String(no)).toBe(404);
    const { error } = (await response.json()) as { error: { message: string } };
    expect(error.message).toBe("ไม่พบการ์ดนี้");
  }
  const targets: Target[] = [
    { project: tea.id },
    { project: other.id },
    { org: otherOrg, project: other.id },
    { from: new Browser(app, ORIGIN).as(outsider) },
  ];
  for (const target of targets) {
    expect((await readHistory(1, undefined, target)).status).toBe(404);
    expect((await readHistory(1, "x", target)).status).toBe(404);
  }
  await request(`members/${member.id}`, "DELETE");
  expect((await readHistory(1)).status).toBe(404);
});

test("cursor ที่ผิดได้ 400 และ cursor ของการ์ดอื่นไม่เปิดประวัติของการ์ดนั้น (AC-8)", async () => {
  const encode = (text: string) => Buffer.from(text).toString("base64url");
  const at = "2026-12-27T00:00:00.000000Z";
  const id = randomUUID();
  for (const cursor of [
    "",
    "x",
    encode(at),
    encode(`${at}|`),
    encode(`${at}|7`),
    encode(`${at}|${id}|1`),
    encode(`2026-02-30T00:00:00.000000Z|${id}`),
    encode(`2026-12-27|${id}`),
  ]) {
    expect((await readHistory(1, cursor)).status, cursor).toBe(400);
  }

  await addCard(pool, owner, orgId, projectId, "ใบสอง");
  for (let n = 0; n < 25; n++)
    await insertEvent("subtask_ticked", { title: "ของใบแรก" }, "now() + interval '1 hour'");
  const { next_cursor } = await historyOf(1);
  expect(next_cursor).not.toBeNull();
  expect((await historyOf(2, next_cursor ?? "")).events.map(({ change }) => change)).toEqual([
    { action: "card_created", title: "ใบสอง" },
  ]);
});
