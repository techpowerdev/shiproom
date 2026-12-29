import type { Page } from "@playwright/test";
import { addDays } from "../../src/domain/sprints.ts";
import { queryE2eDatabase, seedCards } from "../support/e2e-database.ts";
import {
  bar,
  changeSprint,
  createSprint,
  deleteSprint,
  dialog,
  inDialog,
  manage,
  openBacklog,
  pick,
  place,
  section,
  status,
  titles,
} from "./backlog-steps.ts";
import {
  addMember,
  button,
  cardLink,
  column,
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
import { expect, expectUsable, routeOnce, test } from "./fixtures.ts";

const sprintHeader = (page: Page) => page.locator(".sprint-header");
const endDate = (page: Page) => dialog(page).getByLabel("วันจบ");
const goToBoard = async (page: Page) => {
  await page.getByRole("link", { name: "บอร์ด", exact: true }).click();
  await expect(heading(page, "ร้านกาแฟ")).toBeFocused();
};
const setTimeZone = (page: Page, zone: string) =>
  queryE2eDatabase("UPDATE organizations SET time_zone = $2 WHERE id = $1", [orgIdOf(page), zone]);
const readToday = async (page: Page): Promise<string> => {
  const rows = await queryE2eDatabase(
    "SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM organizations WHERE id = $1",
    [orgIdOf(page)],
  );
  return (rows[0] as { today: string }).today;
};
/** ใส่การ์ดที่อยู่ใน Backlog ทุกใบเข้าสปรินต์ แทนการเลือกบนหน้าจอ */
const fill = async (page: Page, name: string) => {
  await queryE2eDatabase(
    `UPDATE cards c SET sprint_id = s.id FROM sprints s
     WHERE s.org_id = $1 AND s.name = $2 AND c.org_id = $1 AND c.sprint_id IS NULL`,
    [orgIdOf(page), name],
  );
  await page.reload();
  await expect(section(page, name)).toBeVisible();
};
const setPeriod = (page: Page, from: number, to: number) =>
  queryE2eDatabase(
    `UPDATE sprints SET starts_on = (now() AT TIME ZONE 'Asia/Bangkok')::date + $2::integer,
       ends_on = (now() AT TIME ZONE 'Asia/Bangkok')::date + $3::integer WHERE org_id = $1`,
    [orgIdOf(page), from, to],
  );

test("เริ่มสปรินต์แล้วบอร์ดมีเฉพาะการ์ดของสปรินต์นั้น (AC-10, AC-13, AC-15)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }, { title: "สอง" }, { title: "จบ", status: "done" }]);
  await createSprint(page, {
    name: "รอบแรก",
    goal: "ขายได้",
    start: "2030-01-01",
    end: "2030-01-10",
  });
  await fill(page, "รอบแรก");
  await seedCards(orgIdOf(page), "CAFE", [{ title: "พักไว้" }, { title: "เก่า", status: "done" }]);
  const today = await readToday(page);

  await button(page, "เริ่ม รอบแรก").click();
  // วางไว้ 10 วัน เริ่มวันนี้จึงจบใน 10 วัน
  await expect(endDate(page)).toHaveValue(addDays(today, 9));
  await expect(dialog(page)).toContainText("เริ่มวันนี้");
  await expect(dialog(page)).toContainText("มีการ์ด 3 ใบ");
  await expect(dialog(page)).toContainText("ย้อนกลับไม่ได้");
  await expectUsable(page);
  for (const [value, reason] of [
    ["", "ใส่วันจบที่มีจริง"],
    [addDays(today, -1), "วันจบต้องไม่ก่อนวันเริ่ม"],
    [addDays(today, 90), "ไม่เกิน 90 วัน"],
  ] as const) {
    await endDate(page).fill(value);
    await inDialog(page, "เริ่มสปรินต์").click();
    await expect(endDate(page)).toHaveAccessibleDescription(new RegExp(reason));
    await expect(endDate(page)).toBeFocused();
  }
  await endDate(page).fill(addDays(today, 4));
  await inDialog(page, "เริ่มสปรินต์").click();
  await expect(status(page)).toHaveText("เริ่ม รอบแรก แล้ว");
  await expect(status(page)).toBeFocused();
  await expect(section(page, "รอบแรก")).toContainText("กำลังรัน");
  await expect(button(page, "เริ่ม รอบแรก")).toHaveCount(0);

  await goToBoard(page);
  await expect(sprintHeader(page)).toContainText("รอบแรก");
  await expect(sprintHeader(page)).toContainText("ขายได้");
  await expect(sprintHeader(page).getByRole("listitem")).toHaveText([
    "เสร็จ 1 จาก 3 ใบ",
    "ตามแผน",
    "เหลือ 4 วัน",
  ]);
  await expect(column(page, "รอทำ").getByRole("link")).toHaveText(["หนึ่ง", "สอง"]);
  await expect(column(page, "เสร็จ").getByRole("link")).toHaveText(["จบ"]);
  await expect(heading(page, "เสร็จ 1")).toBeVisible();
  await expectUsable(page);
});

