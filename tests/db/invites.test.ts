import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, expect, inject, test } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { joinOrg, newInvite, newOrgId, signIn, type TestUser } from "../support/accounts.ts";

const { appUrl, migrateUrl } = inject("database");
const app = createPool(appUrl);
const owner = new pg.Pool({ connectionString: migrateUrl });
afterAll(() => Promise.all([app.end(), owner.end()]));

let boss: TestUser;
let mani: TestUser;
let orgId: string;
beforeEach(async () => {
  boss = await signIn(app, { email: "boss@example.com" });
  mani = await signIn(app, { email: "Mani@Example.com" });
  orgId = await newOrgId(app, boss);
});

const call = async (name: string, ...values: unknown[]) => {
  const places = values.map((_, index) => `$${index + 1}`).join(", ");
  return (await app.query(`SELECT * FROM ${name}(${places})`, values)).rows[0];
};
const invite = (email: string, { by = boss, limit = 20 } = {}) =>
  call("create_invite", by.hash, orgId, email, randomBytes(32), limit);
const accept = (user: TestUser, tokenHash: Buffer) => call("accept_invite", user.hash, tokenHash);
const read = (user: TestUser, tokenHash: Buffer) => call("read_invite", user.hash, tokenHash);
const remove = (by: TestUser, target: TestUser) => call("remove_member", by.hash, orgId, target.id);
const roleOf = async (user: TestUser) =>
  (
    await owner.query("SELECT role FROM memberships WHERE org_id = $1 AND user_id = $2", [
      orgId,
      user.id,
    ])
  ).rows.map(({ role }) => role);
const countInvites = async () =>
  (await owner.query("SELECT 1 FROM invites WHERE org_id = $1", [orgId])).rowCount;
const expire = (email: string) =>
  owner.query("UPDATE invites SET expires_at = now() WHERE org_id = $1 AND email = $2", [
    orgId,
    email,
  ]);

test("แอปแตะตารางคำเชิญและตัวช่วยภายในตรงไม่ได้ (AC-7)", async () => {
  for (const sql of [
    "SELECT * FROM invites",
    "INSERT INTO invites DEFAULT VALUES",
    "UPDATE invites SET email = 'x'",
    "DELETE FROM invites",
    "SELECT * FROM org_access(NULL, NULL)",
  ]) {
    await expect(app.query(sql), sql).rejects.toThrow("permission denied");
  }
});

test("อีเมลตรงกันโดยไม่สนตัวพิมพ์จึงเข้าร่วมได้ และเป็นสมาชิก (AC-2, AC-4)", async () => {
  const { tokenHash } = await newInvite(app, boss, orgId, " MANI@example.com ");
  expect(await read(mani, tokenHash)).toMatchObject({ result: "ok", org_id: orgId });
  expect(await roleOf(mani)).toEqual([]);
  expect((await accept(mani, tokenHash)).result).toBe("joined");
  expect(await roleOf(mani)).toEqual(["member"]);
});

test("อีเมลไม่ตรงไม่ได้ข้อมูลใด และคำเชิญยังใช้ได้ (AC-4)", async () => {
  const other = await signIn(app, { email: "other@example.com" });
  const { tokenHash } = await newInvite(app, boss, orgId, "mani@example.com");
  expect(await read(other, tokenHash)).toEqual({
    result: "wrong_email",
    org_id: null,
    org_name: null,
    invited_by: null,
  });
  expect((await accept(other, tokenHash)).result).toBe("wrong_email");
  expect(await roleOf(other)).toEqual([]);
  expect((await accept(mani, tokenHash)).result).toBe("joined");
});

test("ลิงก์ที่หมดอายุ ถูกยกเลิก ถูกแทน หรือคนอื่นใช้แล้ว ได้ผลเดียวกัน (AC-5, AC-11)", async () => {
  const email = "mani@example.com";
  const results = [];
  const replaced = await newInvite(app, boss, orgId, email);
  const cancelled = await newInvite(app, boss, orgId, email);
  results.push(await accept(mani, replaced.tokenHash));
  expect((await call("cancel_invite", boss.hash, orgId, cancelled.id)).result).toBe("cancelled");
  results.push(await accept(mani, cancelled.tokenHash));
  const expired = await newInvite(app, boss, orgId, email);
  await expire(email);
  results.push(await accept(mani, expired.tokenHash), await read(mani, expired.tokenHash));
  results.push(await accept(mani, randomBytes(32)));
  const used = await joinOrg(app, boss, orgId, await signIn(app, { email }));
  results.push(await accept(mani, used));
  expect(results.map(({ result }) => result)).toEqual(Array(6).fill("not_found"));
  expect(await roleOf(mani)).toEqual([]);
});

