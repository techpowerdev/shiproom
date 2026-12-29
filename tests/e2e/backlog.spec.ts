import type { Page } from "@playwright/test";
import { queryE2eDatabase, seedCards } from "../support/e2e-database.ts";
import {
  addMember,
  button,
  cardLink,
  heading,
  inPanel,
  loseNextResponse,
  openCard,
  openNewBoard,
  orgIdOf,
  panel,
  removeMembers,
  returnToTab,
  titleField,
} from "./board-steps.ts";
import { expect, expectUsable, routeOnce, test, type User } from "./fixtures.ts";

type Seed = Parameters<typeof seedCards>[2];

const backlog = (page: Page) => page.locator(".board");
const status = (page: Page) => backlog(page).getByRole("status");
const alert = (page: Page) => backlog(page).getByRole("alert");
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const titles = (page: Page, name: string) => section(page, name).getByRole("link");
const dialog = (page: Page) => page.getByRole("dialog");
const inDialog = (page: Page, name: string) =>
  dialog(page).getByRole("button", { name, exact: true });
const bar = (page: Page) => page.getByRole("region", { name: "คำสั่งกับการ์ดที่เลือก" });
const pick = (page: Page, title: string) =>
  page.getByRole("checkbox", { name: title, exact: true });
const place = (page: Page) => panel(page).getByLabel("อยู่ใน");

async function openBacklog(user: User, cards: Seed = []): Promise<void> {
  const { page } = user;
  await openNewBoard(user);
  if (cards.length > 0) await seedCards(orgIdOf(page), "CAFE", cards);
  await page.getByRole("link", { name: "Backlog", exact: true }).click();
  await expect(heading(page, "Backlog ร้านกาแฟ")).toBeFocused();
}

type Fields = { name?: string; goal?: string; start?: string; end?: string };

async function fillSprint(page: Page, { name, goal, start, end }: Fields): Promise<void> {
  if (name !== undefined) await page.getByLabel("ชื่อสปรินต์").fill(name);
  if (goal !== undefined) await page.getByLabel("เป้าหมาย").fill(goal);
  if (start !== undefined) await page.getByLabel("วันเริ่ม").fill(start);
  if (end !== undefined) await page.getByLabel("วันจบ").fill(end);
}

async function createSprint(page: Page, fields: Fields = {}): Promise<void> {
  await button(page, "สร้างสปรินต์").click();
  await fillSprint(page, fields);
  await inDialog(page, "สร้างสปรินต์").click();
  await expect(dialog(page)).toBeHidden();
  await expect(status(page)).toContainText("สร้าง");
}

async function manage(page: Page, name: string, action: string): Promise<void> {
  await button(page, `จัดการ ${name}`).click();
  await button(page, action).click();
  await expect(dialog(page)).toBeVisible();
}

/** สั่งแทนคนอื่น โดยไม่ผ่านหน้าจอนี้ */
const changeSprint = (page: Page, name: string, change: string) =>
  queryE2eDatabase(
    `UPDATE sprints SET ${change}, version = version + 1 WHERE org_id = $1 AND name = $2`,
    [orgIdOf(page), name],
  );
const deleteSprint = (page: Page, name: string) =>
  queryE2eDatabase("DELETE FROM sprints WHERE org_id = $1 AND name = $2", [orgIdOf(page), name]);

