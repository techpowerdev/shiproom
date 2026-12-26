import { randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { queryE2eDatabase, seedCards } from "../support/e2e-database.ts";
import { expect, expectUsable, test, User } from "./fixtures.ts";

const CREATE_CARD = "**/actions/create_card";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const column = (page: Page, name: string) => page.getByRole("region", { name });
const titleField = (page: Page) => page.getByLabel("ชื่อการ์ด");
const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });
const orgIdOf = (page: Page) => new URL(page.url()).pathname.split("/")[2] as string;

async function newProject(page: Page, name: string, key: string): Promise<void> {
  await page.goto(`/o/${orgIdOf(page)}/new-project`);
  await page.getByLabel("ชื่อโปรเจกต์").fill(name);
  await page.getByLabel("รหัสโปรเจกต์").fill(key);
  await button(page, "สร้างโปรเจกต์").click();
  await expect(heading(page, name)).toBeFocused();
}

async function openNewBoard(user: User): Promise<void> {
  await user.signIn();
  await user.createOrg("ทีมแมว");
  await newProject(user.page, "ร้านกาแฟ", "CAFE");
}

async function addCard(page: Page, title: string): Promise<void> {
  await button(page, "เพิ่มการ์ด").click();
  await titleField(page).fill(title);
  await page.getByRole("dialog").getByRole("button", { name: "เพิ่มการ์ด" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  // กล่องปิดก่อนบอร์ดอ่านใหม่เสร็จ รอให้การ์ดขึ้นก่อน ขั้นถัดไปจึงไม่แทรกการอ่านนั้น
  await expect(column(page, "รอทำ").getByText(title, { exact: true })).toBeVisible();
}

/** สมาชิกอีกคนในเบราว์เซอร์อีกเครื่อง ที่เข้าร่วมองค์กรของหน้านี้แล้ว */
async function addMember(browser: Browser, page: Page): Promise<User> {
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

const removeMembers = (orgId: string) =>
  queryE2eDatabase("DELETE FROM memberships WHERE org_id = $1 AND role = 'member'", [orgId]);

const returnToTab = (page: Page) =>
  page.evaluate(`document.dispatchEvent(new Event("visibilitychange"))`);

/** เซิร์ฟเวอร์ทำสำเร็จ แต่คำตอบไปไม่ถึงหน้าเว็บ */
const loseNextResponse = (page: Page, url: string) =>
  page.route(
    url,
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );

test("เจ้าของสร้างโปรเจกต์แรก แล้วสมาชิกเห็นแต่ไม่มีปุ่มสร้างและเปลี่ยนชื่อ (AC-1, AC-2)", async ({
  browser,
  page,
  user,
}) => {
  await user.signIn();
  await user.createOrg("ทีมแมว");
  const orgUrl = page.url();
  const member = await addMember(browser, page);
  await expect(member.page.getByText("ยังไม่มีโปรเจกต์ ให้เจ้าขององค์กรสร้าง")).toBeVisible();

  await page.getByRole("link", { name: "สร้างโปรเจกต์แรก" }).click();
  await expect(heading(page, "สร้างโปรเจกต์")).toBeFocused();
  await expect(page.getByText("รหัสเปลี่ยนภายหลังไม่ได้")).toBeVisible();
  await page.getByLabel("ชื่อโปรเจกต์").fill("ร้านกาแฟ");
  await page.getByLabel("รหัสโปรเจกต์").fill("shop");
  await expect(page.getByText("SHOP-1")).toBeVisible();
  await expectUsable(page);
  await button(page, "สร้างโปรเจกต์").click();
  await expect(page).toHaveURL(`${orgUrl}/p/SHOP`);
  await expect(heading(page, "ร้านกาแฟ")).toBeFocused();
  await expect(page.getByText("ยังไม่มีการ์ด")).toHaveCount(4);
  await expectUsable(page);

  await member.page.reload();
  await expect(member.page.getByRole("link", { name: /สร้างโปรเจกต์/ })).toHaveCount(0);
  await expectUsable(member.page);
  await member.page.getByRole("link", { name: "SHOP ร้านกาแฟ" }).click();
  await expect(heading(member.page, "ร้านกาแฟ")).toBeFocused();
  await expect(button(member.page, "เปลี่ยนชื่อ")).toHaveCount(0);
  await expect(button(member.page, "เพิ่มการ์ด")).toBeVisible();
  await member.page.getByRole("button", { name: /สลับโปรเจกต์/ }).click();
  await expect(member.page.getByRole("link", { name: /สร้างโปรเจกต์/ })).toHaveCount(0);
  await member.page.goto(`${orgUrl}/new-project`);
  await expect(heading(member.page, "เฉพาะเจ้าขององค์กรสร้างโปรเจกต์ได้")).toBeVisible();
});

test("ชื่อหรือรหัสผิดหรือซ้ำ บอกวิธีแก้ใต้ช่องและไม่ลบที่พิมพ์ (AC-3, AC-4)", async ({ page, user }) => {
  await openNewBoard(user);
  await page.goto(`/o/${orgIdOf(page)}/new-project`);
  const name = page.getByLabel("ชื่อโปรเจกต์");
  const key = page.getByLabel("รหัสโปรเจกต์");
  await key.fill("1กาแฟ");
  await button(page, "สร้างโปรเจกต์").click();
  await expect(name).toHaveAccessibleDescription("ใส่ชื่อโปรเจกต์");
  await expect(name).toBeFocused();
  await expect(key).toHaveAccessibleDescription(/ขึ้นต้นด้วยตัวอักษร เช่น CAFE/);
  await expect(key).toHaveValue("1กาแฟ");
  await expectUsable(page);

  await name.fill("ร้านใหม่");
  await key.fill("cafe");
  await button(page, "สร้างโปรเจกต์").click();
  await expect(key).toHaveAccessibleDescription(/รหัส CAFE ใช้กับโปรเจกต์ ร้านกาแฟ แล้ว ใช้รหัสอื่น/);
  await expect(key).toBeFocused();
  await expect(name).toHaveValue("ร้านใหม่");
});

test("สร้างโปรเจกต์แล้วคำตอบหาย กดซ้ำได้โปรเจกต์เดิม และครบ 50 แล้วบอกเพดาน (AC-4, AC-11)", async ({
  page,
  user,
}) => {
  await user.signIn();
  await user.createOrg("ทีมแมว");
  const orgId = orgIdOf(page);
  await page.goto(`/o/${orgId}/new-project`);
  await page.getByLabel("ชื่อโปรเจกต์").fill("ร้านกาแฟ");
  await page.getByLabel("รหัสโปรเจกต์").fill("CAFE");
  await loseNextResponse(page, "**/projects");
  await button(page, "สร้างโปรเจกต์").click();
  await expect(page.getByRole("alert")).toContainText("ลองใหม่");
  await button(page, "สร้างโปรเจกต์").click();
  await expect(heading(page, "ร้านกาแฟ")).toBeVisible();

  await queryE2eDatabase(
    "INSERT INTO projects (org_id, name, key) SELECT $1, 'โปรเจกต์', 'P' || n FROM generate_series(1, 49) n",
    [orgId],
  );
  await page.goto(`/o/${orgId}/new-project`);
  await page.getByLabel("ชื่อโปรเจกต์").fill("เกิน");
  await page.getByLabel("รหัสโปรเจกต์").fill("OVER");
  await button(page, "สร้างโปรเจกต์").click();
  await expect(page.getByRole("alert")).toContainText("ครบ 50 โปรเจกต์แล้ว");
});

test("เปลี่ยนชื่อแล้วทุกหน้าเป็นชื่อใหม่ รหัสไม่เปลี่ยน (AC-3, AC-5)", async ({ page, user }) => {
  await openNewBoard(user);
  const url = page.url();
  const rename = button(page, "เปลี่ยนชื่อ");
  const dialog = page.getByRole("dialog");
  await rename.click();
  const name = dialog.getByLabel("ชื่อโปรเจกต์");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("ร้านกาแฟ");
  await name.fill("ก".repeat(81));
  await page.keyboard.press("Enter");
  await expect(name).toHaveAccessibleDescription(/ไม่เกิน 80 ตัวอักษร/);
  await expectUsable(page);
  await name.fill("ร้านกาแฟออนไลน์");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(rename).toBeFocused();
  await expect(heading(page, "ร้านกาแฟออนไลน์")).toBeVisible();
  await expect(page.getByRole("button", { name: /โปรเจกต์ ร้านกาแฟออนไลน์/ })).toBeVisible();
  await expect(page).toHaveURL(url);
  await page.goto(`/o/${orgIdOf(page)}`);
  await expect(page.getByRole("link", { name: "CAFE ร้านกาแฟออนไลน์" })).toBeVisible();
});

test("การ์ดอยู่ถูกช่อง เรียงลำดับ และจำนวนตรง แม้รหัสใน URL เป็นตัวเล็ก (AC-6, AC-14)", async ({ page, user }, {
  project,
}) => {
  await openNewBoard(user);
  await seedCards(orgIdOf(page), "CAFE", [
    { title: "งานแรก" },
    { title: "งานที่สอง", type: "general" },
    { title: "กำลังทำอยู่", status: "in_progress" },
    { title: "รอตรวจอยู่", status: "review" },
    { title: "ตรวจงาน", status: "done", type: "qa" },
  ]);
  await page.goto(page.url().replace("CAFE", "cafe"));
  await expect(column(page, "รอทำ").getByRole("listitem")).toHaveText([
    "CAFE-1 งานสร้างงานแรก",
    "CAFE-2 ทั่วไปงานที่สอง",
  ]);
  await expect(column(page, "กำลังทำ").getByRole("listitem")).toHaveText(["CAFE-3 งานสร้างกำลังทำอยู่"]);
  await expect(column(page, "รอตรวจ").getByRole("listitem")).toHaveText(["CAFE-4 งานสร้างรอตรวจอยู่"]);
  await expect(column(page, "เสร็จ").getByRole("listitem")).toHaveText(["CAFE-5 QAตรวจงาน"]);
  await expect(heading(page, "รอทำ 2")).toBeVisible();
  for (const name of ["กำลังทำ 1", "รอตรวจ 1", "เสร็จ 1"]) {
    await expect(heading(page, name)).toBeVisible();
  }
  await expectUsable(page);

  if (project.name === "phone") {
    await expect(page.getByText("ตรวจงาน")).not.toBeInViewport();
    await button(page, "เสร็จ 1").click();
    await expect(page.getByText("ตรวจงาน")).toBeInViewport({ ratio: 1 });
    await expect(page.getByText("งานแรก")).not.toBeInViewport();
    await button(page, "รอทำ 2").click();
    await expect(page.getByText("งานแรก")).toBeInViewport({ ratio: 1 });
  } else {
    await expect(page.getByText("ตรวจงาน")).toBeInViewport({ ratio: 1 });
  }
});

test("เพิ่มการ์ดด้วยคีย์บอร์ด ต่อท้ายช่องรอทำ และ focus กลับที่ปุ่ม (AC-7, AC-14)", async ({ page, user }) => {
  await openNewBoard(user);
  const add = button(page, "เพิ่มการ์ด").first();
  const dialog = page.getByRole("dialog");
  for (const [index, title] of ["ทำเมนู", "ทำตะกร้า"].entries()) {
    await add.focus();
    await page.keyboard.press("Enter");
    await expect(titleField(page)).toBeFocused();
    if (index === 0) {
      await page.keyboard.press("Enter");
      await expect(titleField(page)).toHaveAccessibleDescription("ใส่ชื่อการ์ด");
      await titleField(page).fill("\u200b");
      await page.keyboard.press("Enter");
      await expect(titleField(page)).toHaveAccessibleDescription("ใส่ชื่อการ์ด");
      await expectUsable(page);
    }
    await page.keyboard.type(title);
    if (index === 1) {
      await page.keyboard.press("Tab");
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("radio", { name: "ทั่วไป" })).toBeChecked();
    }
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(add).toBeFocused();
    await expect(page.getByRole("status")).toHaveText(`เพิ่ม CAFE-${index + 1} ในช่องรอทำแล้ว`);
  }
  await expect(column(page, "รอทำ").getByRole("listitem")).toHaveText([
    "CAFE-1 งานสร้างทำเมนู",
    "CAFE-2 ทั่วไปทำตะกร้า",
  ]);
  await expectUsable(page);

  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(add).toBeFocused();
});

test("คำตอบของการเพิ่มการ์ดหาย กดซ้ำได้ใบเดียว แก้ชื่อแล้วเลือกเพิ่มอีกใบได้ (AC-8)", async ({ page, user }) => {
  await openNewBoard(user);
  const cards = column(page, "รอทำ").getByRole("listitem");
  const dialog = page.getByRole("dialog");
  const submit = dialog.getByRole("button", { name: "เพิ่มการ์ด" });

  await button(page, "เพิ่มการ์ด").click();
  await titleField(page).fill("ทำเมนู");
  await loseNextResponse(page, CREATE_CARD);
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("ลองใหม่");
  await expect(titleField(page)).toHaveValue("ทำเมนู");
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(cards).toHaveCount(1);

  await button(page, "เพิ่มการ์ด").click();
  await titleField(page).fill("ทำตะกร้า");
  await loseNextResponse(page, CREATE_CARD);
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("ลองใหม่");
  await titleField(page).fill("ทำตะกร้าสินค้า");
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("CAFE-2 ทำตะกร้า เพิ่มไปแล้ว");
  await expectUsable(page);
  await dialog.getByRole("button", { name: "เพิ่มอีกใบ" }).click();
  await expect(dialog).toBeHidden();
  await expect(cards).toHaveCount(3);
  await expect(cards.last()).toContainText("CAFE-3 งานสร้างทำตะกร้าสินค้า");

  // ปิดทั้งที่ไม่รู้ผล บอร์ดต้องแสดงการ์ดที่เพิ่มไปแล้ว
  await button(page, "เพิ่มการ์ด").click();
  await titleField(page).fill("ทำหน้าจ่ายเงิน");
  await loseNextResponse(page, CREATE_CARD);
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("ลองใหม่");
  await dialog.getByRole("button", { name: "ยกเลิก" }).click();
  await expect(cards).toHaveCount(4);
});

test("การ์ดที่ยังไม่เสร็จครบ 1,000 ใบ บอกว่าให้ทำของเดิมก่อน (AC-11)", async ({ page, user }) => {
  await openNewBoard(user);
  await seedCards(
    orgIdOf(page),
    "CAFE",
    Array.from({ length: 1000 }, (_, index) => ({ title: `การ์ด ${index}` })),
  );
  await button(page, "เพิ่มการ์ด").click();
  await titleField(page).fill("เกินเพดาน");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "ครบ 1,000 ใบแล้ว ทำการ์ดเดิมให้เสร็จก่อน",
  );
  await expect(titleField(page)).toHaveValue("เกินเพดาน");
});

test("รหัสที่ไม่มี และองค์กรที่เข้าไม่ได้ ขึ้นว่าไม่พบโปรเจกต์นี้ (AC-12)", async ({ browser, page, user }) => {
  await openNewBoard(user);
  const orgId = orgIdOf(page);
  for (const key of ["NOPE", "%E0%B8%81", "..%2Fmembers"]) {
    await page.goto(`/o/${orgId}/p/${key}`);
    await expect(heading(page, "ไม่พบโปรเจกต์นี้")).toBeVisible();
  }
  await expectUsable(page);
  await page.getByRole("link", { name: "กลับไป ทีมแมว" }).click();
  await expect(heading(page, "ทีมแมว")).toBeVisible();
  const other = new User(await (await browser.newContext()).newPage());
  await openNewBoard(other);
  for (const id of [orgIdOf(other.page), randomUUID()]) {
    await page.goto(`/o/${id}/p/CAFE`);
    await expect(heading(page, "ไม่พบโปรเจกต์นี้")).toBeVisible();
    await expect(page.getByText("ร้านกาแฟ")).toBeHidden();
  }
});

test("ชื่อที่มี HTML แสดงเป็นข้อความล้วน (AC-13)", async ({ page, user }) => {
  const html = `<img src=x onerror="window.hacked=1">`;
  await user.signIn();
  await user.createOrg("ทีมแมว");
  await newProject(page, html, "CAFE");
  await addCard(page, html);
  await expect(column(page, "รอทำ").getByText(html)).toBeVisible();
  await page.getByRole("button", { name: /สลับโปรเจกต์/ }).click();
  await expect(page.getByRole("link", { name: html })).toBeVisible();
  await page.getByRole("link", { name: "โปรเจกต์ทั้งหมด" }).click();
  await expect(page.getByRole("link", { name: html })).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
  expect(await page.evaluate("window.hacked")).toBeUndefined();
});

test("เปิดบอร์ด 200 การ์ดบน 4G เห็นการ์ดภายใน 3 วินาที (AC-15)", async ({ browserName, page, user }) => {
  test.skip(browserName !== "chromium", "จำลองเครือข่ายได้เฉพาะ Chromium");
  await openNewBoard(user);
  await seedCards(
    orgIdOf(page),
    "CAFE",
    Array.from({ length: 200 }, (_, index) => ({ title: `การ์ดทดสอบความเร็วใบที่ ${index}` })),
  );
  const url = page.url();
  await page.goto("about:blank");
  const session = await page.context().newCDPSession(page);
  await session.send("Network.setCacheDisabled", { cacheDisabled: true });
  await session.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 170,
    downloadThroughput: (9 * 1024 * 1024) / 8,
    uploadThroughput: (1.5 * 1024 * 1024) / 8,
  });
  const startedAt = performance.now();
  await page.goto(url, { waitUntil: "commit" });
  await expect(page.getByText("การ์ดทดสอบความเร็วใบที่ 0", { exact: true })).toBeVisible({
    timeout: 10_000,
  });
  const elapsedMs = Math.round(performance.now() - startedAt);
  test.info().annotations.push({ type: "เวลาจนเห็นการ์ด", description: `${elapsedMs} ms` });
  expect(elapsedMs).toBeLessThan(3000);
});