test("สปรินต์ที่ว่างหรือมีสปรินต์อื่นรันอยู่ บอกเหตุผลก่อนให้ยืนยัน (AC-11)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await createSprint(page, { name: "ก" });
  await createSprint(page, { name: "ข" });
  await button(page, "เริ่ม ก").click();
  await expect(dialog(page).getByRole("alert")).toHaveText("เพิ่มการ์ดอย่างน้อยหนึ่งใบก่อนเริ่ม");
  await expect(inDialog(page, "เริ่มสปรินต์")).toHaveCount(0);
  // อีกคนเพิ่มการ์ดเข้าสปรินต์แล้ว ปิดกล่องแล้วต้องเห็นและเริ่มได้โดยไม่ต้องโหลดหน้าใหม่
  await queryE2eDatabase(
    `UPDATE cards c SET sprint_id = s.id FROM sprints s
     WHERE s.org_id = $1 AND s.name = 'ก' AND c.org_id = $1`,
    [orgIdOf(page)],
  );
  await inDialog(page, "ปิด").click();
  await expect(titles(page, "ก")).toHaveText(["หนึ่ง"]);
  await button(page, "เริ่ม ก").click();
  // อีกคนเริ่มสปรินต์อื่นระหว่างที่กล่องเปิดอยู่
  await changeSprint(page, "ข", "status = 'running', started_at = now()");
  await inDialog(page, "เริ่มสปรินต์").click();
  await expect(dialog(page).getByRole("alert")).toContainText("ข กำลังรันอยู่");
  await expectUsable(page);
  await inDialog(page, "ปิด").click();
  await expect(section(page, "ข")).toContainText("กำลังรัน");

  await button(page, "เริ่ม ก").click();
  await expect(dialog(page).getByRole("alert")).toContainText("ข กำลังรันอยู่");
});

test("วันเปลี่ยนระหว่างเปิดกล่องยืนยัน เห็นวันใหม่แล้วต้องยืนยันอีกครั้ง (AC-10)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  // สองที่นี้ห่างกัน 25 ชั่วโมง วันจึงต่างกันเสมอ
  await setTimeZone(page, "Pacific/Pago_Pago");
  await createSprint(page, { name: "รอบแรก" });
  await fill(page, "รอบแรก");
  await button(page, "เริ่ม รอบแรก").click();
  await endDate(page).fill(addDays(await readToday(page), 2));
  await setTimeZone(page, "Pacific/Kiritimati");
  const newDay = await readToday(page);
  await inDialog(page, "เริ่มสปรินต์").click();
  await expect(dialog(page).getByRole("alert")).toContainText("ตรวจแล้วกดเริ่มอีกครั้ง");
  await expect(endDate(page)).toHaveValue(addDays(newDay, 2));
  await inDialog(page, "เริ่มสปรินต์").click();
  await expect(status(page)).toHaveText("เริ่ม รอบแรก แล้ว");
  expect(
    await queryE2eDatabase("SELECT starts_on::text, ends_on::text FROM sprints WHERE org_id = $1", [
      orgIdOf(page),
    ]),
  ).toEqual([{ starts_on: newDay, ends_on: addDays(newDay, 2) }]);
});

