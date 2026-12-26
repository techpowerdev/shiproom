import type { Page } from "@playwright/test";
import { queryE2eDatabase, seedCards } from "../support/e2e-database.ts";
import {
  addCard,
  addMember,
  button,
  column,
  heading,
  loseNextResponse,
  openNewBoard,
  orgIdOf,
  removeMembers,
  returnToTab,
} from "./board-steps.ts";
import { expect, expectUsable, test, type User } from "./fixtures.ts";

const panel = (page: Page) => page.locator("dialog.card-panel");
const cardLink = (page: Page, title: string) =>
  page.getByRole("link", { name: title, exact: true });
const inPanel = (page: Page, name: string) =>
  panel(page).getByRole("button", { name, exact: true });
const subtask = (page: Page, title: string) =>
  panel(page).getByRole("checkbox", { name: title, exact: true });
const status = (page: Page) => panel(page).getByRole("status");

async function openCard(page: Page, title: string): Promise<void> {
  await cardLink(page, title).click();
  await expect(panel(page).getByRole("heading", { name: title })).toBeVisible();
  await expect(inPanel(page, "ย้ายไป")).toBeVisible();
}

async function openNewCard(user: User, title = "ทำเมนู"): Promise<void> {
  await openNewBoard(user);
  await addCard(user.page, title);
  await openCard(user.page, title);
}

async function moveTo(page: Page, target: string): Promise<void> {
  await inPanel(page, "ย้ายไป").click();
  await inPanel(page, target).click();
}

async function addSubtasks(page: Page, text: string): Promise<void> {
  await page.getByLabel("เพิ่มงานย่อย บรรทัดละข้อ").fill(text);
  await inPanel(page, "เพิ่มงานย่อย").click();
  await expect(page.getByLabel("เพิ่มงานย่อย บรรทัดละข้อ")).toHaveValue("");
}

/** กดคีย์บอร์ดจน focus ไปถึงสิ่งที่ต้องการ */
async function tabTo(page: Page, name: string): Promise<void> {
  for (let press = 0; press < 40; press++) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(
      "document.activeElement.getAttribute('aria-label') ?? document.activeElement.labels?.[0]?.textContent ?? document.activeElement.textContent",
    );
    if (focused === name) return;
  }
  throw new Error(`กด Tab แล้วไม่ถึง ${name}`);
}

test("เปิดการ์ดด้วยลิงก์ ปิดแล้วตำแหน่งเลื่อนและ focus อยู่ที่เดิม (AC-1)", async ({ page, user }) => {
  await openNewBoard(user);
  const boardUrl = page.url();
  await seedCards(
    orgIdOf(page),
    "CAFE",
    Array.from({ length: 40 }, (_, index) => ({ title: `การ์ด ${index + 1}` })),
  );
  await page.reload();
  await cardLink(page, "การ์ด 30").scrollIntoViewIfNeeded();
  const scrolled = await page.evaluate("scrollY");
  expect(scrolled).toBeGreaterThan(0);

  await openCard(page, "การ์ด 30");
  await expect(page).toHaveURL(`${boardUrl}/c/30`);
  await expect(page).toHaveTitle("CAFE-30 การ์ด 30 | ShipRoom");
  await expectUsable(page);
  await inPanel(page, "ปิด").click();
  await expect(panel(page)).toBeHidden();
  await expect(page).toHaveURL(boardUrl);
  await expect(page).toHaveTitle("ร้านกาแฟ | ShipRoom");
  await expect(cardLink(page, "การ์ด 30")).toBeFocused();
  expect(await page.evaluate("scrollY")).toBe(scrolled);

  // ปุ่มย้อนของเบราว์เซอร์และ Escape ปิดแผงได้เหมือนกัน
  for (const close of [() => page.goBack(), () => page.keyboard.press("Escape")]) {
    await openCard(page, "การ์ด 30");
    await close();
    await expect(panel(page)).toBeHidden();
    await expect(cardLink(page, "การ์ด 30")).toBeFocused();
    expect(await page.evaluate("scrollY")).toBe(scrolled);
  }

  // ลิงก์ที่มี / ท้ายก็เปิดและปิดได้
  await page.goto(`${boardUrl}/c/2/`);
  await expect(panel(page).getByRole("heading", { name: "การ์ด 2" })).toBeVisible();
  await inPanel(page, "ปิด").click();
  await expect(page).toHaveURL(boardUrl);
  await expect(cardLink(page, "การ์ด 2")).toBeFocused();
});

