import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, inject, test, vi } from "vitest";
import { createPool } from "../../src/db/pool.ts";
import { OrgNotFoundError, withOrg } from "../../src/db/with-org.ts";
import { newOrgId, signIn, type TestUser } from "../support/accounts.ts";

const pool = createPool(inject("database").appUrl);
afterAll(() => pool.end());

let userA: TestUser;
let orgA: string;
let orgB: string;
beforeAll(async () => {
  const userB = await signIn(pool);
  userA = await signIn(pool);
  orgA = await newOrgId(pool, userA, "A");
  orgB = await newOrgId(pool, userB, "B");
});

test("สมาชิกเห็นเฉพาะองค์กรของตัวเอง แม้ query ไม่กรอง", async () => {
  const seen = await withOrg(pool, orgA, userA.id, async ({ client, role }) => ({
    role,
    orgs: (await client.query("SELECT name FROM organizations")).rows,
    members: (await client.query("SELECT user_id FROM memberships")).rows,
  }));
  expect(seen).toEqual({ role: "owner", orgs: [{ name: "A" }], members: [{ user_id: userA.id }] });
});

test("AC-4 องค์กรอื่น รหัสสุ่ม และรหัสผิดรูปแบบได้ผลเหมือนกัน และไม่เรียกงาน", async () => {
  const work = vi.fn();
  const messages: unknown[] = [];
  for (const orgId of [orgB, randomUUID(), "abc", "", `${orgA}'`]) {
    const error = await withOrg(pool, orgId, userA.id, work).catch((e: Error) => e);
    expect(error).toBeInstanceOf(OrgNotFoundError);
    messages.push((error as Error).message);
  }
  expect(new Set(messages).size).toBe(1);
  expect(work).not.toHaveBeenCalled();
});

test("AC-5 การเชื่อมต่อเดิมไม่จำองค์กร ทั้งเมื่องานสำเร็จและผิดพลาด", async () => {
  const single = createPool(inject("database").appUrl);
  single.options.max = 1;
  const count = async () => (await single.query("SELECT 1 FROM organizations")).rowCount;

  await withOrg(single, orgA, userA.id, async () => {});
  expect(await count()).toBe(0);
  const boom = withOrg(single, orgA, userA.id, async () => {
    throw new Error("งานผิดพลาด");
  });
  await expect(boom).rejects.toThrow("งานผิดพลาด");
  expect(await count()).toBe(0);
  expect(single.totalCount).toBe(1);
  await single.end();
});

test("ต่อใหม่เองเมื่อการเชื่อมต่อที่ว่างอยู่หลุด", async () => {
  const single = createPool(inject("database").appUrl);
  const connect = single.connect.bind(single);
  const spy = vi.spyOn(single, "connect").mockImplementationOnce(async () => {
    const client = await connect();
    await client.query("SELECT 1");
    vi.spyOn(client, "query").mockRejectedValueOnce(new Error("Connection terminated") as never);
    return client;
  });
  expect(await withOrg(single, orgA, userA.id, async ({ orgId }) => orgId)).toBe(orgA);
  expect(spy).toHaveBeenCalledTimes(2);
  await single.end();
});