test("คนอื่นแก้หรือเริ่มหรือลบไปก่อน เห็นค่าล่าสุดและไม่ทับของเดิม (AC-6, AC-12)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await createSprint(page, { name: "ก" });
  await fill(page, "ก");
  const today = await readToday(page);
  await button(page, "เริ่ม ก").click();
  await changeSprint(page, "ก", "name = 'ชื่อใหม่', ends_on = starts_on + 6");
  await inDialog(page, "เริ่มสปรินต์").click();
  await expect(dialog(page).getByRole("alert")).toContainText("มีคนแก้สปรินต์นี้ไปก่อน");
  await expect(dialog(page).getByRole("heading")).toHaveText("เริ่ม ชื่อใหม่");
  await expect(endDate(page)).toHaveValue(addDays(today, 6));

  // วันจบที่เลือกเองต้องไม่หายเมื่อมีคนแก้อย่างอื่น
  await endDate(page).fill(addDays(today, 3));
  await changeSprint(page, "ชื่อใหม่", "goal = 'เป้าใหม่'");
  await inDialog(page, "เริ่มสปรินต์").click();
  await expect(dialog(page).getByRole("alert")).toContainText("วันจบยังเป็นวันที่คุณเลือก");
  await expect(endDate(page)).toHaveValue(addDays(today, 3));
  await expectUsable(page);

  await changeSprint(page, "ชื่อใหม่", "status = 'running', started_at = now()");
  await endDate(page).fill(addDays(today, 1));
  await inDialog(page, "เริ่มสปรินต์").click();
  await expect(dialog(page).getByRole("alert")).toContainText("มีคนเริ่มสปรินต์นี้ไปแล้ว");
  await inDialog(page, "ปิด").click();
  await expect(section(page, "ชื่อใหม่")).toContainText("กำลังรัน");
  await expect(status(page)).toContainText("มีคนเริ่มสปรินต์นี้ไปแล้ว");
  await expect(status(page)).toBeFocused();

  await createSprint(page, { name: "ข" });
  await changeSprint(page, "ชื่อใหม่", "status = 'done'");
  await seedCards(orgIdOf(page), "CAFE", [{ title: "สอง" }]);
  await fill(page, "ข");
  await button(page, "เริ่ม ข").click();
  await queryE2eDatabase("UPDATE cards SET sprint_id = NULL WHERE org_id = $1", [orgIdOf(page)]);
  await deleteSprint(page, "ข");
  await inDialog(page, "เริ่มสปรินต์").click();
  await expect(dialog(page).getByRole("alert")).toHaveText("สปรินต์นี้ถูกลบไปแล้ว");
  await inDialog(page, "ปิด").click();
  await expect(section(page, "ข")).toHaveCount(0);
  await expect(status(page)).toHaveText("สปรินต์นี้ถูกลบไปแล้ว");
  await expect(status(page)).toBeFocused();
});

test("คำตอบของการเริ่มหาย กดซ้ำแล้วสำเร็จโดยไม่มีอะไรเปลี่ยน (AC-12)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await createSprint(page, { name: "รอบแรก" });
  await fill(page, "รอบแรก");
  await button(page, "เริ่ม รอบแรก").click();
  await loseNextResponse(page, "**/actions/start_sprint");
  await inDialog(page, "เริ่มสปรินต์").click();
  await expect(dialog(page).getByRole("alert")).toContainText("ตรวจการเชื่อมต่อแล้วลองใหม่");
  await inDialog(page, "เริ่มสปรินต์").click();
  await expect(status(page)).toHaveText("เริ่ม รอบแรก แล้ว");
  expect(
    await queryE2eDatabase("SELECT version, status FROM sprints WHERE org_id = $1", [
      orgIdOf(page),
    ]),
  ).toEqual([{ version: 2, status: "running" }]);
});