test("การ์ดที่ไม่มีบอกว่าไม่พบ และบอร์ดยังอยู่ (AC-1)", async ({ page, user }) => {
  await openNewBoard(user);
  await addCard(page, "ทำเมนู");
  const boardUrl = page.url();
  for (const no of ["99", "0", "abc", "99999999999999999999", "%E0%B8%81"]) {
    await page.goto(`${boardUrl}/c/${no}`);
    await expect(panel(page).getByRole("heading", { name: "ไม่พบการ์ดนี้" })).toBeVisible();
    await expect(page.getByText("ทำเมนู", { exact: true })).toBeVisible();
  }
  await expectUsable(page);
  await inPanel(page, "ปิด").click();
  await expect(heading(page, "ร้านกาแฟ")).toBeFocused();
});

test("แก้ชื่อและรายละเอียด การขึ้นบรรทัดคงอยู่ และค่าที่ใช้ไม่ได้บอกใต้ช่อง (AC-2)", async ({ page, user }) => {
  await openNewCard(user);
  await inPanel(page, "แก้ชื่อและรายละเอียด").click();
  const title = panel(page).getByLabel("ชื่อการ์ด");
  const detail = panel(page).getByLabel("รายละเอียด");
  await expect(title).toBeFocused();
  await title.fill(" ");
  await detail.fill("ก".repeat(10_001));
  await inPanel(page, "บันทึก").click();
  await expect(title).toHaveAccessibleDescription("ใส่ชื่อการ์ด");
  await expect(detail).toHaveAccessibleDescription(/ไม่เกิน 10,000 ตัวอักษร/);
  await expect(title).toBeFocused();
  await expectUsable(page);
  await title.fill("ก".repeat(201));
  await inPanel(page, "บันทึก").click();
  await expect(title).toHaveAccessibleDescription(/ไม่เกิน 200 ตัวอักษร/);

  await title.fill("ทำเมนูใหม่");
  await detail.fill("บรรทัดแรก\n\nบรรทัดสาม");
  await inPanel(page, "บันทึก").click();
  await expect(status(page)).toHaveText("บันทึกแล้ว");
  await expect(inPanel(page, "แก้ชื่อและรายละเอียด")).toBeFocused();
  await expect(panel(page).getByRole("heading", { name: "ทำเมนูใหม่" })).toBeVisible();
  expect(await panel(page).locator(".card-detail").innerText()).toBe("บรรทัดแรก\n\nบรรทัดสาม");
  await expectUsable(page);

  await inPanel(page, "แก้ชื่อและรายละเอียด").click();
  await detail.fill("");
  await inPanel(page, "บันทึก").click();
  await expect(panel(page).getByText("ยังไม่มีรายละเอียด")).toBeVisible();
  await inPanel(page, "ปิด").click();
  await expect(cardLink(page, "ทำเมนูใหม่")).toBeVisible();
});

test("ปิดทั้งที่ยังไม่บันทึก ถามก่อนทิ้ง", async ({ page, user }) => {
  await openNewCard(user);
  await inPanel(page, "แก้ชื่อและรายละเอียด").click();
  const detail = panel(page).getByLabel("รายละเอียด");
  await detail.fill("พิมพ์ค้างไว้");
  for (const close of [() => page.keyboard.press("Escape"), () => inPanel(page, "ปิด").click()]) {
    await close();
    await expect(panel(page).getByRole("alert")).toContainText("ยังไม่ได้บันทึกที่พิมพ์ไว้");
    await expectUsable(page);
    await inPanel(page, "กลับไปแก้ต่อ").click();
    await expect(panel(page).getByLabel("ชื่อการ์ด")).toBeFocused();
    await expect(detail).toHaveValue("พิมพ์ค้างไว้");
  }
  await inPanel(page, "ปิด").click();
  await inPanel(page, "ทิ้งแล้วปิด").click();
  await expect(panel(page)).toBeHidden();
});

test("ปิดทันทีหลังพิมพ์ หรือเบราว์เซอร์ปิดเอง ยังถามก่อนทิ้ง", async ({ page, user }) => {
  await openNewCard(user);
  await inPanel(page, "แก้ชื่อและรายละเอียด").click();
  const detail = panel(page).getByLabel("รายละเอียด");
  const question = panel(page).getByRole("alert");
  // ปิดในจังหวะเดียวกับที่พิมพ์ ก่อนเบราว์เซอร์ได้ทำอย่างอื่น
  await page.evaluate(`(async () => {
    const field = document.querySelector("#edit-detail");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, "พิมพ์ค้างไว้");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await null;
    field.closest("dialog").dispatchEvent(new Event("cancel", { cancelable: true }));
  })()`);
  await expect(question).toContainText("ยังไม่ได้บันทึกที่พิมพ์ไว้");
  await inPanel(page, "กลับไปแก้ต่อ").click();
  await expect(question).toHaveCount(0);
  // กด Escape ซ้ำแล้วเบราว์เซอร์อาจปิดกล่องเองโดยไม่ถามหน้าเว็บก่อน
  await page.evaluate("document.querySelector('.card-panel').close()");
  await expect(question).toContainText("ยังไม่ได้บันทึกที่พิมพ์ไว้");
  await expect(detail).toHaveValue("พิมพ์ค้างไว้");
});