test("สลับโปรเจกต์ขณะที่ตัวแรกยังโหลดไม่เสร็จ ไม่มีการ์ดของตัวเดิมค้าง (AC-16)", async ({ page, user }) => {
  await openNewBoard(user);
  await addCard(page, "งานร้านกาแฟ");
  await newProject(page, "คลินิก", "CLINIC");
  await addCard(page, "งานคลินิก");
  const switchTo = async (name: string) => {
    await page.getByRole("button", { name: /สลับโปรเจกต์/ }).click();
    await page.getByRole("link", { name }).click();
  };

  await switchTo("CAFE ร้านกาแฟ");
  await expect(page).toHaveURL(/\/p\/CAFE$/);
  await expect(page.getByText("งานร้านกาแฟ")).toBeVisible();
  await expect(page.getByText("งานคลินิก")).toBeHidden();

  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/projects/*",
    async (route) => {
      await held;
      await route.continue();
    },
    { times: 1 },
  );
  await switchTo("CLINIC คลินิก");
  await expect(page.getByText("กำลังโหลด")).toBeVisible();
  await expect(page.getByText("งานร้านกาแฟ")).toBeHidden();
  await page.goBack();
  await expect(page.getByText("งานร้านกาแฟ")).toBeVisible();
  release();
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("งานร้านกาแฟ")).toBeVisible();
  await expect(page.getByText("งานคลินิก")).toBeHidden();
});

test("กลับมาที่แท็บแล้วเห็นการ์ดใหม่ อ่านไม่สำเร็จยังเห็นของเดิม ถูกเอาออกแล้วการ์ดหาย (AC-17, AC-18)", async ({
  browser,
  page,
  user,
}) => {
  await openNewBoard(user);
  const member = await addMember(browser, page);
  await member.page.getByRole("link", { name: "CAFE ร้านกาแฟ" }).click();
  await expect(heading(member.page, "ร้านกาแฟ")).toBeVisible();
  await addCard(page, "งานจากเจ้าของ");
  await returnToTab(member.page);
  await expect(member.page.getByText("งานจากเจ้าของ")).toBeVisible();

  await member.page.route("**/projects/*", (route) => route.abort());
  await returnToTab(member.page);
  await expect(member.page.getByRole("alert")).toContainText("ข้อมูลด้านล่างอาจไม่ใช่ล่าสุด");
  await expect(member.page.getByText("งานจากเจ้าของ")).toBeVisible();
  await expectUsable(member.page);
  await member.page.unroute("**/projects/*");
  await addCard(page, "งานระหว่างเน็ตหลุด");
  await button(member.page, "อ่านใหม่").click();
  await expect(member.page.getByText("งานระหว่างเน็ตหลุด")).toBeVisible();
  await expect(member.page.getByRole("alert")).toBeHidden();

  await button(member.page, "เพิ่มการ์ด").click();
  await titleField(member.page).fill("เพิ่มหลังถูกเอาออก");
  await removeMembers(orgIdOf(page));
  // แม้อ่านซ้ำไม่สำเร็จ การ์ดก็ต้องไม่ค้าง
  await member.page.route(/\/orgs\/[^/]+$/, (route) => route.abort());
  await member.page.keyboard.press("Enter");
  await expect(member.page.getByText("งานจากเจ้าของ")).toBeHidden();
  await expect(member.page.getByRole("dialog")).toBeHidden();
  await page.reload();
  await expect(column(page, "รอทำ").getByRole("listitem")).toHaveCount(2);
});

test("เน็ตหลุดกลางคำตอบของบอร์ด ยังเห็นการ์ดเดิมพร้อมคำเตือน (AC-17)", async ({ page, user }) => {
  await openNewBoard(user);
  await addCard(page, "ทำเมนู");
  await page.route(
    "**/projects/*",
    (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"project":' }),
    { times: 1 },
  );
  await returnToTab(page);
  await expect(page.getByRole("alert")).toContainText("ข้อมูลด้านล่างอาจไม่ใช่ล่าสุด");
  await expect(page.getByText("ทำเมนู")).toBeVisible();
});

test("เปลี่ยนบัญชีจากหน้าต่างอื่นแล้ว ไม่ส่งคำสั่งในชื่อของอีกคน", async ({ browser, page, user }) => {
  await openNewBoard(user);
  const member = await addMember(browser, page);
  const boardUrl = page.url();
  const [mine, theirs] = await Promise.all(
    [page, member.page].map((tab) => tab.context().cookies("http://localhost:3100")),
  );
  const posted: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") posted.push(request.url());
  });
  const forms = [
    async () => {
      await button(page, "เพิ่มการ์ด").click();
      await titleField(page).fill("งานของเจ้าของ");
    },
    async () => {
      await button(page, "เปลี่ยนชื่อ").click();
      await page.getByRole("dialog").getByLabel("ชื่อโปรเจกต์").fill("ชื่อใหม่");
    },
    async () => {
      await page.goto(boardUrl.replace("p/CAFE", "new-project"));
      await page.getByLabel("ชื่อโปรเจกต์").fill("โปรเจกต์ใหม่");
      await page.getByLabel("รหัสโปรเจกต์").fill("NEW");
    },
  ];
  for (const fillForm of forms) {
    await page.context().addCookies(mine ?? []);
    await page.goto(boardUrl);
    await fillForm();
    await page.context().addCookies(theirs ?? []);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "บัญชี มานี" })).toBeVisible();
  }
  expect(posted).toEqual([]);
});