test("หน้าว่างบอกให้เพิ่มการ์ด แล้วสร้างสปรินต์ด้วยค่าที่เติมให้และเรียงตามวันเริ่ม (AC-1, AC-2)", async ({
  page,
  user,
}) => {
  await openBacklog(user);
  await expect(page.getByText("ยังไม่มีการ์ด เริ่มจากเพิ่มการ์ด")).toBeVisible();
  await expect(page.getByRole("link", { name: "Backlog", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );

  await button(page, "สร้างสปรินต์").click();
  await expect(page.getByLabel("ชื่อสปรินต์")).toHaveValue("สปรินต์ 1");
  await expect(dialog(page)).toContainText("รวม 14 วัน");
  await fillSprint(page, { start: "2030-12-20" });
  // เลื่อนวันเริ่มแล้วจำนวนวันคงเดิม แม้ข้ามปี
  await expect(page.getByLabel("วันจบ")).toHaveValue("2031-01-02");
  await expectUsable(page);
  await inDialog(page, "สร้างสปรินต์").click();
  await expect(status(page)).toHaveText("สร้าง สปรินต์ 1 แล้ว");
  await expect(section(page, "สปรินต์ 1")).toContainText("20 ธ.ค. 2573 – 2 ม.ค. 2574");

  await createSprint(page, { goal: "ขายกาแฟได้", start: "2030-11-01" });
  await expect(backlog(page).getByRole("heading", { level: 2 })).toHaveText([
    "สปรินต์ 2",
    "สปรินต์ 1",
    "Backlog",
  ]);
  await expect(section(page, "สปรินต์ 2")).toContainText("ขายกาแฟได้");
  await expectUsable(page);
});

test("ค่าที่ผิดบอกวิธีแก้ใต้ช่องและที่พิมพ์ไม่หาย (AC-3)", async ({ page, user }) => {
  await openBacklog(user);
  await button(page, "สร้างสปรินต์").click();
  const goal = "ก".repeat(201);
  await fillSprint(page, { name: " ", goal, start: "2030-01-10", end: "2030-01-09" });
  await inDialog(page, "สร้างสปรินต์").click();
  await expect(dialog(page).getByText("ใส่ชื่อสปรินต์", { exact: true })).toBeVisible();
  await expect(dialog(page).getByText("เป้าหมายต้องไม่เกิน 200")).toBeVisible();
  await expect(dialog(page).getByText("วันจบต้องไม่ก่อนวันเริ่ม")).toBeVisible();
  await expect(page.getByLabel("ชื่อสปรินต์")).toBeFocused();
  await expect(page.getByLabel("เป้าหมาย")).toHaveValue(goal);
  await expectUsable(page);

  await fillSprint(page, { name: "รอบแรก", goal: "", end: "2030-04-10" });
  await inDialog(page, "สร้างสปรินต์").click();
  await expect(dialog(page).getByText("สปรินต์ยาวได้ไม่เกิน 90 วัน")).toBeVisible();
  await expect(page.getByLabel("วันจบ")).toBeFocused();
  await fillSprint(page, { end: "" });
  await inDialog(page, "สร้างสปรินต์").click();
  await expect(dialog(page).getByText("ใส่วันจบที่มีจริง")).toBeVisible();
  await fillSprint(page, { end: "2030-04-09" });
  await inDialog(page, "สร้างสปรินต์").click();
  await expect(section(page, "รอบแรก")).toBeVisible();
});

test("คำตอบหายแล้วกดซ้ำได้สปรินต์เดียว และแก้ข้อความแล้วบอกว่าสร้างไปแล้ว (AC-4)", async ({ page, user }) => {
  await openBacklog(user);
  await loseNextResponse(page, "**/actions/create_sprint");
  await button(page, "สร้างสปรินต์").click();
  await inDialog(page, "สร้างสปรินต์").click();
  await expect(dialog(page).getByRole("alert")).toContainText("ลองใหม่");
  await fillSprint(page, { name: "ชื่อใหม่" });
  await inDialog(page, "สร้างสปรินต์").click();
  await expect(dialog(page).getByRole("alert")).toContainText("สปรินต์ 1 สร้างไปแล้ว");
  await expect(page.getByLabel("ชื่อสปรินต์")).toHaveValue("ชื่อใหม่");
  await inDialog(page, "ปิด").click();
  await expect(section(page, "สปรินต์ 1")).toBeVisible();
  await expect(section(page, "ชื่อใหม่")).toHaveCount(0);
});

test("วางไว้ครบ 20 สปรินต์แล้วสร้างเพิ่มไม่ได้ พร้อมเหตุผล (AC-4)", async ({ page, user }) => {
  await openBacklog(user);
  await queryE2eDatabase(
    `INSERT INTO sprints (org_id, project_id, name, goal, starts_on, ends_on, create_key, create_hash)
     SELECT org_id, id, 'รอบ ' || n, '', '2030-01-01', '2030-01-14', n, sha256('seed')
     FROM projects, generate_series(1, 20) n WHERE org_id = $1`,
    [orgIdOf(page)],
  );
  await button(page, "สร้างสปรินต์").click();
  await inDialog(page, "สร้างสปรินต์").click();
  await expect(dialog(page).getByRole("alert")).toContainText("ไม่เกิน 20 สปรินต์");
  await expect(page.getByLabel("ชื่อสปรินต์")).toHaveValue("สปรินต์ 1");
});

test("แก้สปรินต์ และเมื่อคนอื่นแก้ไปก่อนเห็นค่าล่าสุดโดยที่พิมพ์ไม่หาย (AC-5, AC-6)", async ({ page, user }) => {
  await openBacklog(user);
  await createSprint(page, { name: "รอบแรก", start: "2030-01-01" });
  await manage(page, "รอบแรก", "แก้สปรินต์");
  await fillSprint(page, { name: "รอบหนึ่ง", goal: "เปิดร้าน", end: "2030-01-20" });
  await inDialog(page, "บันทึก").click();
  await expect(status(page)).toHaveText("บันทึก รอบหนึ่ง แล้ว");
  await expect(section(page, "รอบหนึ่ง")).toContainText("เปิดร้าน");
  await expect(button(page, "จัดการ รอบหนึ่ง")).toBeFocused();

  for (const choice of ["ใช้ของล่าสุด", "บันทึกทับ"]) {
    await manage(page, "รอบหนึ่ง", "แก้สปรินต์");
    await changeSprint(page, "รอบหนึ่ง", "goal = 'ของคนอื่น'");
    await fillSprint(page, { goal: "ของฉัน" });
    await inDialog(page, "บันทึก").click();
    await expect(dialog(page).getByRole("alert")).toContainText("มีคนแก้สปรินต์นี้ไปก่อน");
    await expect(dialog(page).getByRole("alert")).toContainText("ของคนอื่น");
    await expect(page.getByLabel("เป้าหมาย")).toHaveValue("ของฉัน");
    await expectUsable(page);
    await inDialog(page, choice).click();
    await expect(dialog(page)).toBeHidden();
    const goal = choice === "บันทึกทับ" ? "ของฉัน" : "ของคนอื่น";
    await expect(section(page, "รอบหนึ่ง")).toContainText(goal);
  }

  await manage(page, "รอบหนึ่ง", "แก้สปรินต์");
  await deleteSprint(page, "รอบหนึ่ง");
  await fillSprint(page, { goal: "ยังอยู่" });
  await inDialog(page, "บันทึก").click();
  await expect(dialog(page).getByRole("alert")).toContainText("ถูกลบไปแล้ว");
  await expect(page.getByLabel("เป้าหมาย")).toHaveValue("ยังอยู่");
  await inDialog(page, "ยกเลิก").click();
  await expect(section(page, "รอบหนึ่ง")).toHaveCount(0);
});

test("ลบสปรินต์บอกจำนวนการ์ด แล้วการ์ดกลับไป Backlog พร้อมประวัติ (AC-7, AC-17)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }, { title: "สอง" }, { title: "จบ", status: "done" }]);
  await createSprint(page, { name: "รอบแรก" });
  await button(page, "เสร็จแล้ว 1 ใบ").click();
  await button(page, "เลือก").click();
  await pick(page, "หนึ่ง").check();
  await pick(page, "จบ").check();
  await bar(page).getByRole("button", { name: "ย้ายไปที่ การ์ดที่เลือก" }).click();
  await button(page, "รอบแรก").click();
  await expect(status(page)).toHaveText("ย้าย 2 ใบไป รอบแรก แล้ว");
  await expect(titles(page, "รอบแรก")).toHaveText(["หนึ่ง"]);
  await expect(section(page, "รอบแรก")).toContainText("เสร็จแล้ว 1 ใบ");

  await manage(page, "รอบแรก", "ลบสปรินต์");
  await expect(dialog(page)).toContainText("การ์ด 2 ใบจะกลับไป Backlog");
  await expect(dialog(page)).toContainText("กู้คืนสปรินต์ไม่ได้");
  await expect(inDialog(page, "ยกเลิก")).toBeFocused();
  await expectUsable(page);
  await inDialog(page, "ลบสปรินต์").click();
  await expect(status(page)).toHaveText("ลบ รอบแรก แล้ว");
  await expect(status(page)).toBeFocused();
  await expect(titles(page, "Backlog")).toHaveText(["สอง", "หนึ่ง", "จบ"]);
  await openCard(page, "หนึ่ง");
  await inPanel(page, "ประวัติ").click();
  await expect(panel(page)).toContainText("ย้ายไป Backlog เพราะ รอบแรก ถูกลบ");
  await expect(panel(page)).toContainText("ย้ายจาก Backlog ไป รอบแรก");
});

test("ลบสปรินต์ที่คนอื่นลบไปแล้วถือว่าสำเร็จ ที่คนอื่นเริ่มไปแล้วบอกเหตุผล (AC-7)", async ({ page, user }) => {
  await openBacklog(user);
  await createSprint(page, { name: "ก" });
  await createSprint(page, { name: "ข" });
  await manage(page, "ก", "ลบสปรินต์");
  await expect(dialog(page)).toContainText("ไม่มีการ์ดในสปรินต์นี้");
  await deleteSprint(page, "ก");
  await inDialog(page, "ลบสปรินต์").click();
  await expect(status(page)).toHaveText("ลบ ก แล้ว");
  await expect(section(page, "ก")).toHaveCount(0);

  await manage(page, "ข", "ลบสปรินต์");
  await changeSprint(page, "ข", "status = 'running', started_at = now()");
  await inDialog(page, "ลบสปรินต์").click();
  await expect(dialog(page).getByRole("alert")).toContainText("กำลังรันอยู่ ลบไม่ได้");
  await inDialog(page, "ยกเลิก").click();
  await expect(section(page, "ข")).toContainText("กำลังรัน");
  await expect(button(page, "จัดการ ข")).toHaveCount(0);
});

test("ใบที่เสร็จกดดูทีละ 50 ใบจนครบ และบอกเมื่อยังไม่ได้ค้น (AC-1, AC-20)", async ({ page, user }) => {
  const done = Array.from({ length: 120 }, (_, n) => ({ title: `เสร็จ ${n + 1}`, status: "done" }));
  await openBacklog(user, [
    { title: "ทำอยู่", status: "in_progress" },
    { title: "รอตรวจ", status: "review" },
    { title: "รอทำ" },
    ...done,
  ]);
  await expect(titles(page, "Backlog")).toHaveText(["รอทำ", "ทำอยู่", "รอตรวจ"]);
  await page.getByLabel("ค้นหาการ์ด").fill("เสร็จ 7");
  await expect(section(page, "Backlog")).toContainText("ยังไม่ได้ค้นใบที่เสร็จ 120 ใบ");
  await button(page, "ล้างตัวกรอง").click();

  await button(page, "เสร็จแล้ว 120 ใบ").click();
  await expect(titles(page, "Backlog")).toHaveCount(53);
  await expect(section(page, "Backlog")).toContainText("แสดง 50 จาก 120 ใบ");
  await expectUsable(page);
  await button(page, "ดูเพิ่ม").click();
  await expect(titles(page, "Backlog")).toHaveCount(103);
  await page.getByLabel("ค้นหาการ์ด").fill("ไม่มีแน่");
  await expect(section(page, "Backlog")).toContainText("ยังไม่ได้ค้นอีก 20 ใบ");
  await page.getByLabel("ค้นหาการ์ด").fill("");
  await button(page, "ดูเพิ่ม").click();
  await expect(titles(page, "Backlog")).toHaveCount(123);
  await expect(button(page, "ดูเพิ่ม")).toHaveCount(0);
  expect(new Set(await titles(page, "Backlog").allInnerTexts()).size).toBe(123);
  await button(page, "เสร็จแล้ว 120 ใบ").click();
  await expect(titles(page, "Backlog")).toHaveCount(3);
});

test("ค้นหาและกรองผู้รับผิดชอบทุกส่วนของหน้า (AC-20)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "ชงกาแฟ" }, { title: "ล้างแก้ว" }]);
  await createSprint(page, { name: "รอบแรก" });
  await openCard(page, "ชงกาแฟ");
  await place(page).selectOption("รอบแรก");
  await panel(page).getByLabel("ผู้รับผิดชอบ").selectOption({ index: 1 });
  await expect(panel(page).getByRole("status")).toContainText("มอบหมายให้");
  await inPanel(page, "ปิด").click();

  await page.getByLabel("กรองตามผู้รับผิดชอบ").selectOption("ไม่มีผู้รับผิดชอบ");
  await expect(section(page, "รอบแรก")).toContainText("ไม่มีการ์ดที่ตรง");
  await expect(titles(page, "Backlog")).toHaveText(["ล้างแก้ว"]);
  await page.getByLabel("กรองตามผู้รับผิดชอบ").selectOption("ทุกคน");
  await page.getByLabel("ค้นหาการ์ด").fill("cafe-1");
  await expect(titles(page, "รอบแรก")).toHaveText(["ชงกาแฟ"]);
  await expect(titles(page, "Backlog")).toHaveCount(0);
});