test("แก้สปรินต์ที่กำลังรันได้ยกเว้นวันเริ่ม และวันจบใหม่ต้องไม่ผ่านไปแล้ว (AC-5)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await createSprint(page, { name: "รอบแรก" });
  const today = await readToday(page);
  await changeSprint(page, "รอบแรก", "status = 'running', started_at = now()");
  await setPeriod(page, -9, -2);
  await page.reload();
  await manage(page, "รอบแรก", "แก้สปรินต์");
  await expect(page.getByLabel("วันเริ่ม")).not.toBeEditable();
  await expect(page.getByLabel("วันเริ่ม")).toHaveValue(addDays(today, -9));
  await expectUsable(page);
  await endDate(page).fill(addDays(today, -1));
  await inDialog(page, "บันทึก").click();
  await expect(endDate(page)).toHaveAccessibleDescription(/วันจบใหม่ต้องเป็นวันนี้หรือหลังจากนี้/);
  await expect(endDate(page)).toBeFocused();
  // เลยกำหนดแล้วยังแก้เฉพาะชื่อได้
  await endDate(page).fill(addDays(today, -2));
  await page.getByLabel("ชื่อสปรินต์").fill("ชื่อใหม่");
  await inDialog(page, "บันทึก").click();
  await expect(status(page)).toHaveText("บันทึก ชื่อใหม่ แล้ว");
  await manage(page, "ชื่อใหม่", "แก้สปรินต์");
  await endDate(page).fill(today);
  await inDialog(page, "บันทึก").click();
  await expect(dialog(page)).toBeHidden();
  await goToBoard(page);
  await expect(sprintHeader(page)).toContainText("วันสุดท้าย");
});

test("คนอื่นเริ่มสปรินต์ระหว่างที่แก้อยู่ บันทึกทับได้โดยวันเริ่มเป็นวันจริง (AC-6)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  const today = await readToday(page);
  await createSprint(page, { name: "ก", start: addDays(today, 5), end: addDays(today, 9) });
  await manage(page, "ก", "แก้สปรินต์");
  await page.getByLabel("ชื่อสปรินต์").fill("ที่พิมพ์ไว้");
  await changeSprint(page, "ก", `status = 'running', started_at = now(), starts_on = '${today}'`);
  await inDialog(page, "บันทึก").click();
  await expect(dialog(page)).toContainText("มีคนเริ่มสปรินต์นี้ไปก่อน");
  await expect(page.getByLabel("ชื่อสปรินต์")).toHaveValue("ที่พิมพ์ไว้");
  await expect(page.getByLabel("วันเริ่ม")).toHaveValue(today);
  await inDialog(page, "บันทึกทับ").click();
  await expect(status(page)).toHaveText("บันทึก ที่พิมพ์ไว้ แล้ว");
  await expect(section(page, "ที่พิมพ์ไว้")).toContainText("กำลังรัน");
});

test("ไม่มีสปรินต์ที่รัน บอร์ดบอกและพาไป Backlog คำสั่งอื่นยังใช้ได้ (AC-13, AC-16)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await goToBoard(page);
  await expect(page.getByText("ยังไม่มีสปรินต์ที่กำลังรัน")).toBeVisible();
  await expect(cardLink(page, "หนึ่ง")).toHaveCount(0);
  await expectUsable(page);

  await button(page, "เพิ่มการ์ด").click();
  await expect(page.getByLabel("เพิ่มเข้า").getByRole("option", { selected: true })).toHaveText(
    "Backlog",
  );
  await titleField(page).fill("จากบอร์ด");
  await inDialog(page, "เพิ่มการ์ด").click();
  await expect(status(page)).toHaveText("เพิ่ม CAFE-2 ใน Backlog แล้ว");
  await button(page, "เปลี่ยนชื่อ").click();
  await page.getByRole("textbox", { name: "ชื่อโปรเจกต์" }).fill("ร้านชา");
  await inDialog(page, "เปลี่ยนชื่อ").click();
  await expect(heading(page, "ร้านชา")).toBeVisible();
  await page.getByRole("link", { name: "การ์ดที่ลบ" }).click();
  await expect(heading(page, "การ์ดที่ลบ")).toBeFocused();
  await page.goBack();
  await page.getByRole("link", { name: "ไปหน้า Backlog" }).click();
  await expect(heading(page, "Backlog ร้านชา")).toBeFocused();
  await expect(titles(page, "Backlog")).toHaveText(["หนึ่ง", "จากบอร์ด"]);
});

