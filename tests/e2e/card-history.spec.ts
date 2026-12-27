import type { Page } from "@playwright/test";
import { queryE2eDatabase } from "../support/e2e-database.ts";
import {
  addCard,
  addMember,
  button,
  heading,
  inPanel,
  openCard,
  openNewBoard,
  orgIdOf,
  panel,
  returnToTab,
} from "./board-steps.ts";
import { expect, expectUsable, routeOnce, test, type User } from "./fixtures.ts";

const EVENTS_URL = /\/cards\/\d+\/events/;
const items = (page: Page) => panel(page).locator(".history > li");
const toggle = (page: Page) => inPanel(page, "ประวัติ");

async function openHistory(user: User, title = "ทำเมนู"): Promise<void> {
  await openNewBoard(user);
  await addCard(user.page, title);
  await openCard(user.page, title);
  await toggle(user.page).click();
  await expect(items(user.page)).toHaveCount(1);
}

type Seed = { title?: string; name?: string; kind?: string; action?: string; count?: number };
/** เพิ่มประวัติของการ์ดเลข 1 ตรงๆ รวมถึงของ agent ซึ่งยังทำผ่านหน้าจอไม่ได้ */
const seedEvents = (page: Page, seed: Seed = {}) => {
  const { title = "ข้อ", name = "มานี", kind = "user", action = "subtask_ticked", count = 1 } = seed;
  return queryE2eDatabase(
    `INSERT INTO events (org_id, project_id, card_id, actor_kind, actor_id, actor_name, action, detail)
     SELECT org_id, project_id, id, $2, gen_random_uuid(), $3, $4,
       jsonb_build_object('title', $5::text || ' ' || n)
     FROM cards, generate_series(1, $6::integer) n WHERE org_id = $1 AND number = 1`,
    [orgIdOf(page), kind, name, action, title, count],
  );
};

test("ประวัติปิดอยู่และไม่อ่านจนกว่าจะกด แล้วคำสั่งใหม่ขึ้นเอง (AC-1, AC-2, AC-4)", async ({ page, user }) => {
  let reads = 0;
  page.on("request", (request) => {
    if (EVENTS_URL.test(request.url())) reads++;
  });
  await openNewBoard(user);
  await addCard(page, "ทำเมนู");
  await openCard(page, "ทำเมนู");
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
  expect(reads).toBe(0);

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
  await expect(items(page)).toHaveCount(1);
  await expect(items(page).first()).toContainText("สมหญิง ใจดี");
  await expect(items(page).first()).toContainText('สร้างการ์ด "ทำเมนู"');

  const lines = Array.from({ length: 7 }, (_, index) => `ข้อ ${index + 1}`);
  await page.getByLabel("เพิ่มงานย่อย บรรทัดละข้อ").fill(lines.join("\n"));
  await inPanel(page, "เพิ่มงานย่อย").click();
  await expect(items(page).first()).toContainText("เพิ่มงานย่อย 7 ข้อ");
  await expect(items(page).first().getByText("ข้อ 5", { exact: true })).toBeVisible();
  await expect(items(page).first().getByText("ข้อ 6", { exact: true })).toBeHidden();
  await items(page).first().getByText("ดูอีก 2 ข้อ").click();
  await expect(items(page).first().getByText("ข้อ 7", { exact: true })).toBeVisible();

  // ติ๊กข้อแรกแล้วการ์ดย้ายเอง จึงเป็นสองรายการ
  await panel(page).getByRole("checkbox", { name: "ข้อ 1", exact: true }).check();
  await expect(items(page)).toHaveCount(4);
  await expect(items(page).nth(0)).toContainText("การ์ดย้ายจากรอทำไปกำลังทำเอง เพราะติ๊กงานย่อย");
  await expect(items(page).nth(1)).toContainText('ติ๊กงานย่อย "ข้อ 1"');
  await expectUsable(page);

  await inPanel(page, "ปิด").click();
  await openCard(page, "ทำเมนู");
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
});

test("คำสั่งสำเร็จแต่อ่านบอร์ดใหม่ไม่ได้ ประวัติยังมีรายการใหม่ (AC-4)", async ({ page, user }) => {
  await openHistory(user);
  await page.route(/\/projects\/[^/]+$/, (route) => route.abort());
  await panel(page).getByLabel("ผู้รับผิดชอบ").selectOption({ index: 1 });
  await expect(items(page)).toHaveCount(2);
  await expect(items(page).first()).toContainText("มอบหมายให้ สมหญิง ใจดี");
});