test("เข้าร่วมพร้อมกันและส่งซ้ำได้ผลเดิม (AC-6)", async () => {
  const { tokenHash } = await newInvite(app, boss, orgId, "mani@example.com");
  const results = await Promise.all(Array.from({ length: 8 }, () => accept(mani, tokenHash)));
  expect(new Set(results.map(({ result }) => result))).toEqual(new Set(["joined"]));
  expect(await roleOf(mani)).toEqual(["member"]);
  expect((await read(mani, tokenHash)).result).toBe("joined");
});

test("เจ้าของที่เปลี่ยนอีเมลแล้วรับคำเชิญยังเป็นเจ้าของ (AC-6)", async () => {
  const { tokenHash } = await newInvite(app, boss, orgId, "boss-new@example.com");
  const renamed = await signIn(app, { googleSub: boss.googleSub, email: "boss-new@example.com" });
  expect((await accept(renamed, tokenHash)).result).toBe("joined");
  expect(await roleOf(boss)).toEqual(["owner"]);
});

test("เข้าร่วมพร้อมกับการยกเลิก สำเร็จเพียงอย่างเดียว (AC-5, AC-6)", async () => {
  for (let round = 0; round < 10; round++) {
    const { id, tokenHash } = await newInvite(app, boss, orgId, "mani@example.com");
    const [accepted, cancelled] = await Promise.all([
      accept(mani, tokenHash),
      call("cancel_invite", boss.hash, orgId, id),
    ]);
    const isMember = (await roleOf(mani)).length === 1;
    expect(accepted.result).toBe(isMember ? "joined" : "not_found");
    expect(cancelled.result).toBe(isMember ? "not_found" : "cancelled");
    if (isMember) await remove(boss, mani);
  }
});

test("สมาชิกเรียกฟังก์ชันของเจ้าของตรงไม่ได้ (AC-7)", async () => {
  await joinOrg(app, boss, orgId, mani);
  const { id } = await newInvite(app, boss, orgId, "b@example.com");
  const results = [
    await invite("c@example.com", { by: mani }),
    await call("list_invites", mani.hash, orgId),
    await call("cancel_invite", mani.hash, orgId, id),
    await remove(mani, boss),
  ];
  expect(results.map(({ result }) => result)).toEqual(Array(4).fill("forbidden"));
  expect(results[1].invites).toBeNull();
  expect(await countInvites()).toBe(2);
});

test("คนนอกและ session ที่จบแล้วไม่ได้ข้อมูลและแก้อะไรไม่ได้ (AC-13)", async () => {
  await joinOrg(app, boss, orgId, mani);
  const { id, tokenHash } = await newInvite(app, boss, orgId, "b@example.com");
  const outsider = await signIn(app, { email: "outsider@example.com" });
  const ended = await signIn(app, { googleSub: boss.googleSub, email: "boss@example.com" });
  await app.query("SELECT end_session($1)", [ended.hash]);
  for (const [user, expected] of [
    [outsider, "not_found"],
    [ended, "signed_out"],
  ] as const) {
    const results = [
      await call("list_members", user.hash, orgId),
      await call("list_invites", user.hash, orgId),
      await invite("c@example.com", { by: user }),
      await call("cancel_invite", user.hash, orgId, id),
      await remove(user, mani),
    ];
    expect(results.map(({ result }) => result)).toEqual(Array(5).fill(expected));
    expect(results[0].members).toBeNull();
    expect(results[1].invites).toBeNull();
  }
  expect((await accept(ended, tokenHash)).result).toBe("signed_out");
  expect(await roleOf(mani)).toEqual(["member"]);
  expect(await countInvites()).toBe(2);
});

test("เอาออกแล้วลิงก์ที่เคยใช้และลิงก์ที่รออยู่ใช้กลับเข้ามาไม่ได้ (AC-8)", async () => {
  // เชิญอีเมลที่เปลี่ยนไปก่อน แล้วเจ้าของบัญชีจึงล็อกอินด้วยอีเมลนั้น จึงมีทั้งลิงก์ที่ใช้แล้วและที่รออยู่
  const used = await joinOrg(app, boss, orgId, mani);
  const pending = await newInvite(app, boss, orgId, "mani-new@example.com");
  const renamed = await signIn(app, { googleSub: mani.googleSub, email: "Mani-New@example.com" });
  expect((await remove(boss, renamed)).result).toBe("removed");
  expect(await roleOf(mani)).toEqual([]);
  expect((await accept(renamed, used)).result).toBe("not_found");
  expect((await accept(renamed, pending.tokenHash)).result).toBe("not_found");

  await joinOrg(app, boss, orgId, renamed);
  expect(await roleOf(mani)).toEqual(["member"]);
});

test("เอาออกพร้อมกับส่งคำขอเข้าร่วมซ้ำหรือเชิญใหม่ ไม่ทำให้กลับเข้ามาเอง (AC-8)", async () => {
  for (let round = 0; round < 10; round++) {
    const used = await joinOrg(app, boss, orgId, mani);
    const [removed, , invited] = await Promise.all([
      remove(boss, mani),
      accept(mani, used),
      invite("mani@example.com"),
    ]);
    expect(removed.result).toBe("removed");
    expect(await roleOf(mani)).toEqual([]);
    // เชิญหลังเอาออกคือคำเชิญใหม่ที่เจ้าของตั้งใจ ก่อนหน้านั้นยังเป็นสมาชิกอยู่
    expect(["created", "already_member"]).toContain(invited.result);
    expect(await countInvites()).toBe(invited.result === "created" ? 1 : 0);
  }
});