test("เพิ่มการ์ดจากบอร์ดเข้าสปรินต์ที่รัน เปลี่ยนเป็น Backlog ได้ก่อนเพิ่ม (AC-16)", async ({ page, user }) => {
  await openNewBoard(user);
  await button(page, "เพิ่มการ์ด").click();
  await expect(page.getByLabel("เพิ่มเข้า").getByRole("option", { selected: true })).toHaveText(
    "รอบทดสอบ (กำลังรัน)",
  );
  await page.getByLabel("เพิ่มเข้า").selectOption("Backlog");
  await titleField(page).fill("ไว้ก่อน");
  await inDialog(page, "เพิ่มการ์ด").click();
  await expect(status(page)).toHaveText("เพิ่ม CAFE-1 ใน Backlog แล้ว");
  await expect(cardLink(page, "ไว้ก่อน")).toHaveCount(0);
  await expect(sprintHeader(page)).toContainText("ยังไม่มีการ์ดในสปรินต์นี้");
  await expectUsable(page);
});

test("ความคืบหน้าบอกเป็นข้อความทุกแบบ (AC-15)", async ({ page, user }) => {
  await openNewBoard(user);
  const facts = sprintHeader(page).getByRole("listitem");
  const cards = Array.from({ length: 10 }, (_, n) => ({
    title: `ใบ ${n + 1}`,
    status: n < 3 ? "done" : "todo",
  }));
  await seedCards(orgIdOf(page), "CAFE", cards);
  const finish = (count: number) =>
    queryE2eDatabase(
      "UPDATE cards SET status = 'done', done_at = now() WHERE org_id = $1 AND number <= $2",
      [orgIdOf(page), count],
    );
  // สปรินต์ 10 วัน เช้าวันที่ 6
  await setPeriod(page, -5, 4);
  await returnToTab(page);
  await expect(facts).toHaveText(["เสร็จ 3 จาก 10 ใบ", "ช้ากว่าแผน", "เหลือ 4 วัน"]);
  await expectUsable(page);
  await finish(4);
  await returnToTab(page);
  await expect(facts).toHaveText(["เสร็จ 4 จาก 10 ใบ", "ตามแผน", "เหลือ 4 วัน"]);
  await setPeriod(page, -10, -1);
  await returnToTab(page);
  await expect(facts).toHaveText(["เสร็จ 4 จาก 10 ใบ", "เลยกำหนด", "เลยวันจบมา 1 วัน"]);
  await expectUsable(page);
  await finish(10);
  await returnToTab(page);
  await expect(facts).toHaveText(["เสร็จ 10 จาก 10 ใบ", "เสร็จครบ", "เลยวันจบมา 1 วัน"]);
});