test("คนอื่นแก้ไปก่อน เห็นค่าล่าสุด ที่พิมพ์ไม่หาย แล้วเลือกได้ (AC-3)", async ({ browser, page, user }) => {
  await openNewCard(user);
  const member = await addMember(browser, page);
  await member.page.goto(page.url());
  const edit = async (tab: Page, text: string) => {
    await inPanel(tab, "แก้ชื่อและรายละเอียด").click();
    await panel(tab).getByLabel("รายละเอียด").fill(text);
  };
  await edit(page, "ของเจ้าของ");
  await edit(member.page, "ของมานี");
  await inPanel(member.page, "บันทึก").click();
  await expect(status(member.page)).toHaveText("บันทึกแล้ว");

  // บอร์ดอ่านใหม่ระหว่างพิมพ์ ต้องไม่ทำให้ทับงานของมานีเงียบๆ
  await Promise.all([page.waitForResponse(/\/cards\/1$/), returnToTab(page)]);
  await inPanel(page, "บันทึก").click();
  const conflict = panel(page).getByRole("alert");
  await expect(conflict).toContainText("มีคนแก้การ์ดนี้ไปก่อน");
  await expect(conflict).toBeFocused();
  await expect(conflict).toContainText("ของมานี");
  await expect(panel(page).getByLabel("รายละเอียด")).toHaveValue("ของเจ้าของ");
  await expectUsable(page);
  await inPanel(page, "บันทึกทับ").click();
  await expect(status(page)).toHaveText("บันทึกแล้ว");
  await expect(panel(page).getByText("ของเจ้าของ")).toBeVisible();

  await returnToTab(member.page);
  await expect(panel(member.page).getByText("ของเจ้าของ")).toBeVisible();
  await edit(page, "เจ้าของรอบสอง");
  await edit(member.page, "มานีรอบสอง");
  await inPanel(member.page, "บันทึก").click();
  await expect(status(member.page)).toHaveText("บันทึกแล้ว");
  await inPanel(page, "บันทึก").click();
  await inPanel(page, "ใช้ของล่าสุด").click();
  await expect(panel(page).getByText("มานีรอบสอง")).toBeVisible();
});

test("คนอื่นลบการ์ดระหว่างพิมพ์ ยังคัดลอกข้อความได้ (AC-3, AC-14)", async ({ browser, page, user }) => {
  await openNewCard(user);
  const member = await addMember(browser, page);
  await member.page.goto(page.url());
  await inPanel(page, "แก้ชื่อและรายละเอียด").click();
  const detail = panel(page).getByLabel("รายละเอียด");
  await detail.fill("ข้อความที่ยังไม่บันทึก");

  await inPanel(member.page, "ลบการ์ด").click();
  await member.page
    .getByRole("dialog", { name: "ลบ CAFE-1 ใช่ไหม" })
    .getByRole("button", { name: "ลบการ์ด" })
    .click();
  await expect(panel(member.page)).toBeHidden();
  await expect(member.page.getByRole("status")).toHaveText("ลบ CAFE-1 แล้ว");

  await inPanel(page, "บันทึก").click();
  await expect(panel(page).getByRole("heading", { name: "ไม่พบการ์ดนี้" })).toBeVisible();
  await expect(panel(page).getByText("คัดลอกข้อความที่พิมพ์ไว้ได้ก่อนปิด")).toBeVisible();
  await expect(detail).toHaveValue("ข้อความที่ยังไม่บันทึก");
  await expect(detail).toHaveAttribute("readonly");
  await expectUsable(page);
  await inPanel(page, "ปิด").click();
  await expect(heading(page, "ร้านกาแฟ")).toBeFocused();
  await expect(column(page, "รอทำ").getByText("ยังไม่มีการ์ด")).toBeVisible();
});