test("ดูเพิ่มด้วยคีย์บอร์ดจนครบ และมีรายการใหม่เกินหนึ่งหน้าแล้วเริ่มใหม่ (AC-3, AC-4, AC-14)", async ({
  page,
  user,
}) => {
  await openHistory(user);
  await seedEvents(page, { count: 24 });
  await toggle(page).click();
  await toggle(page).click();
  await expect(items(page)).toHaveCount(20);
  await expectUsable(page);

  await inPanel(page, "ดูเพิ่ม").focus();
  await page.keyboard.press("Enter");
  await expect(items(page)).toHaveCount(25);
  await expect(items(page).nth(20)).toBeFocused();
  await expect(items(page).last()).toContainText("สร้างการ์ด");
  await expect(inPanel(page, "ดูเพิ่ม")).toBeHidden();

  // กลับมาที่แท็บหลังมีรายการใหม่ไม่กี่รายการ ของเดิมยังอยู่
  await seedEvents(page, { title: "ใหม่", count: 2 });
  await returnToTab(page);
  await expect(items(page)).toHaveCount(27);
  await expect(inPanel(page, "ดูเพิ่ม")).toBeHidden();

  await seedEvents(page, { title: "ชุดใหญ่", count: 30 });
  await returnToTab(page);
  await expect(items(page)).toHaveCount(20);
  await inPanel(page, "ดูเพิ่ม").click();
  await expect(items(page)).toHaveCount(40);
  await inPanel(page, "ดูเพิ่ม").click();
  await expect(items(page)).toHaveCount(57);
});

test("HTML เป็นข้อความล้วน ข้อความขวาไปซ้ายไม่สลับส่วนอื่น และ agent มีป้าย (AC-10, AC-11, AC-12)", async ({
  page,
  user,
}) => {
  const html = "<img src=x onerror=alert(1)>";
  await openHistory(user, html);
  await expect(items(page).first()).toContainText(`สร้างการ์ด "${html}"`);
  await expect(panel(page).locator("img")).toHaveCount(0);

  await seedEvents(page, { name: "Agent", title: "שלום" });
  await seedEvents(page, { name: "Claude", kind: "agent" });
  await seedEvents(page, { name: "<b>มานี</b>", action: "card_teleported" });
  await toggle(page).click();
  await toggle(page).click();
  await expect(items(page)).toHaveCount(4);
  const unknown = items(page).nth(0);
  const agent = items(page).nth(1);
  const person = items(page).nth(2);
  await expect(unknown).toContainText("<b>มานี</b>");
  await expect(unknown).toContainText("มีการเปลี่ยนแปลงที่หน้านี้ยังแสดงไม่ได้");
  await expect(agent.locator(".history-agent")).toHaveText("Agent");
  await expect(person.locator(".history-agent")).toHaveCount(0);
  await expect(person.locator("bdi", { hasText: "שלום" })).toHaveCount(1);
  await expectUsable(page);
});

test.describe("เครื่องที่ตั้งเขตเวลาอื่น", () => {
  test.use({ timezoneId: "America/Los_Angeles" });
  test("แสดงเวลาตามเขตเวลาขององค์กร (AC-6)", async ({ page, user }) => {
    await openHistory(user);
    const [event] = (await queryE2eDatabase(
      `UPDATE events SET at = '2026-12-27T20:30:00Z' WHERE org_id = $1 RETURNING id`,
      [orgIdOf(page)],
    )) as { id: string }[];
    expect(event).toBeDefined();
    await toggle(page).click();
    await toggle(page).click();
    // ตีสามครึ่งของวันถัดไปในกรุงเทพ
    await expect(items(page).first().locator("time")).toHaveText(/28 ธ\.ค\. 2569.*03:30/);
  });
});

