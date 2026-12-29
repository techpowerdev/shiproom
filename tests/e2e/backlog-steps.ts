import type { Page } from "@playwright/test";
import { queryE2eDatabase, seedCards } from "../support/e2e-database.ts";
import { button, heading, openNewProject, orgIdOf, panel } from "./board-steps.ts";
import { expect, type User } from "./fixtures.ts";

export type Seed = Parameters<typeof seedCards>[2];

export const backlog = (page: Page) => page.locator(".board");
export const status = (page: Page) => backlog(page).getByRole("status");
export const alert = (page: Page) => backlog(page).getByRole("alert");
export const section = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });
export const titles = (page: Page, name: string) => section(page, name).getByRole("link");
export const dialog = (page: Page) => page.getByRole("dialog");
export const inDialog = (page: Page, name: string) =>
  dialog(page).getByRole("button", { name, exact: true });
export const bar = (page: Page) => page.getByRole("region", { name: "คำสั่งกับการ์ดที่เลือก" });
export const pick = (page: Page, title: string) =>
  page.getByRole("checkbox", { name: title, exact: true });
export const place = (page: Page) => panel(page).getByLabel("อยู่ใน");

export async function openBacklog(user: User, cards: Seed = []): Promise<void> {
  const { page } = user;
  await openNewProject(user);
  if (cards.length > 0) await seedCards(orgIdOf(page), "CAFE", cards);
  await page.getByRole("link", { name: "Backlog", exact: true }).click();
  await expect(heading(page, "Backlog ร้านกาแฟ")).toBeFocused();
}

export type Fields = { name?: string; goal?: string; start?: string; end?: string };

export async function fillSprint(page: Page, { name, goal, start, end }: Fields): Promise<void> {
  if (name !== undefined) await page.getByLabel("ชื่อสปรินต์").fill(name);
  if (goal !== undefined) await page.getByLabel("เป้าหมาย").fill(goal);
  if (start !== undefined) await page.getByLabel("วันเริ่ม").fill(start);
  if (end !== undefined) await page.getByLabel("วันจบ").fill(end);
}

export async function createSprint(page: Page, fields: Fields = {}): Promise<void> {
  await button(page, "สร้างสปรินต์").click();
  await fillSprint(page, fields);
  await inDialog(page, "สร้างสปรินต์").click();
  await expect(dialog(page)).toBeHidden();
  await expect(status(page)).toContainText("สร้าง");
}

export async function manage(page: Page, name: string, action: string): Promise<void> {
  await button(page, `จัดการ ${name}`).click();
  await button(page, action).click();
  await expect(dialog(page)).toBeVisible();
}

/** สั่งแทนคนอื่น โดยไม่ผ่านหน้าจอนี้ */
export const changeSprint = (page: Page, name: string, change: string) =>
  queryE2eDatabase(
    `UPDATE sprints SET ${change}, version = version + 1 WHERE org_id = $1 AND name = $2`,
    [orgIdOf(page), name],
  );
export const deleteSprint = (page: Page, name: string) =>
  queryE2eDatabase("DELETE FROM sprints WHERE org_id = $1 AND name = $2", [orgIdOf(page), name]);
