import { randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { queryE2eDatabase, seedRunningSprint } from "../support/e2e-database.ts";
import { expect, routeOnce, User } from "./fixtures.ts";

export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
export const column = (page: Page, name: string) => page.getByRole("region", { name });
export const titleField = (page: Page) => page.getByLabel("ชื่อการ์ด");
export const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, exact: true });
export const orgIdOf = (page: Page) => new URL(page.url()).pathname.split("/")[2] as string;

export async function newProject(page: Page, name: string, key: string): Promise<void> {
  await page.goto(`/o/${orgIdOf(page)}/new-project`);
  await page.getByLabel("ชื่อโปรเจกต์").fill(name);
  await page.getByLabel("รหัสโปรเจกต์").fill(key);
  await button(page, "สร้างโปรเจกต์").click();
  await expect(heading(page, name)).toBeFocused();
}

/** โปรเจกต์ใหม่ที่ยังไม่มีสปรินต์ */
export async function openNewProject(user: User): Promise<void> {
  await user.signIn();
  await user.createOrg("ทีมแมว");
  await newProject(user.page, "ร้านกาแฟ", "CAFE");
}

/** ให้โปรเจกต์ที่เปิดบอร์ดอยู่มีสปรินต์ที่รันอยู่ */
export async function startSprint(page: Page, key: string, name = "รอบทดสอบ"): Promise<void> {
  await seedRunningSprint(orgIdOf(page), key, name);
  await page.reload();
  await expect(heading(page, name)).toBeVisible();
}

export async function openNewBoard(user: User): Promise<void> {
  await openNewProject(user);
  await startSprint(user.page, "CAFE");
}

export async function addCard(page: Page, title: string): Promise<void> {
  await button(page, "เพิ่มการ์ด").click();
  await titleField(page).fill(title);
  await page.getByRole("dialog").getByRole("button", { name: "เพิ่มการ์ด" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  // กล่องปิดก่อนบอร์ดอ่านใหม่เสร็จ รอให้การ์ดขึ้นก่อน ขั้นถัดไปจึงไม่แทรกการอ่านนั้น
  await expect(column(page, "รอทำ").getByText(title, { exact: true })).toBeVisible();
}

/** สมาชิกอีกคนในเบราว์เซอร์อีกเครื่อง ที่เข้าร่วมองค์กรของหน้านี้แล้ว */
export async function addMember(browser: Browser, page: Page): Promise<User> {
  const member = new User(await (await browser.newContext()).newPage());
  const email = `${randomUUID()}@example.com`;
  const url = await page.evaluate(
    async ([orgId, invited]) => {
      const response = await fetch(`/api/v1/orgs/${orgId}/invites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: invited }),
      });
      return ((await response.json()) as { url: string }).url;
    },
    [orgIdOf(page), email],
  );
  await member.chooseAtGoogle({ email, name: "มานี" });
  await member.page.goto(url);
  await member.page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" }).click();
  await button(member.page, "เข้าร่วม").click();
  await expect(heading(member.page, "ทีมแมว")).toBeVisible();
  return member;
}

export const removeMembers = (orgId: string) =>
  queryE2eDatabase("DELETE FROM memberships WHERE org_id = $1 AND role = 'member'", [orgId]);

export const returnToTab = (page: Page) =>
  page.evaluate(`document.dispatchEvent(new Event("visibilitychange"))`);

/** เซิร์ฟเวอร์ทำสำเร็จ แต่คำตอบไปไม่ถึงหน้าเว็บ */
export const loseNextResponse = (page: Page, url: string) =>
  routeOnce(page, url, async (route) => {
    await route.fetch();
    await route.abort();
  });

export const panel = (page: Page) => page.locator("dialog.card-panel");
export const cardLink = (page: Page, title: string) =>
  page.getByRole("link", { name: title, exact: true });
export const inPanel = (page: Page, name: string) =>
  panel(page).getByRole("button", { name, exact: true });
export async function openCard(page: Page, title: string): Promise<void> {
  await cardLink(page, title).click();
  await expect(panel(page).getByRole("heading", { name: title })).toBeVisible();
  await expect(inPanel(page, "ย้ายไป")).toBeVisible();
}