test("ย้ายการ์ดจากช่อง อยู่ใน แล้วเลื่อนลำดับเทียบกับใบในส่วนเดียวกัน (AC-8, AC-14)", async ({ page, user }) => {
  await openBacklog(
    user,
    ["หนึ่ง", "สอง", "สาม", "สี่"].map((title) => ({ title })),
  );
  await createSprint(page, { name: "รอบแรก" });
  for (const title of ["หนึ่ง", "สาม"]) {
    await openCard(page, title);
    await expect(place(page)).toHaveValue("");
    await place(page).selectOption("รอบแรก");
    await expect(panel(page).getByRole("status")).toHaveText("ย้ายไป รอบแรก แล้ว");
    await inPanel(page, "ปิด").click();
    await expect(cardLink(page, title)).toBeFocused();
  }
  await expect(titles(page, "รอบแรก")).toHaveText(["หนึ่ง", "สาม"]);
  await openCard(page, "สาม");
  await expect(page).toHaveURL(/\/backlog\/c\/3$/);
  await expectUsable(page);
  await inPanel(page, "ย้ายไป").click();
  await expect(inPanel(page, "ท้ายช่อง")).toHaveCount(0);
  await inPanel(page, "เลื่อนขึ้น").click();
  await expect(panel(page).getByRole("status")).toHaveText("เปลี่ยนลำดับแล้ว");
  await page.goBack();
  await expect(panel(page)).toHaveCount(0);
  await expect(titles(page, "รอบแรก")).toHaveText(["สาม", "หนึ่ง"]);
  await expect(titles(page, "Backlog")).toHaveText(["สอง", "สี่"]);

  await openCard(page, "หนึ่ง");
  await place(page).selectOption("Backlog");
  await expect(panel(page).getByRole("status")).toHaveText("ย้ายไป Backlog แล้ว");
  await inPanel(page, "ปิด").click();
  await expect(titles(page, "Backlog")).toHaveText(["สอง", "สี่", "หนึ่ง"]);
});

