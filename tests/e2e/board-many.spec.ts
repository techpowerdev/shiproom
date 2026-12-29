import type { Page } from "@playwright/test";
import { queryE2eDatabase, seedCards } from "../support/e2e-database.ts";
import {
  addMember,
  button,
  cardLink,
  column,
  heading,
  inPanel,
  openCard,
  openNewBoard,
  orgIdOf,
  panel,
  removeMembers,
} from "./board-steps.ts";
import { expect, expectUsable, routeOnce, test, type User } from "./fixtures.ts";

type Seed = Parameters<typeof seedCards>[2];

const board = (page: Page) => page.locator(".board");
const status = (page: Page) => board(page).getByRole("status");
const alert = (page: Page) => board(page).getByRole("alert");
const titles = (page: Page, name: string) => column(page, name).getByRole("link");
const bar = (page: Page) => page.getByRole("region", { name: "คำสั่งกับการ์ดที่เลือก" });
const pick = (page: Page, title: string) =>
  page.getByRole("checkbox", { name: title, exact: true });
const inBar = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true });

async function openBoardWith(user: User, cards: Seed): Promise<void> {
  await openNewBoard(user);
  await seedCards(orgIdOf(user.page), "CAFE", cards);
  await user.page.reload();
  await expect(heading(user.page, "ร้านกาแฟ")).toBeVisible();
}

const three: Seed = [{ title: "หนึ่ง" }, { title: "สอง" }, { title: "สาม" }];