test("ย้ายช่องและย้ายออกจากสปรินต์แล้วตัวเลขบนหัวบอร์ดตาม (AC-13, AC-15)", async ({ page, user }) => {
  await openNewBoard(user);
  await seedCards(orgIdOf(page), "CAFE", [
    { title: "หนึ่ง", type: "general" },
    { title: "สอง", type: "general" },
  ]);
  await returnToTab(page);
  await button(page, "เลือก").click();
  await pick(page, "หนึ่ง").check();
  await bar(page).getByRole("button", { name: "ย้ายไป การ์ดที่เลือก" }).click();
  await button(page, "เสร็จ").click();
  await expect(sprintHeader(page)).toContainText("เสร็จ 1 จาก 2 ใบ");

  await button(page, "เลือก").click();
  await pick(page, "หนึ่ง").check();
  await pick(page, "สอง").check();
  await bar(page).getByRole("button", { name: "ย้ายไปที่ การ์ดที่เลือก" }).click();
  await button(page, "Backlog").click();
  await expect(status(page)).toHaveText("ย้าย 2 ใบไป Backlog แล้ว");
  await expect(sprintHeader(page)).toContainText("ยังไม่มีการ์ดในสปรินต์นี้");
  await expect(cardLink(page, "สอง")).toHaveCount(0);
});

test("ลิงก์ของการ์ดนอกสปรินต์ยังเปิดได้และบอกว่าอยู่ที่ไหน (AC-14)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }, { title: "สอง" }]);
  const boardUrl = page.url().replace("/backlog", "");
  await page.goto(`${boardUrl}/c/1`);
  await expect(panel(page).getByRole("heading", { name: "หนึ่ง" })).toBeVisible();
  await expect(place(page).getByRole("option", { selected: true })).toHaveText("Backlog");
  await inPanel(page, "ย้ายไป").click();
  // ไม่มีใบอื่นให้เทียบ จึงย้ายได้เฉพาะสถานะ
  await expect(inPanel(page, "ท้ายช่อง")).toHaveCount(0);
  await inPanel(page, "กำลังทำ").click();
  await expect(panel(page).getByRole("status")).toHaveText("ย้ายไปกำลังทำแล้ว");
  await inPanel(page, "ปิด").click();
  await expect(page).toHaveURL(boardUrl);

  await seedCards(orgIdOf(page), "CAFE", []);
  await page.getByRole("link", { name: "Backlog", exact: true }).click();
  await createSprint(page, { name: "รอบแรก" });
  await changeSprint(page, "รอบแรก", "status = 'running', started_at = now()");
  await page.goto(`${boardUrl}/c/1`);
  await place(page).selectOption({ label: "รอบแรก (กำลังรัน)" });
  await expect(panel(page).getByRole("status")).toHaveText("ย้ายไป รอบแรก แล้ว");
  await inPanel(page, "ปิด").click();
  await expect(column(page, "กำลังทำ").getByRole("link")).toHaveText(["หนึ่ง"]);
});

test("เริ่มสปรินต์ด้วยคีย์บอร์ดอย่างเดียว ชื่อยาวและมี HTML ไม่ล้นจอ (AC-21, AC-22)", async ({ page, user }) => {
  const name = `<img src=x onerror=alert(1)>${"ก".repeat(52)}`;
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await createSprint(page, { name, goal: "ข".repeat(200) });
  await fill(page, name);
  await button(page, `เริ่ม ${name}`).focus();
  await page.keyboard.press("Enter");
  await expect(endDate(page)).toBeFocused();
  await expectUsable(page);
  await inDialog(page, "เริ่มสปรินต์").focus();
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText(`เริ่ม ${name} แล้ว`);
  await expect(status(page)).toBeFocused();
  await goToBoard(page);
  await expect(heading(page, name)).toBeVisible();
  await expectUsable(page);
  await expect(page.locator("img[src=x]")).toHaveCount(0);
});

test("ถูกเอาออกหรือ session หมดอายุตอนกดเริ่ม ไม่เหลือข้อมูลบนจอ (AC-19)", async ({
  browser,
  page,
  user,
}) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await createSprint(page, { name: "รอบแรก" });
  await fill(page, "รอบแรก");
  const { page: other } = await addMember(browser, page);
  await other.goto(new URL(page.url()).pathname);
  await button(other, "เริ่ม รอบแรก").click();
  await removeMembers(orgIdOf(page));
  await inDialog(other, "เริ่มสปรินต์").click();
  await expect(section(other, "รอบแรก")).toHaveCount(0);
  await expect(dialog(other)).toHaveCount(0);
  await other.context().close();

  await button(page, "เริ่ม รอบแรก").click();
  await user.expireSession();
  await inDialog(page, "เริ่มสปรินต์").click();
  await expect(page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" })).toBeVisible();
});