test("ปิดแผงแล้วกลับมาที่ตำแหน่งเลื่อนเดิมของหน้า Backlog (AC-14)", async ({ page, user }) => {
  await openBacklog(
    user,
    Array.from({ length: 40 }, (_, n) => ({ title: `ใบที่ ${n + 1}` })),
  );
  await cardLink(page, "ใบที่ 30").scrollIntoViewIfNeeded();
  const before = await page.evaluate("scrollY");
  await openCard(page, "ใบที่ 30");
  await inPanel(page, "ปิด").click();
  await expect(cardLink(page, "ใบที่ 30")).toBeFocused();
  expect(await page.evaluate("scrollY")).toBe(before);
});

test("สปรินต์ปลายทางถูกลบไปก่อน บอกเหตุผลและไม่มีการ์ดเปลี่ยน (AC-9)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await createSprint(page, { name: "ก" });
  await createSprint(page, { name: "ข" });
  await openCard(page, "หนึ่ง");
  await deleteSprint(page, "ก");
  await place(page).selectOption("ก");
  await expect(panel(page).getByRole("alert")).toContainText("ไม่พบสปรินต์ที่เลือก");
  await expect(place(page)).toHaveValue("");
  await expect(place(page).getByRole("option")).toHaveText(["ข", "Backlog"]);
  await inPanel(page, "ปิด").click();

  await button(page, "เลือก").click();
  await pick(page, "หนึ่ง").check();
  await deleteSprint(page, "ข");
  await button(page, "ย้ายไปที่ การ์ดที่เลือก").click();
  await button(page, "ข").click();
  await expect(alert(page)).toContainText("ไม่พบสปรินต์ที่เลือก");
  await expect(pick(page, "หนึ่ง")).toBeChecked();
  await expect(section(page, "ข")).toHaveCount(0);
  await expectUsable(page);
});