test("เพิ่ม ติ๊ก และลบงานย่อย แล้วการ์ดย้ายช่องเองตามกติกา (AC-4 ถึง AC-8)", async ({ page, user }) => {
  await openNewCard(user);
  const text = page.getByLabel("เพิ่มงานย่อย บรรทัดละข้อ");
  await inPanel(page, "เพิ่มงานย่อย").click();
  await expect(text).toHaveAccessibleDescription(/ใส่ 1–50 ข้อ/);
  await text.fill(Array.from({ length: 51 }, (_, index) => `ข้อ ${index}`).join("\n"));
  await inPanel(page, "เพิ่มงานย่อย").click();
  await expect(text).toHaveAccessibleDescription(/ใส่ 1–50 ข้อ/);

  // คำตอบหาย กดซ้ำแล้วไม่ได้ข้อซ้ำ
  await text.fill("ออกแบบ\n\n  เขียนโค้ด  \n");
  await loseNextResponse(page, "**/actions/add_subtasks");
  await inPanel(page, "เพิ่มงานย่อย").click();
  await expect(panel(page).getByRole("alert")).toContainText("ลองใหม่");
  await expect(text).toHaveValue("ออกแบบ\n\n  เขียนโค้ด  \n");
  await inPanel(page, "เพิ่มงานย่อย").click();
  await expect(text).toHaveValue("");
  await expect(text).toBeFocused();
  await expect(panel(page).getByRole("listitem")).toHaveText(["ออกแบบลบ", "เขียนโค้ดลบ"]);
  await expectUsable(page);

  await subtask(page, "ออกแบบ").check();
  await expect(status(page)).toHaveText("ย้ายไปกำลังทำแล้ว");
  await expect(panel(page).getByRole("heading", { name: "งานย่อย 1/2" })).toBeVisible();
  await subtask(page, "เขียนโค้ด").check();
  await expect(status(page)).toHaveText("ย้ายไปรอตรวจแล้ว");
  await subtask(page, "เขียนโค้ด").uncheck();
  await expect(status(page)).toHaveText("ย้ายไปกำลังทำแล้ว");
  await inPanel(page, "ลบงานย่อย เขียนโค้ด").click();
  await expect(status(page)).toHaveText("ลบงานย่อยแล้ว");
  await expect(panel(page).getByRole("heading", { name: "งานย่อย 1/1" })).toBeFocused();

  await moveTo(page, "รอตรวจ");
  await expect(status(page)).toHaveText("ย้ายไปรอตรวจแล้ว");
  await moveTo(page, "เสร็จ");
  await expect(status(page)).toHaveText("ย้ายไปเสร็จแล้ว");
  await expect(subtask(page, "ออกแบบ")).toBeDisabled();
  await expect(panel(page).getByText("ย้ายกลับไปกำลังทำก่อนจึงแก้งานย่อยได้")).toBeVisible();
  await expectUsable(page);
  await inPanel(page, "ปิด").click();
  await expect(column(page, "เสร็จ").getByRole("listitem")).toContainText("งานย่อย 1/1");
});

test("ติ๊กหลายข้อติดกันเร็วๆ ได้ครบทุกข้อ (AC-6)", async ({ page, user }) => {
  await openNewCard(user);
  await addSubtasks(page, "หนึ่ง\nสอง\nสาม");
  for (const title of ["หนึ่ง", "สอง", "สาม"]) await subtask(page, title).click();
  await expect(panel(page).getByRole("heading", { name: "งานย่อย 3/3" })).toBeVisible();
  await expect(status(page)).toHaveText("ย้ายไปรอตรวจแล้ว");
});

test("เมนูย้ายไป จัดลำดับได้ ผิดกติกาบอกเหตุผลและทางที่ทำได้ (AC-9)", async ({ page, user }) => {
  await openNewBoard(user);
  for (const title of ["หนึ่ง", "สอง", "สาม"]) await addCard(page, title);
  const order = () => column(page, "รอทำ").getByRole("link");
  await openCard(page, "สาม");
  await inPanel(page, "ย้ายไป").click();
  await expectUsable(page);
  await expect(inPanel(page, "เลื่อนลง")).toHaveCount(0);
  await inPanel(page, "เลื่อนขึ้น").click();
  await expect(status(page)).toHaveText("เปลี่ยนลำดับแล้ว");
  await expect(inPanel(page, "ย้ายไป")).toBeFocused();
  await expect(order()).toHaveText(["หนึ่ง", "สาม", "สอง"]);
  for (const [target, expected] of [
    ["บนสุด", ["สาม", "หนึ่ง", "สอง"]],
    ["เลื่อนลง", ["หนึ่ง", "สาม", "สอง"]],
    ["ท้ายช่อง", ["หนึ่ง", "สอง", "สาม"]],
  ] as const) {
    await moveTo(page, target);
    await expect(order()).toHaveText([...expected]);
  }

  await moveTo(page, "เสร็จ");
  await expect(panel(page).getByRole("alert")).toContainText("CAFE-3");
  await expect(panel(page).getByText("สถานะ รอทำ")).toBeVisible();
  await expectUsable(page);
  await addSubtasks(page, "ยังไม่ทำ\nยังไม่ทำอีกข้อ");
  await moveTo(page, "รอตรวจ");
  await expect(status(page)).toHaveText("ย้ายไปรอตรวจแล้ว ยังเหลืองานย่อย 2 ข้อ");
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
});