async function centerOf(page: Page, title: string) {
  const box = await page.locator("li", { has: cardLink(page, title) }).boundingBox();
  if (!box) throw new Error(`ไม่เห็นการ์ด ${title}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, height: box.height };
}

/** กดค้างที่การ์ดแล้วลากไปจุดปลายทาง โดยยังไม่ปล่อย */
async function liftTo(page: Page, title: string, to: { x: number; y: number }): Promise<void> {
  const from = await centerOf(page, title);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.move(to.x, to.y, { steps: 5 });
}

test("ลากการ์ดด้วยเมาส์ จัดลำดับและย้ายช่องได้ ลำดับคงเดิมหลังโหลดใหม่ (AC-9, AC-10)", async ({ page, user }, {
  project,
}) => {
  await openBoardWith(user, [...three, { title: "กำลังทำอยู่", status: "in_progress" }]);
  const first = await centerOf(page, "หนึ่ง");
  await liftTo(page, "สาม", { x: first.x, y: first.y - 10 });
  await expect(page.locator(".board-ghost")).toBeVisible();
  await page.mouse.up();
  await expect(status(page)).toHaveText("เปลี่ยนลำดับแล้ว");
  await expect(titles(page, "รอทำ")).toHaveText(["สาม", "หนึ่ง", "สอง"]);
  await expect(panel(page)).toHaveCount(0);

  if (project.name === "desktop") {
    const below = await centerOf(page, "กำลังทำอยู่");
    await liftTo(page, "หนึ่ง", { x: below.x, y: below.y + below.height });
    await page.mouse.up();
    await expect(status(page)).toHaveText("ย้ายไปกำลังทำแล้ว");
    await expect(titles(page, "กำลังทำ")).toHaveText(["กำลังทำอยู่", "หนึ่ง"]);
    await page.reload();
    await expect(titles(page, "กำลังทำ")).toHaveText(["กำลังทำอยู่", "หนึ่ง"]);
    await expect(titles(page, "รอทำ")).toHaveText(["สาม", "สอง"]);
  } else {
    await page.reload();
    await expect(titles(page, "รอทำ")).toHaveText(["สาม", "หนึ่ง", "สอง"]);
  }
  await expectUsable(page);
  await cardLink(page, "สอง").click();
  await expect(panel(page)).toBeVisible();
});

test("ลากหลายใบต่อกันก่อนเซิร์ฟเวอร์ตอบ ได้ลำดับตามที่เห็น (AC-10)", async ({ page, user }) => {
  await openBoardWith(user, three);
  await page.route("**/actions/move_cards", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  for (const expected of [
    ["สาม", "หนึ่ง", "สอง"],
    ["สอง", "สาม", "หนึ่ง"],
  ]) {
    const [last = "", top = ""] = [expected[0], await titles(page, "รอทำ").first().innerText()];
    const first = await centerOf(page, top);
    await liftTo(page, last, { x: first.x, y: first.y - 10 });
    await page.mouse.up();
    await expect(titles(page, "รอทำ")).toHaveText(expected);
  }
  await expect(status(page)).toHaveText("เปลี่ยนลำดับแล้ว");
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(titles(page, "รอทำ")).toHaveText(["สอง", "สาม", "หนึ่ง"]);
});

test("ลากไปช่องที่ผิดกติกาหรือเน็ตหลุด การ์ดกลับที่เดิมพร้อมเหตุผล (AC-9)", async ({ page, user }, {
  project,
}) => {
  test.skip(project.name === "phone", "จอเล็กเห็นทีละช่อง มีเทสต์ลากด้วยนิ้วแยก");
  await openBoardWith(user, three);
  const done = await column(page, "เสร็จ").boundingBox();
  const drop = { x: (done?.x ?? 0) + 50, y: (done?.y ?? 0) + 50 };
  await liftTo(page, "หนึ่ง", drop);
  await page.mouse.up();
  await expect(alert(page)).toContainText("CAFE-1");
  await expect(titles(page, "รอทำ")).toHaveText(["หนึ่ง", "สอง", "สาม"]);
  await expect(heading(page, "เสร็จ 0")).toBeVisible();
  await expectUsable(page);

  await routeOnce(page, "**/actions/move_cards", (route) => route.abort());
  const review = await column(page, "รอตรวจ").boundingBox();
  await liftTo(page, "หนึ่ง", { x: (review?.x ?? 0) + 50, y: drop.y });
  await page.mouse.up();
  await expect(alert(page)).toContainText("ลองใหม่");
  await expect(titles(page, "รอทำ")).toHaveText(["หนึ่ง", "สอง", "สาม"]);
});

test("ยกเลิกการลากด้วย Escape หรือวางที่เดิม ไม่มีคำสั่งและไม่เปิดการ์ด", async ({ page, user }) => {
  await openBoardWith(user, three);
  const posted: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") posted.push(request.url());
  });
  const first = await centerOf(page, "หนึ่ง");
  await liftTo(page, "สอง", { x: first.x, y: first.y - 10 });
  await page.keyboard.press("Escape");
  await expect(page.locator(".board-ghost")).toHaveCount(0);
  await page.mouse.up();
  const second = await centerOf(page, "สอง");
  await liftTo(page, "สอง", { x: second.x + 5, y: second.y });
  await page.mouse.up();
  await expect(page.locator(".board-ghost")).toHaveCount(0);
  await expect(panel(page)).toHaveCount(0);
  expect(posted).toEqual([]);
  await openCard(page, "สอง");
});

test("บนจอสัมผัสต้องแตะค้างก่อนลาก ปัดเร็วๆ คือเลื่อนจอ (AC-10, AC-21)", async ({ browserName, page, user }, {
  project,
}) => {
  test.skip(browserName !== "chromium" || project.name !== "phone", "ส่งการแตะจริงได้เฉพาะ Chromium");
  await openBoardWith(user, three);
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
    session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
  const swiped = await centerOf(page, "สาม");

  await touch("touchStart", swiped.x, swiped.y);
  await touch("touchMove", swiped.x, swiped.y - 60);
  await page.waitForTimeout(500);
  await expect(page.locator(".board-ghost")).toHaveCount(0);
  await touch("touchEnd");
  await expect(titles(page, "รอทำ")).toHaveText(["หนึ่ง", "สอง", "สาม"]);

  // การปัดเลื่อนจอไปแล้ว จึงวัดตำแหน่งใหม่
  const third = await centerOf(page, "สาม");
  const first = await centerOf(page, "หนึ่ง");
  await touch("touchStart", third.x, third.y);
  await expect(page.locator(".board-ghost")).toBeVisible();
  for (let step = 1; step <= 5; step++) {
    await touch("touchMove", third.x, third.y + ((first.y - 15 - third.y) * step) / 5);
  }
  await touch("touchEnd");
  await expect(titles(page, "รอทำ")).toHaveText(["สาม", "หนึ่ง", "สอง"]);
  await expect(panel(page)).toHaveCount(0);

  // ลากไปขอบขวาแล้วค้าง บอร์ดเลื่อนไปช่องถัดไปเอง
  const top = await centerOf(page, "สาม");
  await touch("touchStart", top.x, top.y);
  await expect(page.locator(".board-ghost")).toBeVisible();
  await touch("touchMove", 350, top.y);
  await expect
    .poll(async () => (await column(page, "กำลังทำ").boundingBox())?.x, { intervals: [20] })
    .toBeLessThan(150);
  await touch("touchMove", 180, top.y);
  await touch("touchEnd");
  await expect(status(page)).toHaveText(/^ย้ายไป/);
  await expect(titles(page, "รอทำ")).toHaveText(["หนึ่ง", "สอง"]);
});

test("แตะค้างที่ริมการ์ดใกล้ขอบจอแล้วปล่อย การ์ดไม่ย้ายช่องเองและไม่เปิด (AC-10)", async ({
  browserName,
  page,
  user,
}, { project }) => {
  test.skip(browserName !== "chromium" || project.name !== "phone", "ส่งการแตะจริงได้เฉพาะ Chromium");
  await openBoardWith(user, [{ title: "อีกใบ" }, { title: "กำลังทำอยู่", status: "in_progress" }]);
  const xOf = async () => (await column(page, "กำลังทำ").boundingBox())?.x ?? 0;
  await button(page, "กำลังทำ 1").click();
  await expect.poll(xOf).toBe(16);
  const { y } = await centerOf(page, "กำลังทำอยู่");
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 31, y }],
  });
  await expect(page.locator(".board-ghost")).toBeVisible();
  await page.waitForTimeout(400);
  expect(await xOf()).toBe(16);
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(400);
  await expect(panel(page)).toHaveCount(0);
  await expect(titles(page, "กำลังทำ")).toHaveText(["กำลังทำอยู่"]);
});

test("เลือกหลายใบด้วยคีย์บอร์ด แล้วย้ายและมอบหมายพร้อมกัน (AC-11, AC-12, AC-21)", async ({
  browser,
  page,
  user,
}) => {
  await openBoardWith(user, three);
  await addMember(browser, page);
  await page.reload();
  const select = button(page, "เลือก");
  await select.focus();
  await page.keyboard.press("Enter");
  await expect(select).toHaveAttribute("aria-pressed", "true");
  await expect(bar(page)).toContainText("เลือก 0 ใบ");
  await expect(inBar(page, "ย้ายไป การ์ดที่เลือก")).toHaveCount(0);
  for (const title of ["สาม", "หนึ่ง"]) {
    await pick(page, title).focus();
    await page.keyboard.press("Space");
  }
  await expect(bar(page)).toContainText("เลือก 2 ใบ");
  await expectUsable(page);
  await inBar(page, "ย้ายไป การ์ดที่เลือก").focus();
  await page.keyboard.press("Enter");
  await expectUsable(page);
  await inBar(page, "กำลังทำ").focus();
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText("ย้าย 2 ใบไปกำลังทำแล้ว");
  await expect(select).toBeFocused();
  await expect(bar(page)).toHaveCount(0);
  // เรียงตามลำดับบนบอร์ด ไม่ใช่ลำดับที่กดเลือก
  await expect(titles(page, "กำลังทำ")).toHaveText(["หนึ่ง", "สาม"]);

  await select.click();
  await pick(page, "หนึ่ง").check();
  await pick(page, "สอง").check();
  await inBar(page, "มอบหมาย การ์ดที่เลือก").click();
  await inBar(page, "มานี").click();
  await expect(status(page)).toHaveText("มอบหมาย 2 ใบให้ มานี แล้ว");
  await expect(board(page).getByText("ผู้รับผิดชอบ มานี")).toHaveCount(2);
  await select.click();
  await pick(page, "หนึ่ง").check();
  await inBar(page, "มอบหมาย การ์ดที่เลือก").click();
  await inBar(page, "ไม่มีผู้รับผิดชอบ").click();
  await expect(status(page)).toHaveText("เอาผู้รับผิดชอบออกจาก 1 ใบแล้ว");
  await expect(board(page).getByText("ผู้รับผิดชอบ มานี")).toHaveCount(1);
});

test("ใบหนึ่งผิดกติกาหรือถูกลบ ไม่มีใบไหนย้าย และบอกรหัสใบที่ผิด (AC-11)", async ({ page, user }) => {
  await openBoardWith(user, [{ title: "งานทั่วไป", type: "general" }, { title: "งานสร้าง" }]);
  await button(page, "เลือก").click();
  await pick(page, "งานทั่วไป").check();
  await pick(page, "งานสร้าง").check();
  await inBar(page, "ย้ายไป การ์ดที่เลือก").click();
  await inBar(page, "เสร็จ").click();
  await expect(alert(page)).toContainText("CAFE-2");
  await expect(heading(page, "รอทำ 2")).toBeVisible();
  // เลือกไว้เหมือนเดิม จึงแก้แล้วสั่งใหม่ได้
  await expect(bar(page)).toBeFocused();
  await expect(bar(page)).toContainText("เลือก 2 ใบ");
  await expectUsable(page);

  await queryE2eDatabase("UPDATE cards SET deleted_at = now() WHERE org_id = $1 AND number = 2", [
    orgIdOf(page),
  ]);
  await inBar(page, "ย้ายไป การ์ดที่เลือก").click();
  await inBar(page, "กำลังทำ").click();
  await expect(alert(page)).toContainText("ไม่พบ CAFE-2");
  await expect(bar(page)).toContainText("เลือก 1 ใบ");
  await expect(heading(page, "รอทำ 1")).toBeVisible();
});

test("เลือกเกิน 200 ใบ บอกเพดานและสั่งไม่ได้ (AC-11)", async ({ page, user }) => {
  await openBoardWith(
    user,
    Array.from({ length: 201 }, (_, index) => ({ title: `การ์ด ${index + 1}` })),
  );
  await button(page, "เลือก").click();
  await page.evaluate(
    "document.querySelectorAll('.board-pick input').forEach((box) => box.click())",
  );
  await expect(bar(page)).toContainText("เลือก 201 ใบ สั่งได้ครั้งละไม่เกิน 200 ใบ");
  await expect(inBar(page, "ย้ายไป การ์ดที่เลือก")).toHaveCount(0);
  await pick(page, "การ์ด 201").uncheck();
  await inBar(page, "ย้ายไป การ์ดที่เลือก").click();
  await inBar(page, "รอตรวจ").click();
  await expect(status(page)).toHaveText("ย้าย 200 ใบไปรอตรวจแล้ว");
  await expect(heading(page, "รอตรวจ 200")).toBeVisible();
});

test("ค้นหาและกรอง เห็นเฉพาะใบที่ตรง เปิดแล้วปิดการ์ดตัวกรองคงเดิม (AC-1, AC-16)", async ({
  browser,
  page,
  user,
}) => {
  await openBoardWith(user, [
    { title: "ทำเมนู" },
    { title: "แก้ Menu ภาษาอังกฤษ", status: "review" },
    { title: "ทำตะกร้า" },
  ]);
  await addMember(browser, page);
  await page.reload();
  await openCard(page, "ทำตะกร้า");
  await page.getByLabel("ผู้รับผิดชอบ", { exact: true }).selectOption("มานี");
  await expect(panel(page).getByRole("status")).toContainText("มานี");
  await inPanel(page, "ปิด").click();

  const search = page.getByRole("searchbox", { name: "ค้นหาการ์ด" });
  const who = page.getByLabel("กรองตามผู้รับผิดชอบ");
  const shown = board(page).getByRole("listitem").getByRole("link");
  await search.fill("ทำ");
  await expect(shown).toHaveText(["ทำเมนู", "ทำตะกร้า"]);
  await expect(heading(page, "รอทำ 2")).toBeVisible();
  await search.fill(" menu ");
  await expect(shown).toHaveText(["แก้ Menu ภาษาอังกฤษ"]);
  await search.fill("cafe-1");
  await expect(shown).toHaveText(["ทำเมนู"]);
  await expectUsable(page);

  await openCard(page, "ทำเมนู");
  await inPanel(page, "ปิด").click();
  await expect(search).toHaveValue("cafe-1");
  await expect(cardLink(page, "ทำเมนู")).toBeFocused();

  await search.fill("");
  await who.selectOption("มานี");
  await expect(shown).toHaveText(["ทำตะกร้า"]);
  // เอาออกแล้วการ์ดไม่ตรงตัวกรอง focus จึงไปที่หัวข้อบอร์ด
  await openCard(page, "ทำตะกร้า");
  await page.getByLabel("ผู้รับผิดชอบ", { exact: true }).selectOption("");
  await expect(panel(page).getByRole("status")).toHaveText("เอาผู้รับผิดชอบออกแล้ว");
  await expect(page.getByText("ไม่พบการ์ดที่ตรงกับที่ค้นหา")).toBeAttached();
  await inPanel(page, "ปิด").click();
  await expect(heading(page, "ร้านกาแฟ")).toBeFocused();
  await expectUsable(page);
  await button(page, "ล้างตัวกรอง").click();
  await expect(shown).toHaveCount(3);
  await who.selectOption("ไม่มีผู้รับผิดชอบ");
  await expect(shown).toHaveCount(3);
});

test("ค้นตอนที่ช่องเสร็จยังแสดงไม่ครบ บอกจำนวนที่ยังไม่ได้ค้น และกดดูเพิ่มได้ (AC-16)", async ({ page, user }) => {
  await openBoardWith(
    user,
    Array.from({ length: 60 }, (_, index) => ({ title: `เสร็จ ${index + 1}`, status: "done" })),
  );
  await page.getByRole("searchbox").fill("cafe-1");
  await expect(page.getByText("ยังไม่ได้ค้นอีก 10 ใบที่เสร็จก่อนหน้านี้")).toBeVisible();
  await expect(page.getByText("ไม่พบการ์ดที่ตรงกับที่ค้นหา")).toBeVisible();
  await button(page, "ดูเพิ่ม").click();
  await expect(titles(page, "เสร็จ")).toHaveText(["เสร็จ 1"]);
  await expect(page.getByText("ยังไม่ได้ค้นอีก")).toHaveCount(0);
});

test("ใบที่เลือกไว้แต่ถูกกรองออก ไม่โดนสั่งไปด้วย (AC-11, AC-16)", async ({ page, user }) => {
  await openBoardWith(user, three);
  await button(page, "เลือก").click();
  for (const title of ["หนึ่ง", "สอง"]) await pick(page, title).check();
  await page.getByRole("searchbox").fill("สอง");
  await expect(bar(page)).toContainText("เลือก 1 ใบ");
  await inBar(page, "ย้ายไป การ์ดที่เลือก").click();
  await inBar(page, "กำลังทำ").click();
  await expect(status(page)).toHaveText("ย้าย 1 ใบไปกำลังทำแล้ว");
  await page.getByRole("searchbox").fill("");
  await expect(titles(page, "รอทำ")).toHaveText(["หนึ่ง", "สาม"]);
});

test("ถูกเอาออกหรือ session หมดอายุระหว่างเลือก ไม่เหลือข้อมูลบนจอ", async ({ browser, page, user }) => {
  await openBoardWith(user, three);
  const member = await addMember(browser, page);
  for (const tab of [member.page, page]) {
    await tab.goto(page.url());
    await button(tab, "เลือก").click();
    await pick(tab, "หนึ่ง").check();
    if (tab === page) await user.expireSession();
    else await removeMembers(orgIdOf(page));
    await inBar(tab, "ย้ายไป การ์ดที่เลือก").click();
    await inBar(tab, "กำลังทำ").click();
    await expect(tab.getByText("หนึ่ง", { exact: true })).toHaveCount(0);
    await expect(board(tab)).toHaveCount(0);
  }
  await expect(page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" })).toBeVisible();
});

test("ลากตอนกรองอยู่ แทรกก่อนใบที่เห็น และใบที่ซ่อนยังอยู่ลำดับเดิม (AC-10, AC-16)", async ({ page, user }) => {
  await openBoardWith(user, [
    { title: "ก 1" },
    { title: "ซ่อน" },
    { title: "ก 2" },
    { title: "ก 3" },
  ]);
  await page.getByRole("searchbox").fill("ก ");
  const second = await centerOf(page, "ก 2");
  await liftTo(page, "ก 3", { x: second.x, y: second.y - 10 });
  await page.mouse.up();
  await expect(status(page)).toHaveText("เปลี่ยนลำดับแล้ว");
  await page.getByRole("searchbox").fill("");
  await expect(titles(page, "รอทำ")).toHaveText(["ก 1", "ซ่อน", "ก 3", "ก 2"]);
});

test("ผิดกติกาหลายใบ บอกรหัสครบทุกใบ (AC-11)", async ({ page, user }) => {
  await openBoardWith(user, three);
  await button(page, "เลือก").click();
  for (const title of ["หนึ่ง", "สาม"]) await pick(page, title).check();
  await inBar(page, "ย้ายไป การ์ดที่เลือก").click();
  await inBar(page, "เสร็จ").click();
  await expect(alert(page)).toContainText("ใบที่ทำไม่ได้ทั้งหมด: CAFE-1, CAFE-3");
});

test("เปลี่ยนบัญชีระหว่างที่คำสั่งรอคิว คำสั่งที่เหลือไม่ถูกส่งในชื่อของอีกคน", async ({ browser, page, user }) => {
  await openBoardWith(user, three);
  const member = await addMember(browser, page);
  const theirs = await member.page.context().cookies("http://localhost:3100");
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let sent = 0;
  await page.route("**/actions/move_cards", async (route) => {
    sent++;
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  for (const [title, top] of [
    ["สาม", "หนึ่ง"],
    ["สอง", "สาม"],
  ] as const) {
    const first = await centerOf(page, top);
    await liftTo(page, title, { x: first.x, y: first.y - 10 });
    await page.mouse.up();
    await expect(titles(page, "รอทำ").first()).toHaveText(title);
  }
  await page.context().addCookies(theirs);
  release();
  await expect(page.getByRole("button", { name: "บัญชี มานี" })).toBeVisible();
  await expect(titles(page, "รอทำ")).toHaveText(["สาม", "หนึ่ง", "สอง"]);
  expect(sent).toBe(1);
});

test("บอร์ดอ่านใหม่ช้าหลังย้าย การ์ดและจำนวนไม่เด้งกลับ (AC-10, AC-17)", async ({ page, user }, {
  project,
}) => {
  test.skip(project.name === "phone", "จอเล็กเห็นทีละช่อง");
  await openBoardWith(user, [{ title: "ซื้อของ", type: "general" }]);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/projects/*", async (route) => {
    await held;
    await route.continue();
  });
  const done = await column(page, "เสร็จ").boundingBox();
  await liftTo(page, "ซื้อของ", { x: (done?.x ?? 0) + 50, y: (done?.y ?? 0) + 50 });
  await page.mouse.up();
  await expect(status(page)).toHaveText("ย้ายไปเสร็จแล้ว");
  await expect(titles(page, "เสร็จ")).toHaveText(["ซื้อของ"]);
  await expect(heading(page, "เสร็จ 1")).toBeVisible();
  await expect(heading(page, "รอทำ 0")).toBeVisible();
  const reread = page.waitForResponse("**/projects/*");
  release();
  await reread;
  await page.waitForTimeout(200);
  await expect(heading(page, "เสร็จ 1")).toBeVisible();
  await expect(heading(page, "รอทำ 0")).toBeVisible();
});

test("ลากใบเดิมไปแล้วกลับก่อนเซิร์ฟเวอร์ตอบ บอกผลตามที่ย้ายจริง (AC-10)", async ({ page, user }, {
  project,
}) => {
  test.skip(project.name === "phone", "จอเล็กเห็นทีละช่อง");
  await openBoardWith(user, [{ title: "หนึ่ง" }]);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/actions/move_cards", async (route) => {
    await held;
    await route.continue();
  });
  for (const name of ["กำลังทำ", "รอทำ"]) {
    const box = await column(page, name).boundingBox();
    await liftTo(page, "หนึ่ง", { x: (box?.x ?? 0) + 50, y: (box?.y ?? 0) + 50 });
    await page.mouse.up();
    await expect(titles(page, name)).toHaveText(["หนึ่ง"]);
  }
  release();
  await expect(status(page)).toHaveText("ย้ายไปรอทำแล้ว");
  await expect(titles(page, "รอทำ")).toHaveText(["หนึ่ง"]);
});

test("คนอื่นย้ายการ์ดระหว่างที่ลากอยู่ บอกผลตามช่องล่าสุด (AC-10)", async ({ page, user }, { project }) => {
  test.skip(project.name === "phone", "จอเล็กเห็นทีละช่อง");
  await openBoardWith(user, [{ title: "หนึ่ง" }, { title: "สอง", status: "in_progress" }]);
  const other = await centerOf(page, "สอง");
  await liftTo(page, "หนึ่ง", { x: other.x, y: other.y + other.height * 2 });
  await queryE2eDatabase("UPDATE cards SET status = 'in_progress' WHERE org_id = $1", [
    orgIdOf(page),
  ]);
  await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
  await expect(heading(page, "กำลังทำ 2")).toBeVisible();
  await page.mouse.up();
  await expect(status(page)).toHaveText("เปลี่ยนลำดับแล้ว");
  await expect(titles(page, "กำลังทำ")).toHaveText(["สอง", "หนึ่ง"]);
});

test("เมาส์ปล่อยไปแล้วแต่หน้าเว็บไม่รู้ การ์ดไม่ลอยตามเมาส์และไม่ย้าย", async ({ page, user }) => {
  await openBoardWith(user, three);
  const first = await centerOf(page, "หนึ่ง");
  await liftTo(page, "สาม", { x: first.x, y: first.y - 10 });
  await expect(page.locator(".board-ghost")).toBeVisible();
  await page.evaluate(
    "document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 0 }))",
  );
  await expect(page.locator(".board-ghost")).toHaveCount(0);
  await page.mouse.up();
  await expect(titles(page, "รอทำ")).toHaveText(["หนึ่ง", "สอง", "สาม"]);
});

test("ไปพิมพ์ค้นหาระหว่างรอคำสั่ง focus ไม่ถูกแย่ง และเปลี่ยนใบที่เลือกไม่ได้", async ({ page, user }) => {
  await openBoardWith(user, three);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/actions/move_cards", async (route) => {
    await held;
    await route.continue();
  });
  await button(page, "เลือก").click();
  await pick(page, "หนึ่ง").check();
  await inBar(page, "ย้ายไป การ์ดที่เลือก").click();
  await inBar(page, "กำลังทำ").click();
  await expect(bar(page)).toContainText("กำลังทำ");
  await expect(pick(page, "สอง")).toBeDisabled();
  const search = page.getByRole("searchbox");
  await search.fill("ส");
  release();
  await expect(status(page)).toHaveText("ย้าย 1 ใบไปกำลังทำแล้ว");
  await expect(bar(page)).toHaveCount(0);
  await expect(search).toBeFocused();
});