test("เพิ่มการ์ดเข้าสปรินต์ที่เลือก ถ้าสปรินต์ถูกลบชื่อที่พิมพ์ไม่หาย (AC-16)", async ({ page, user }) => {
  await openBacklog(user);
  await createSprint(page, { name: "รอบแรก" });
  await button(page, "เพิ่มการ์ด").click();
  await expect(page.getByLabel("เพิ่มเข้า")).toHaveValue("");
  await titleField(page).fill("ชงกาแฟ");
  await page.getByLabel("เพิ่มเข้า").selectOption("รอบแรก");
  await expectUsable(page);
  await inDialog(page, "เพิ่มการ์ด").click();
  await expect(status(page)).toHaveText("เพิ่ม CAFE-1 ใน รอบแรก แล้ว");
  await expect(titles(page, "รอบแรก")).toHaveText(["ชงกาแฟ"]);

  await createSprint(page, { name: "รอบสอง" });
  await button(page, "เพิ่มการ์ด").click();
  await titleField(page).fill("ล้างแก้ว");
  await page.getByLabel("เพิ่มเข้า").selectOption("รอบสอง");
  await deleteSprint(page, "รอบสอง");
  await inDialog(page, "เพิ่มการ์ด").click();
  await expect(dialog(page).getByRole("alert")).toContainText("ถูกลบไปแล้ว");
  await expect(titleField(page)).toHaveValue("ล้างแก้ว");
  await expect(page.getByLabel("เพิ่มเข้า")).toHaveValue("");
  await inDialog(page, "เพิ่มการ์ด").click();
  await expect(status(page)).toHaveText("เพิ่ม CAFE-2 ใน Backlog แล้ว");
});

