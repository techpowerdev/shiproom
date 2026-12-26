import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, expect, inject, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { createOrg, newOrgId, signIn, type TestUser } from "../support/accounts.ts";

const { appUrl, migrateUrl } = inject("database");
const app = createPool(appUrl);
const owner = new pg.Pool({ connectionString: migrateUrl });
afterAll(() => Promise.all([app.end(), owner.end()]));

const readSession = async (hash: Buffer) =>
  (await app.query("SELECT * FROM use_session($1)", [hash])).rows[0];
const memberships = async (hash: Buffer) =>
  (await app.query("SELECT * FROM my_memberships($1)", [hash])).rows;
const userExists = async ({ id }: TestUser) =>
  (await owner.query("SELECT 1 FROM users WHERE id = $1", [id])).rowCount === 1;

// จำลองเวลาที่ผ่านไปโดยเลื่อนเวลาที่บันทึกไว้ย้อนหลัง
const passDays = async ({ id }: TestUser, days: number) => {
  await owner.query(
    `UPDATE sessions SET created_at = created_at - make_interval(days => $2),
       expires_at = expires_at - make_interval(days => $2) WHERE user_id = $1`,
    [id, days],
  );
  await owner.query(
    "UPDATE users SET last_sign_in_at = last_sign_in_at - make_interval(days => $2) WHERE id = $1",
    [id, days],
  );
};

test("AC-2 ผู้สร้างองค์กรเป็นเจ้าของ", async () => {
  const user = await signIn(app);
  const orgId = await newOrgId(app, user, "ร้านกาแฟ");
  expect(await memberships(user.hash)).toEqual([{ org_id: orgId, name: "ร้านกาแฟ", role: "owner" }]);
});

test("AC-3 สร้างเกินเพดานไม่ได้", async () => {
  const user = await signIn(app);
  await createOrg(app, user, { limit: 1 });
  expect((await createOrg(app, user, { limit: 1 }))?.result).toBe("limit");
  expect((await readSession(user.hash)).created_org_count).toBe(1);
});

test("AC-11 คีย์เดิมได้องค์กรเดิมแม้ครบเพดานแล้ว", async () => {
  const user = await signIn(app);
  await createOrg(app, user, { key: "k", limit: 1 });
  expect((await createOrg(app, user, { key: "k", limit: 1 }))?.result).toBe("existing");
});

test("AC-6 ออกจากระบบแล้ว session เดิมใช้ไม่ได้ทุกทาง", async () => {
  const user = await signIn(app);
  await newOrgId(app, user);
  await app.query("SELECT end_session($1)", [user.hash]);
  expect(await readSession(user.hash)).toBeUndefined();
  expect(await memberships(user.hash)).toEqual([]);
  expect(await createOrg(app, user)).toBeUndefined();
});

test("AC-10 บัญชี Google เดิมกับอีเมลใหม่ได้ผู้ใช้และองค์กรเดิม", async () => {
  const first = await signIn(app, { email: "old@example.com" });
  const orgId = await newOrgId(app, first);
  const second = await signIn(app, { googleSub: first.googleSub, email: "new@example.com" });
  expect(second.id).toBe(first.id);
  expect((await readSession(second.hash)).email).toBe("new@example.com");
  expect((await memberships(second.hash))[0].org_id).toBe(orgId);
});

test("ล็อกอินใหม่ยกเลิก session เดิมของเบราว์เซอร์นั้น", async () => {
  const first = await signIn(app);
  const second = await signIn(app, { googleSub: first.googleSub, oldHash: first.hash });
  expect(await readSession(first.hash)).toBeUndefined();
  expect(await readSession(second.hash)).toBeDefined();
});

test("AC-11 คีย์เดิมได้องค์กรเดิม และชื่อที่ต่างไปถูกปฏิเสธ", async () => {
  const user = await signIn(app);
  const first = await createOrg(app, user, { key: "k", name: "หนึ่ง" });
  expect(await createOrg(app, user, { key: "k", name: "หนึ่ง" })).toEqual({
    ...first,
    result: "existing",
  });
  expect(await createOrg(app, user, { key: "k", name: "สอง" })).toEqual({
    ...first,
    result: "name_conflict",
  });
});