test("อ่านประวัติไม่สำเร็จแล้วลองใหม่ได้ ข้อความที่พิมพ์ค้างไม่หาย (AC-13)", async ({ page, user }) => {
  await openHistory(user);
  await seedEvents(page, { count: 24 });
  await page.getByLabel("เพิ่มงานย่อย บรรทัดละข้อ").fill("พิมพ์ค้าง");
  await routeOnce(page, "**/cards/*/events*", (route) => route.abort());
  await toggle(page).click();
  await toggle(page).click();
  await expect(panel(page).getByText(/^อ่านประวัติไม่สำเร็จ/)).toBeVisible();
  await expectUsable(page);
  await inPanel(page, "ลองใหม่").click();
  await expect(items(page)).toHaveCount(20);
  await expect(items(page).first()).toBeFocused();

  await routeOnce(page, "**/cards/*/events*", (route) => route.abort());
  await inPanel(page, "ดูเพิ่ม").click();
  await expect(panel(page).getByText(/^อ่านประวัติไม่สำเร็จ/)).toBeVisible();
  await expect(items(page)).toHaveCount(20);
  await inPanel(page, "ลองใหม่").click();
  await expect(items(page)).toHaveCount(25);
  await expect(panel(page).getByText(/^อ่านประวัติไม่สำเร็จ/)).toBeHidden();
  await expect(page.getByLabel("เพิ่มงานย่อย บรรทัดละข้อ")).toHaveValue("พิมพ์ค้าง");
});

test("ดูเพิ่มสำเร็จแล้วยังบอกว่ารายการใหม่อ่านไม่ได้ (AC-4, AC-13)", async ({ page, user }) => {
  await openHistory(user);
  await seedEvents(page, { count: 24 });
  await toggle(page).click();
  await toggle(page).click();
  await expect(items(page)).toHaveCount(20);
  const isNewest = (url: URL) => EVENTS_URL.test(url.pathname) && !url.searchParams.has("cursor");
  await page.route(isNewest, (route) => route.abort());
  await panel(page).getByLabel("ผู้รับผิดชอบ").selectOption({ index: 1 });
  await expect(inPanel(page, "ลองใหม่")).toBeVisible();
  await inPanel(page, "ดูเพิ่ม").click();
  await expect(items(page)).toHaveCount(25);
  await expect(inPanel(page, "ลองใหม่")).toBeVisible();
  await page.unroute(isNewest);
  await inPanel(page, "ลองใหม่").click();
  await expect(items(page)).toHaveCount(26);
  await expect(items(page).first()).toContainText("มอบหมายให้");
  await expect(inPanel(page, "ลองใหม่")).toBeHidden();
});

test("การ์ดถูกลบ หรือ session หมดอายุ ระหว่างเปิดประวัติ (AC-7, AC-13)", async ({ page, user }) => {
  await openHistory(user);
  await seedEvents(page, { count: 24 });
  await toggle(page).click();
  await toggle(page).click();
  const setDeleted = (value: string) =>
    queryE2eDatabase(`UPDATE cards SET deleted_at = ${value} WHERE org_id = $1`, [orgIdOf(page)]);
  await setDeleted("now()");
  await inPanel(page, "ดูเพิ่ม").click();
  await expect(panel(page).getByRole("heading", { name: "ไม่พบการ์ดนี้" })).toBeVisible();
  await expect(toggle(page)).toBeHidden();

  await setDeleted("NULL");
  await page.reload();
  await toggle(page).click();
  await expect(items(page)).toHaveCount(20);
  await user.expireSession();
  await inPanel(page, "ดูเพิ่ม").click();
  await expect(page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" })).toBeVisible();
});

test("คนที่ถูกเอาออกจากองค์กรเปิดประวัติไม่ได้ (AC-7)", async ({ page, user, browser }) => {
  await openHistory(user);
  const member = await addMember(browser, page);
  await member.page.goto(page.url());
  await expect(toggle(member.page)).toBeVisible();
  await queryE2eDatabase("DELETE FROM memberships WHERE org_id = $1 AND role = 'member'", [
    orgIdOf(page),
  ]);
  await toggle(member.page).click();
  await expect(panel(member.page)).toBeHidden();
  await expect(heading(member.page, "ร้านกาแฟ")).toBeHidden();
  await expect(button(member.page, "เพิ่มการ์ด")).toBeHidden();
});

test("ฟอร์มแก้ชื่อบอกว่าชื่อเดิมยังอยู่ในประวัติ (AC-15)", async ({ page, user }) => {
  await openHistory(user);
  await inPanel(page, "แก้ชื่อและรายละเอียด").click();
  await expect(panel(page).getByText("ชื่อเดิมจะยังอยู่ในประวัติ")).toBeVisible();
  const title = panel(page).getByLabel("ชื่อการ์ด");
  await expect(title).toHaveAccessibleDescription("ชื่อเดิมจะยังอยู่ในประวัติ");
  await expectUsable(page);
  await title.fill("ชงกาแฟ");
  await inPanel(page, "บันทึก").click();
  await expect(items(page).first()).toContainText('เปลี่ยนชื่อจาก "ทำเมนู" เป็น "ชงกาแฟ"');
});