test("หน้าอ่านใหม่หลังสปรินต์ที่เลือกถูกลบ การ์ดไม่เข้าที่อื่นเงียบๆ (AC-16)", async ({ page, user }) => {
  await openBacklog(user);
  await createSprint(page, { name: "ก" });
  await createSprint(page, { name: "ข" });
  await button(page, "เพิ่มการ์ด").click();
  await titleField(page).fill("ชงกาแฟ");
  await page.getByLabel("เพิ่มเข้า").selectOption("ข");
  await deleteSprint(page, "ข");
  await returnToTab(page);
  await expect(page.locator(".backlog-section")).toHaveCount(2);
  await expect(page.getByLabel("เพิ่มเข้า").locator("option:checked")).toHaveText("ข");
  await inDialog(page, "เพิ่มการ์ด").click();
  await expect(dialog(page).getByRole("alert")).toContainText("ถูกลบไปแล้ว");
  await expect(titleField(page)).toHaveValue("ชงกาแฟ");
  await expect(page.locator("[data-card]")).toHaveCount(0);
});

test("พิมพ์วันเริ่มทีละตัว วันจบเลื่อนตามโดยจำนวนวันคงเดิม", async ({ page, user }) => {
  await openBacklog(user);
  await button(page, "สร้างสปรินต์").click();
  await page.getByLabel("วันเริ่ม").focus();
  await page.keyboard.type("01052030");
  await expect(page.getByLabel("วันเริ่ม")).toHaveValue("2030-01-05");
  await expect(page.getByLabel("วันจบ")).toHaveValue("2030-01-18");
  await expect(dialog(page)).toContainText("รวม 14 วัน");

  await fillSprint(page, { end: "2031-03-20" });
  await fillSprint(page, { start: "2031-03-01" });
  await expect(page.getByLabel("วันจบ")).toHaveValue("2031-03-20");
});