test("เน็ตหลุดหรือระบบไม่ว่าง การ์ดอยู่ที่เดิมพร้อมเหตุผล (AC-9)", async ({ page, user }) => {
  await openNewCard(user);
  await page.route("**/actions/move_cards", (route) => route.abort(), { times: 1 });
  await moveTo(page, "กำลังทำ");
  await expect(panel(page).getByRole("alert")).toContainText("ลองใหม่");
  await expect(panel(page).getByText("สถานะ รอทำ")).toBeVisible();
  await page.route(
    "**/actions/move_cards",
    (route) => route.fulfill({ status: 503, json: { error: { code: "BUSY", message: "ไม่ว่าง" } } }),
    { times: 1 },
  );
  await moveTo(page, "กำลังทำ");
  await expect(panel(page).getByRole("alert")).toContainText("ยังไม่มีอะไรเปลี่ยน");
  await moveTo(page, "กำลังทำ");
  await expect(panel(page).getByText("สถานะ กำลังทำ")).toBeVisible();
});

test("มอบหมายให้สมาชิก ชื่อซ้ำกันเห็นอีเมล และเอาออกได้ (AC-12)", async ({ browser, page, user }) => {
  await openNewCard(user);
  await addMember(browser, page);
  await page.reload();
  const assignee = page.getByLabel("ผู้รับผิดชอบ");
  await expect(assignee.getByRole("option")).toHaveText(["ไม่มีผู้รับผิดชอบ", "สมหญิง ใจดี", "มานี"]);
  const [memberId = ""] = await assignee.selectOption("มานี");
  await expect(status(page)).toHaveText("มอบหมายให้ มานี แล้ว");
  await expectUsable(page);
  await inPanel(page, "ปิด").click();
  await expect(column(page, "รอทำ").getByRole("listitem")).toContainText("ผู้รับผิดชอบ มานี");

  await queryE2eDatabase(
    "UPDATE users SET name = 'สมหญิง ใจดี' WHERE id IN (SELECT user_id FROM memberships WHERE org_id = $1)",
    [orgIdOf(page)],
  );
  await page.reload();
  await openCard(page, "ทำเมนู");
  await expect(
    assignee.getByRole("option", { name: /^สมหญิง ใจดี \(.+@example\.com\)$/ }),
  ).toHaveCount(2);

  // ออกจากองค์กรระหว่างที่เปิดแผงไว้ เลือกแล้วต้องบอกว่ามอบหมายไม่ได้
  await assignee.selectOption("");
  await expect(status(page)).toHaveText("เอาผู้รับผิดชอบออกแล้ว");
  await removeMembers(orgIdOf(page));
  await assignee.selectOption(memberId);
  await expect(panel(page).getByRole("alert")).toHaveText("คนนี้ไม่ได้อยู่ในองค์กรแล้ว เลือกคนอื่น");
  await expect(assignee).toHaveValue("");
  await expect(assignee.getByRole("option")).toHaveText(["ไม่มีผู้รับผิดชอบ", "สมหญิง ใจดี"]);
});