test("ระบบไม่ว่างตอนกดเริ่ม กล่องเปิดค้างพร้อมเหตุผล (AC-19)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "หนึ่ง" }]);
  await createSprint(page, { name: "รอบแรก" });
  await fill(page, "รอบแรก");
  await button(page, "เริ่ม รอบแรก").click();
  await routeOnce(page, "**/actions/start_sprint", (route) =>
    route.fulfill({ status: 503, json: { error: { code: "BUSY", message: "ไม่ว่าง" } } }),
  );
  await inDialog(page, "เริ่มสปรินต์").click();
  await expect(dialog(page).getByRole("alert")).toContainText("ยังไม่มีอะไรเปลี่ยน");
  await openCardAfterCancel(page);
});

async function openCardAfterCancel(page: Page): Promise<void> {
  await inDialog(page, "ยกเลิก").click();
  await expect(button(page, "เริ่ม รอบแรก")).toBeFocused();
  await openCard(page, "หนึ่ง");
}

test("ดูเพิ่มในช่องเสร็จได้เฉพาะใบของสปรินต์ที่รัน (AC-13)", async ({ page, user }) => {
  // เสร็จก่อนและอยู่นอกสปรินต์ จึงโผล่ในหน้าถัดไปถ้าไม่ได้กรอง
  await openBacklog(user, [{ title: "เสร็จนอกรอบ", status: "done" }, { title: "หนึ่ง" }]);
  await createSprint(page, { name: "รอบแรก" });
  await changeSprint(page, "รอบแรก", "status = 'running', started_at = now()");
  await seedCards(
    orgIdOf(page),
    "CAFE",
    Array.from({ length: 55 }, (_, n) => ({ title: `จบ ${n + 1}`, status: "done" })),
  );
  await goToBoard(page);
  const done = column(page, "เสร็จ").getByRole("listitem");
  await expect(done).toHaveCount(50);
  await button(page, "ดูเพิ่ม").click();
  await expect(done).toHaveCount(55);
  await expect(button(page, "ดูเพิ่ม")).toHaveCount(0);
  await expect(cardLink(page, "เสร็จนอกรอบ")).toHaveCount(0);
});

test("ย้ายหลายใบจากบอร์ดไปสปรินต์ที่วางไว้ (AC-8, AC-13, AC-14)", async ({ page, user }) => {
  await openBacklog(user, [{ title: "ไว้ทีหลัง" }]);
  await createSprint(page, { name: "รอบนี้" });
  await changeSprint(page, "รอบนี้", "status = 'running', started_at = now()");
  await createSprint(page, { name: "รอบหน้า" });
  await seedCards(orgIdOf(page), "CAFE", [{ title: "หนึ่ง" }, { title: "สอง" }]);
  await goToBoard(page);
  await button(page, "เลือก").click();
  await pick(page, "สอง").check();
  await button(page, "ย้ายไปที่ การ์ดที่เลือก").click();
  await expectUsable(page);
  await button(page, "รอบหน้า").click();
  await expect(status(page)).toHaveText("ย้าย 1 ใบไป รอบหน้า แล้ว");
  await expect(cardLink(page, "สอง")).toHaveCount(0);
  await openCard(page, "หนึ่ง");
  await expect(place(page).getByRole("option", { selected: true })).toHaveText("รอบนี้ (กำลังรัน)");
  await inPanel(page, "ปิด").click();
  await page.getByRole("link", { name: "Backlog", exact: true }).click();
  await expect(titles(page, "รอบหน้า")).toHaveText(["สอง"]);
});