test("กรองอยู่แล้วเปิดใบที่เสร็จไม่สำเร็จ ยังบอกว่ายังไม่ได้ค้น (AC-20)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }, { title: "จบ", status: "done" }]);
  await page.getByLabel("ค้นหาการ์ด").fill("หนึ่ง");
  await routeOnce(page, "**/backlog", (route) => route.abort());
  await button(page, "เสร็จแล้ว 1 ใบ").click();
  await expect(page.getByText("ข้อมูลด้านล่างอาจไม่ใช่ล่าสุด")).toBeVisible();
  await expect(button(page, "เสร็จแล้ว 1 ใบ")).toHaveAttribute("aria-expanded", "true");
  await expect(section(page, "Backlog")).toContainText("ยังไม่ได้ค้นใบที่เสร็จ 1 ใบ");
});

test("ชื่อยาวสุดและไม่มีช่องว่างไม่ล้นจอ (AC-22)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  const name = "W".repeat(80);
  await createSprint(page, { name, goal: "W".repeat(200) });
  await expectUsable(page);
  await button(page, "เลือก").click();
  await pick(page, "หนึ่ง").check();
  await button(page, "ย้ายไปที่ การ์ดที่เลือก").click();
  await expectUsable(page);
  await button(page, name).click();
  await openCard(page, "หนึ่ง");
  await expectUsable(page);
});

test("ย้ายเข้าสปรินต์จากบอร์ดได้ และแผงการ์ดบอกว่าอยู่ที่ไหน (AC-8, AC-14)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }, { title: "สอง" }]);
  await createSprint(page, { name: "รอบแรก" });
  await page.getByRole("link", { name: "บอร์ด", exact: true }).click();
  await expect(heading(page, "ร้านกาแฟ")).toBeFocused();
  await button(page, "เลือก").click();
  await pick(page, "สอง").check();
  await button(page, "ย้ายไปที่ การ์ดที่เลือก").click();
  await expectUsable(page);
  await button(page, "รอบแรก").click();
  await expect(status(page)).toHaveText("ย้าย 1 ใบไป รอบแรก แล้ว");
  await openCard(page, "สอง");
  await expect(place(page).getByRole("option", { selected: true })).toHaveText("รอบแรก");
});

test("ชื่อและเป้าหมายที่มี HTML แสดงเป็นข้อความล้วนรวมถึงในประวัติ (AC-21)", async ({ page, user }) => {
  const html = "<img src=x onerror=alert(1)>";
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await createSprint(page, { name: html, goal: `<b>${html}</b>` });
  await expect(section(page, html)).toContainText(`<b>${html}</b>`);
  await openCard(page, "หนึ่ง");
  await place(page).selectOption(html);
  await inPanel(page, "ประวัติ").click();
  await expect(panel(page)).toContainText(`ย้ายจาก Backlog ไป ${html}`);
  await expect(page.locator("img[src=x]")).toHaveCount(0);
});