test("ลบการ์ดแล้วหายจากบอร์ด กู้คืนแล้วกลับมาครบ (AC-14)", async ({ page, user }) => {
  await openNewCard(user);
  const boardUrl = page.url().replace("/c/1", "");
  await addSubtasks(page, "ข้อแรก");
  await inPanel(page, "ลบการ์ด").click();
  const confirm = page.getByRole("dialog", { name: "ลบ CAFE-1 ใช่ไหม" });
  await expect(confirm.getByRole("button", { name: "ยกเลิก" })).toBeFocused();
  await expectUsable(page);
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(panel(page)).toBeVisible();
  await inPanel(page, "ลบการ์ด").click();
  await confirm.getByRole("button", { name: "ลบการ์ด" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(page.getByRole("status")).toHaveText("ลบ CAFE-1 แล้ว");
  await expect(heading(page, "รอทำ 0")).toBeVisible();
  await expect(heading(page, "ร้านกาแฟ")).toBeFocused();
  await expect(page).toHaveURL(boardUrl);

  await page.getByRole("link", { name: "การ์ดที่ลบ" }).click();
  await expect(heading(page, "การ์ดที่ลบ")).toBeFocused();
  await expect(page.getByRole("main").getByRole("listitem")).toContainText("ทำเมนู");
  await expectUsable(page);
  await button(page, "กู้คืน CAFE-1").click();
  await expect(page.getByRole("status")).toHaveText("กู้คืน CAFE-1 ไปช่องรอทำแล้ว");
  await expect(page.getByRole("status")).toBeFocused();
  await expect(page.getByText("ไม่มีการ์ดที่กู้คืนได้")).toBeVisible();
  await expectUsable(page);
  await page.getByRole("link", { name: "กลับไปบอร์ด" }).click();
  await openCard(page, "ทำเมนู");
  await expect(subtask(page, "ข้อแรก")).toBeVisible();
});

test("รายการที่ลบเกิน 50 ใบกดดูเพิ่มได้ และเกิน 30 วันไม่แสดง (AC-14)", async ({ page, user }) => {
  await openNewBoard(user);
  const boardUrl = page.url();
  await seedCards(
    orgIdOf(page),
    "CAFE",
    Array.from({ length: 61 }, (_, index) => ({ title: `การ์ด ${index + 1}` })),
  );
  await queryE2eDatabase(
    `UPDATE cards SET deleted_at = now() - CASE number WHEN 61 THEN interval '31 days' ELSE interval '1 day' END
     WHERE org_id = $1`,
    [orgIdOf(page)],
  );
  await page.goto(`${boardUrl}/deleted`);
  const rows = page.getByRole("main").getByRole("listitem");
  await expect(rows).toHaveCount(50);
  await button(page, "ดูเพิ่ม").click();
  await expect(rows).toHaveCount(60);
  await expect(page.getByText("การ์ด 61")).toHaveCount(0);
  await expect(button(page, "ดูเพิ่ม")).toHaveCount(0);
});

test("ช่องเสร็จแสดง 50 ใบก่อน ดูเพิ่มจนครบ และอ่านใหม่แล้วยังเห็นเท่าเดิม (AC-17)", async ({ page, user }) => {
  await openNewBoard(user);
  await seedCards(
    orgIdOf(page),
    "CAFE",
    Array.from({ length: 120 }, (_, index) => ({ title: `เสร็จ ${index + 1}`, status: "done" })),
  );
  await page.reload();
  const cards = column(page, "เสร็จ").getByRole("listitem");
  await expect(heading(page, "เสร็จ 120")).toBeVisible();
  await expect(cards).toHaveCount(50);
  await expect(page.getByText("แสดง 50 จาก 120 ใบ")).toBeVisible();
  await expectUsable(page);
  await button(page, "ดูเพิ่ม").click();
  await expect(cards).toHaveCount(100);
  await returnToTab(page);
  await page.waitForLoadState("networkidle");
  await expect(cards).toHaveCount(100);
  await button(page, "ดูเพิ่ม").click();
  await expect(cards).toHaveCount(120);
  expect(new Set(await cards.allTextContents()).size).toBe(120);
  await expect(button(page, "ดูเพิ่ม")).toHaveCount(0);
  await expect(cards.nth(99).getByRole("link")).toBeFocused();
});

test("รายละเอียดเป็นข้อความล้วน กดได้เฉพาะลิงก์ https ที่แสดงที่อยู่จริง (AC-20)", async ({ page, user }) => {
  await openNewCard(user);
  await inPanel(page, "แก้ชื่อและรายละเอียด").click();
  await panel(page)
    .getByLabel("รายละเอียด")
    .fill(
      [
        `<img src=x onerror="window.hacked=1"><a href="https://evil.example">ธนาคาร</a>`,
        "ดู (https://example.com/a?b=1). และ http://plain.example javascript:alert(1)",
        "https://exаmple.com/x https://bank.example@evil.example/login https://",
      ].join("\n"),
    );
  await inPanel(page, "บันทึก").click();
  await expect(status(page)).toHaveText("บันทึกแล้ว");
  const detail = panel(page).locator(".card-detail");
  await expect(detail).toContainText('<img src=x onerror="window.hacked=1">');
  await expect(detail.locator("img")).toHaveCount(0);
  const links = detail.getByRole("link");
  await expect(links).toHaveText([
    "https://evil.example",
    "https://example.com/a?b=1",
    "https://xn--exmple-4nf.com/x",
  ]);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(await link.getAttribute("href")).toMatch(/^https:/);
  }
  expect(await page.evaluate("window.hacked")).toBeUndefined();
});

test("ทำทุกอย่างในแผงด้วยคีย์บอร์ดอย่างเดียว (AC-21)", async ({ page, user }) => {
  await openNewBoard(user);
  await addCard(page, "ทำเมนู");
  await cardLink(page, "ทำเมนู").focus();
  await page.keyboard.press("Enter");
  await expect(inPanel(page, "ย้ายไป")).toBeVisible();
  await expect(inPanel(page, "ปิด")).toBeFocused();

  await tabTo(page, "ย้ายไป");
  await page.keyboard.press("Enter");
  // Escape ปิดเฉพาะเมนู แผงยังอยู่
  await page.keyboard.press("Escape");
  await expect(inPanel(page, "กำลังทำ")).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Enter");
  await tabTo(page, "กำลังทำ");
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText("ย้ายไปกำลังทำแล้ว");

  await tabTo(page, "แก้ชื่อและรายละเอียด");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("ทำเมนูใหม่");
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText("บันทึกแล้ว");

  await tabTo(page, "เพิ่มงานย่อย บรรทัดละข้อ");
  await page.keyboard.type("ข้อแรก");
  await tabTo(page, "เพิ่มงานย่อย");
  await page.keyboard.press("Enter");
  await expect(subtask(page, "ข้อแรก")).toBeVisible();
  await subtask(page, "ข้อแรก").focus();
  await page.keyboard.press("Space");
  await expect(status(page)).toHaveText("ย้ายไปรอตรวจแล้ว");
  await tabTo(page, "ลบการ์ด");
  await page.keyboard.press("Enter");
  await tabTo(page, "ลบการ์ด");
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeHidden();
  await expect(page.getByRole("status")).toHaveText("ลบ CAFE-1 แล้ว");
});

test("เปลี่ยนบัญชีจากหน้าต่างอื่น คำสั่งในแผงไม่ถูกส่งในชื่อของอีกคน", async ({ browser, page, user }) => {
  await openNewCard(user);
  const member = await addMember(browser, page);
  const theirs = await member.page.context().cookies("http://localhost:3100");
  const posted: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") posted.push(request.url());
  });
  await page.context().addCookies(theirs);
  await moveTo(page, "กำลังทำ");
  await expect(page.getByRole("button", { name: "บัญชี มานี", includeHidden: true })).toBeAttached();
  expect(posted).toEqual([]);
});