test("สมาชิกออกเองได้ แต่ไม่มีใครเอาเจ้าของออกได้ (AC-9, AC-10)", async () => {
  await joinOrg(app, boss, orgId, mani);
  expect((await remove(mani, mani)).result).toBe("removed");
  expect((await remove(boss, boss)).result).toBe("is_owner");
  expect((await remove(boss, mani)).result).toBe("not_found");
  expect(await roleOf(boss)).toEqual(["owner"]);
});

test("เชิญอีเมลเดิมซ้ำพร้อมกันเหลือใบเดียว และเชิญสมาชิกหรือตัวเองไม่ได้ (AC-11)", async () => {
  const emails = ["b@example.com", "B@example.com", "b@EXAMPLE.com", "b@example.com"];
  const results = await Promise.all(emails.map((email) => invite(email)));
  expect(new Set(results.map(({ result }) => result))).toEqual(new Set(["created"]));
  expect(await countInvites()).toBe(1);
  await joinOrg(app, boss, orgId, mani);
  expect((await invite("mani@EXAMPLE.com")).result).toBe("already_member");
  expect((await invite("Boss@example.com")).result).toBe("already_member");
});

test("เพดานคำเชิญไม่ถูกแซง และไม่นับที่หมดอายุหรือใช้แล้ว (AC-12)", async () => {
  await joinOrg(app, boss, orgId, mani);
  await invite("old@example.com");
  await expire("old@example.com");
  const results = await Promise.all(
    ["a", "b", "c", "d"].map((name) => invite(`${name}@example.com`, { limit: 2 })),
  );
  expect(results.map(({ result }) => result).sort()).toEqual([
    "created",
    "created",
    "limit",
    "limit",
  ]);
  const [pending] = results.filter(({ result }) => result === "created");
  expect((await invite(pending.invite_email, { limit: 2 })).result).toBe("created");
  expect((await invite("old@example.com", { limit: 2 })).result).toBe("limit");
});

test("คำเชิญหมดอายุใน 7 วัน หายจากรายการทันที และถูกลบเฉพาะใบนั้น (AC-14)", async () => {
  const created = await invite("old@example.com");
  const days = (created.invite_expires_at.getTime() - Date.now()) / 86_400_000;
  expect(days).toBeCloseTo(7, 2);
  await invite("new@example.com");
  await expire("old@example.com");
  const { invites } = await call("list_invites", boss.hash, orgId);
  expect(invites.map(({ email }: { email: string }) => email)).toEqual(["new@example.com"]);
  await app.query("SELECT clean_up_invites()");
  expect(await countInvites()).toBe(1);
});

test("ออกจากระบบพร้อมกับเข้าร่วม ได้ผลอย่างใดอย่างหนึ่ง ไม่ใช่ข้อผิดพลาด", async () => {
  for (let round = 0; round < 20; round++) {
    const session = await signIn(app, { googleSub: mani.googleSub, email: "mani@example.com" });
    const { tokenHash } = await newInvite(app, boss, orgId, "mani@example.com");
    const [accepted] = await Promise.all([
      accept(session, tokenHash),
      app.query("SELECT end_session($1)", [session.hash]),
    ]);
    const isMember = (await roleOf(mani)).length === 1;
    expect(accepted.result).toBe(isMember ? "joined" : "signed_out");
    if (isMember) await remove(boss, mani);
  }
});

test("บัญชีของคนเชิญหรือคนรับถูกลบได้ โดยคำเชิญไม่ขวาง", async () => {
  const oldBoss = await signIn(app, { email: "old-boss@example.com" });
  await owner.query("UPDATE memberships SET user_id = $1 WHERE org_id = $2", [oldBoss.id, orgId]);
  const waiting = await newInvite(app, oldBoss, orgId, "mani@example.com");
  await owner.query("UPDATE memberships SET user_id = $1 WHERE org_id = $2", [boss.id, orgId]);
  await owner.query("DELETE FROM users WHERE id = $1", [oldBoss.id]);
  expect(await read(mani, waiting.tokenHash)).toMatchObject({ result: "ok", invited_by: null });

  const { tokenHash } = await newInvite(app, boss, orgId, "mani@example.com");
  await accept(mani, tokenHash);
  await remove(mani, mani);
  const guest = await signIn(app, { email: `${randomUUID()}@example.com` });
  await joinOrg(app, boss, orgId, guest);
  await owner.query("DELETE FROM memberships WHERE user_id = $1", [guest.id]);
  await owner.query("DELETE FROM users WHERE id = $1", [guest.id]);
  expect(await countInvites()).toBe(1);
});