test("สร้าง ย้าย และลบด้วยคีย์บอร์ดอย่างเดียว (AC-22)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await button(page, "สร้างสปรินต์").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("ชื่อสปรินต์")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText("สร้าง สปรินต์ 1 แล้ว");
  await expect(button(page, "สร้างสปรินต์")).toBeFocused();

  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await pick(page, "หนึ่ง").focus();
  await page.keyboard.press("Space");
  await button(page, "ย้ายไปที่ การ์ดที่เลือก").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(button(page, "สปรินต์ 1")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(titles(page, "สปรินต์ 1")).toHaveText(["หนึ่ง"]);
  await expect(button(page, "เลือก")).toBeFocused();

  await button(page, "จัดการ สปรินต์ 1").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(inDialog(page, "ยกเลิก")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText("ลบ สปรินต์ 1 แล้ว");
  await expect(titles(page, "Backlog")).toHaveText(["หนึ่ง"]);
});

test("ถูกเอาออกแล้วย้ายหลายใบหรือลบสปรินต์ ข้อมูลหายจากจอ (AC-19)", async ({ browser, page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await createSprint(page, { name: "รอบแรก" });
  const path = new URL(page.url()).pathname;
  for (const action of ["ย้าย", "ลบ"]) {
    const { page: other } = await addMember(browser, page);
    await other.goto(path);
    if (action === "ย้าย") {
      await button(other, "เลือก").click();
      await pick(other, "หนึ่ง").check();
      await button(other, "ย้ายไปที่ การ์ดที่เลือก").click();
    } else await manage(other, "รอบแรก", "ลบสปรินต์");
    await removeMembers(orgIdOf(page));
    await (action === "ย้าย" ? button(other, "รอบแรก") : inDialog(other, "ลบสปรินต์")).click();
    await expect(section(other, "รอบแรก")).toHaveCount(0);
    await expect(dialog(other)).toHaveCount(0);
    await other.context().close();
  }
});

test("สมาชิกใช้ได้ทุกอย่าง และถูกเอาออกแล้วข้อมูลหายจากจอ (AC-19)", async ({ browser, page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  const member = await addMember(browser, page);
  await member.page.goto(new URL(page.url()).pathname);
  await createSprint(member.page, { name: "ของมานี" });
  await manage(member.page, "ของมานี", "แก้สปรินต์");
  await removeMembers(orgIdOf(page));
  await inDialog(member.page, "บันทึก").click();
  await expect(cardLink(member.page, "หนึ่ง")).toHaveCount(0);
  await expect(section(member.page, "ของมานี")).toHaveCount(0);
  await returnToTab(page);
  await expect(section(page, "ของมานี")).toBeVisible();
  await member.page.context().close();
});

test("อ่านไม่สำเร็จเก็บข้อมูลเดิมไว้ และ session หมดอายุพาไปเข้าสู่ระบบ", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await routeOnce(page, "**/backlog", (route) => route.abort());
  await returnToTab(page);
  await expect(page.getByText("ข้อมูลด้านล่างอาจไม่ใช่ล่าสุด")).toBeVisible();
  await expect(cardLink(page, "หนึ่ง")).toBeVisible();
  const reread = page.waitForResponse("**/backlog");
  await button(page, "อ่านใหม่").click();
  await reread;
  await expect(page.getByText("ข้อมูลด้านล่างอาจไม่ใช่ล่าสุด")).toHaveCount(0);

  await user.expireSession();
  await button(page, "สร้างสปรินต์").click();
  await inDialog(page, "สร้างสปรินต์").click();
  await expect(page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" })).toBeVisible();
});