test("ถูกเอาออกจากองค์กรระหว่างเปิดแผง ข้อมูลการ์ดหายจากจอ", async ({ browser, page, user }) => {
  await openNewCard(user, "ความลับของทีม");
  const member = await addMember(browser, page);
  await member.page.goto(page.url());
  await expect(inPanel(member.page, "ย้ายไป")).toBeVisible();
  await removeMembers(orgIdOf(page));
  await moveTo(member.page, "กำลังทำ");
  await expect(panel(member.page)).toBeHidden();
  await expect(member.page.getByText("ความลับของทีม")).toHaveCount(0);
});

test("กดย้อนระหว่างกำลังลบ ยังอยู่ที่บอร์ดและการ์ดหายไป (AC-14)", async ({ page, user }) => {
  await openNewCard(user);
  const boardUrl = page.url().replace("/c/1", "");
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/actions/delete_card", async (route) => {
    await held;
    await route.continue();
  });
  await inPanel(page, "ลบการ์ด").click();
  const confirm = page.getByRole("dialog", { name: "ลบ CAFE-1 ใช่ไหม" });
  await confirm.getByRole("button", { name: "ลบการ์ด" }).click();
  await expect(confirm.getByRole("button", { name: "กำลังลบการ์ด" })).toBeVisible();
  await page.goBack();
  await expect(panel(page)).toBeHidden();
  release();
  await expect(page.getByRole("status")).toHaveText("ลบ CAFE-1 แล้ว");
  await expect(heading(page, "รอทำ 0")).toBeVisible();
  await expect(page).toHaveURL(boardUrl);
});