test("AC-11 ส่งคีย์เดิมพร้อมกันได้องค์กรเดียว", async () => {
  const user = await signIn(app);
  const results = await Promise.all(
    Array.from({ length: 8 }, () => createOrg(app, user, { key: "k" })),
  );
  expect(new Set(results.map((org) => org?.org_id)).size).toBe(1);
  expect(results.filter((org) => org?.result === "created")).toHaveLength(1);
});

test("AC-11 คีย์ต่างกันพร้อมกันไม่เกินเพดาน", async () => {
  const user = await signIn(app);
  const results = await Promise.all(
    Array.from({ length: 8 }, () => createOrg(app, user, { limit: 1 })),
  );
  expect(results.filter((org) => org?.result === "created")).toHaveLength(1);
  expect(results.filter((org) => org?.result === "limit")).toHaveLength(7);
});

test("AC-11 สองคนใช้คีย์เดียวกันได้คนละองค์กร", async () => {
  const [a, b] = await Promise.all([signIn(app), signIn(app)]);
  const [orgA, orgB] = [
    await createOrg(app, a, { key: "same" }),
    await createOrg(app, b, { key: "same" }),
  ];
  expect(orgB?.result).toBe("created");
  expect(orgB?.org_id).not.toBe(orgA?.org_id);
});

test("AC-12 ไม่ใช้ครบ 30 วันแล้วหมดอายุทุกทาง", async () => {
  const user = await signIn(app);
  await newOrgId(app, user);
  await passDays(user, 30);
  expect(await readSession(user.hash)).toBeUndefined();
  expect(await memberships(user.hash)).toEqual([]);
  expect(await createOrg(app, user)).toBeUndefined();
});

test("AC-12 ใช้ในวันที่ 29 แล้ววันที่ 31 ยังใช้ได้ แต่ไม่เกิน 90 วัน", async () => {
  const user = await signIn(app);
  for (const days of [29, 2, 29, 29]) {
    await passDays(user, days);
    expect(await readSession(user.hash)).toBeDefined();
  }
  await passDays(user, 1);
  expect(await readSession(user.hash)).toBeUndefined();
});

test("AC-18 ลบเฉพาะบัญชีที่ไม่มีองค์กร เก่าเกิน 30 วัน และไม่มี session ที่ใช้ได้", async () => {
  const [abandoned, withOrg, active, recent, creator] = await Promise.all([
    signIn(app),
    signIn(app),
    signIn(app),
    signIn(app),
    signIn(app),
  ]);
  await newOrgId(app, withOrg);
  await passDays(active, 29);
  await readSession(active.hash);
  await passDays(active, 2);
  await Promise.all([abandoned, withOrg, creator].map((user) => passDays(user, 31)));

  // ผู้สร้างที่ออกจากองค์กรแล้ว ส่วนองค์กรยังมีคนอื่นใช้อยู่
  const creatorAgain = await signIn(app, { googleSub: creator.googleSub });
  const orgId = await newOrgId(app, creatorAgain);
  await owner.query("UPDATE memberships SET user_id = $1 WHERE org_id = $2", [withOrg.id, orgId]);
  await passDays(creator, 31);

  await app.query("SELECT clean_up_accounts()");

  expect(await userExists(abandoned)).toBe(false);
  expect(await userExists(creator)).toBe(false);
  expect(await userExists(withOrg)).toBe(true);
  expect(await userExists(active)).toBe(true);
  expect(await userExists(recent)).toBe(true);
  const { rows } = await owner.query("SELECT created_by FROM organizations WHERE id = $1", [orgId]);
  expect(rows).toEqual([{ created_by: null }]);
});

test("ค่าแฮชที่ความยาวผิดบันทึกไม่ได้", async () => {
  await expect(
    app.query("SELECT sign_in_with_google('x', 'x', 'x', $1, NULL)", [randomBytes(8)]),
  ).rejects.toThrow("check constraint");
});