test("สั่งย้ายต่อกันก่อนคำตอบแรกมา ได้ผลตามที่กดทุกครั้ง (AC-9)", async ({ page, user }) => {
  await openNewBoard(user);
  for (const title of ["หนึ่ง", "สอง", "สาม"]) await addCard(page, title);
  await openCard(page, "สาม");
  await page.route("**/actions/move_cards", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  await moveTo(page, "เลื่อนขึ้น");
  await moveTo(page, "เลื่อนขึ้น");
  await expect(column(page, "รอทำ").getByRole("link")).toHaveText(["สาม", "หนึ่ง", "สอง"]);
  // ย้ายช่องแล้วจัดลำดับทันที การ์ดต้องไม่ย้อนกลับช่องเดิม
  await moveTo(page, "กำลังทำ");
  await moveTo(page, "ท้ายช่อง");
  await expect(status(page)).toContainText("การ์ดอยู่ตำแหน่งนั้นแล้ว");
  await expect(panel(page).getByText("สถานะ กำลังทำ")).toBeVisible();
});

test("ลำดับเปลี่ยนไประหว่างสั่งเลื่อน บอกให้เลือกใหม่ (AC-9)", async ({ page, user }) => {
  await openNewBoard(user);
  for (const title of ["หนึ่ง", "สอง"]) await addCard(page, title);
  await openCard(page, "สอง");
  await page.route("**/actions/move_cards", async (route) => {
    await queryE2eDatabase("UPDATE cards SET status = 'review' WHERE org_id = $1 AND number = 1", [
      orgIdOf(page),
    ]);
    await route.continue();
  });
  await moveTo(page, "เลื่อนขึ้น");
  await expect(panel(page).getByRole("alert")).toHaveText("ลำดับในช่องเพิ่งเปลี่ยนไป เลือกตำแหน่งใหม่อีกครั้ง");
});

test("งานย่อยที่พิมพ์ค้างไว้ ถามก่อนทิ้ง และยังคัดลอกได้เมื่อคนอื่นลบการ์ด (AC-3)", async ({ page, user }) => {
  await openNewCard(user);
  const text = page.getByLabel("เพิ่มงานย่อย บรรทัดละข้อ");
  await text.fill("พิมพ์ค้างไว้");
  await page.keyboard.press("Escape");
  await expect(panel(page).getByRole("alert")).toContainText("ยังไม่ได้บันทึกที่พิมพ์ไว้");
  await inPanel(page, "กลับไปแก้ต่อ").click();
  await expect(text).toBeFocused();

  // เพิ่มไปแล้ว คำถามเดิมต้องไม่โผล่ตอนพิมพ์ข้อใหม่
  await page.keyboard.press("Escape");
  await inPanel(page, "เพิ่มงานย่อย").click();
  await expect(text).toHaveValue("");
  await text.fill("ข้อใหม่");
  await expect(panel(page).getByRole("alert")).toHaveCount(0);

  // คนอื่นย้ายการ์ดไปเสร็จ เพิ่มไม่ได้แล้วแต่ข้อความยังอยู่
  await queryE2eDatabase("UPDATE cards SET status = 'done', done_at = now() WHERE org_id = $1", [
    orgIdOf(page),
  ]);
  await returnToTab(page);
  await expect(text).toHaveAttribute("readonly");
  await expect(text).toHaveValue("ข้อใหม่");
  await queryE2eDatabase("UPDATE cards SET status = 'todo', done_at = NULL WHERE org_id = $1", [
    orgIdOf(page),
  ]);
  await returnToTab(page);
  await expect(text).not.toHaveAttribute("readonly");
  await text.fill("พิมพ์ค้างไว้");
  await queryE2eDatabase("UPDATE cards SET deleted_at = now() WHERE org_id = $1", [orgIdOf(page)]);
  await inPanel(page, "เพิ่มงานย่อย").click();
  await expect(panel(page).getByRole("heading", { name: "ไม่พบการ์ดนี้" })).toBeVisible();
  await expect(text).toHaveValue("พิมพ์ค้างไว้");
  await expect(text).toHaveAttribute("readonly");
  await expectUsable(page);
});

test("งานทั่วไปติ๊กครบแล้วเสร็จทันที และ focus ยังอยู่ในแผง (AC-6)", async ({ page, user }) => {
  await openNewBoard(user);
  await seedCards(orgIdOf(page), "CAFE", [{ title: "ซื้อของ", type: "general" }]);
  await page.reload();
  await openCard(page, "ซื้อของ");
  await addSubtasks(page, "นม");
  await subtask(page, "นม").focus();
  await page.keyboard.press("Space");
  await expect(status(page)).toHaveText("ย้ายไปเสร็จแล้ว");
  await expect(panel(page).getByRole("heading", { name: "งานย่อย 1/1" })).toBeFocused();
});

for (const name of ["ลบการ์ด", "ย้าย", "กู้คืน"]) {
  test(`session หมดอายุแล้ว${name} ไปหน้าเข้าสู่ระบบและไม่เหลือข้อมูลการ์ด`, async ({ page, user }) => {
    await openNewCard(user, "ความลับของทีม");
    if (name === "กู้คืน") {
      await queryE2eDatabase("UPDATE cards SET deleted_at = now() WHERE org_id = $1", [
        orgIdOf(page),
      ]);
      await page.goto(page.url().replace("/c/1", "/deleted"));
      await expect(page.getByText("ความลับของทีม")).toBeVisible();
      await user.expireSession();
      await button(page, "กู้คืน CAFE-1").click();
    } else {
      if (name === "ลบการ์ด") await inPanel(page, "ลบการ์ด").click();
      await user.expireSession();
      if (name === "ย้าย") await moveTo(page, "กำลังทำ");
      else await page.getByRole("dialog", { name: /ใช่ไหม/ }).getByRole("button", { name }).click();
    }
    await expect(page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" })).toBeVisible();
    await expect(page.getByText("ความลับของทีม")).toHaveCount(0);
  });
}

test("อ่านการ์ดไม่สำเร็จ บอกเหตุผล แล้วหายเมื่ออ่านได้", async ({ page, user }) => {
  await openNewCard(user);
  await page.route("**/cards/1", (route) => route.abort(), { times: 1 });
  await returnToTab(page);
  await expect(panel(page).getByRole("alert")).toContainText("ลองใหม่");
  await returnToTab(page);
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
});
