import type { Locator, Page } from "@playwright/test";
import { DISCOVER, mcpHeaders } from "../support/agents.ts";
import { queryE2eDatabase } from "../support/e2e-database.ts";
import {
  addMember,
  button,
  heading,
  loseNextResponse,
  openNewBoard,
  orgIdOf,
  returnToTab,
} from "./board-steps.ts";
import { expect, expectUsable, test, type User } from "./fixtures.ts";

const nameField = (page: Page) => page.getByLabel("ชื่อ agent", { exact: true });
const agentList = (page: Page) => page.getByRole("list", { name: "รายชื่อ agent" });
const command = (page: Page) => page.getByLabel("รันคำสั่งนี้ในโฟลเดอร์ของโปรเจกต์");
const dialog = (page: Page) => page.getByRole("dialog");
const TOKEN = /shiproom_agent_[\w-]{43}/;

async function openTeam(user: User): Promise<void> {
  await openNewBoard(user);
  await user.page.getByRole("link", { name: "ทีม", exact: true }).click();
  await expect(heading(user.page, "ทีมของ ร้านกาแฟ")).toBeFocused();
}

async function addAgent(page: Page, name = "Claude เครื่องบ้าน"): Promise<string> {
  await nameField(page).fill(name);
  await button(page, "เพิ่ม").click();
  return readToken(page, name);
}

/** อ่าน token จากกล่อง แล้วปิดกล่อง */
async function readToken(page: Page, name: string): Promise<string> {
  await expect(dialog(page).getByRole("heading", { name: `ต่อ ${name}` })).toBeVisible();
  const [token = ""] = (await command(page).inputValue()).match(TOKEN) ?? [];
  expect(token).toMatch(TOKEN);
  await button(page, "เสร็จแล้ว").click();
  await expect(dialog(page)).toBeHidden();
  return token;
}

const connect = async (page: Page, token: string) =>
  (await page.request.post("/mcp", { headers: mcpHeaders(token), data: DISCOVER })).status();

test("เพิ่ม agent แล้วต่อได้ และ token แสดงครั้งเดียว (AC-1, AC-12, AC-14, AC-17, AC-21)", async ({
  page,
  user,
}) => {
  await openTeam(user);
  await expect(page.getByText("ตอนนี้ agent ต่อได้ แต่ยังรับงานไม่ได้")).toBeVisible();
  await expect(page.getByText("ยังไม่มี agent ตั้งชื่อแล้วกดเพิ่มเพื่อรับคำสั่งต่อ")).toBeVisible();
  await expect(page.getByRole("link", { name: "สมาชิกขององค์กร" })).toHaveAttribute(
    "href",
    `/o/${orgIdOf(page)}/members`,
  );
  await expectUsable(page);

  await nameField(page).fill("Claude เครื่องบ้าน");
  await button(page, "เพิ่ม").click();
  await expect(button(page, "คัดลอกคำสั่ง")).toBeFocused();
  for (const text of [
    "ใครมี token นี้ใช้แทน agent ได้ ห้ามใส่ใน repo",
    "คำสั่งนี้เก็บ token ไว้ในเครื่องที่รัน และอาจค้างในประวัติของ shell",
    "ShipRoom คุมสิ่งที่ agent ทำนอกระบบไม่ได้",
    "ใช้ได้ถึง",
  ]) {
    await expect(dialog(page)).toContainText(text);
  }
  const shown = await command(page).inputValue();
  const [token = ""] = shown.match(TOKEN) ?? [];
  expect(shown).toBe(
    `claude mcp add --transport http shiproom-cafe ${new URL(page.url()).origin}/mcp --header "Authorization: Bearer ${token}"`,
  );
  await expect(page.getByLabel(/^ถ้าเคยต่อ ShipRoom/)).toHaveValue("claude mcp remove shiproom-cafe");
  await expect(page.getByLabel(/^ตรวจว่าต่อได้แล้ว/)).toHaveValue("claude mcp list");
  await expect(dialog(page)).toContainText(
    "บรรทัด shiproom-cafe ต้องขึ้นว่า Connected ถ้าไม่ขึ้น ให้รันอีกครั้ง",
  );
  await page.getByText("ใช้ agent อื่น").click();
  await expect(page.getByLabel("Token", { exact: true })).toHaveValue(token);
  await expectUsable(page);
  const stored = await page.evaluate(
    "JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, document.cookie])",
  );
  expect(stored).not.toContain("shiproom_agent_");

  await button(page, "เสร็จแล้ว").click();
  await expect(dialog(page)).toBeHidden();
  await expect(agentList(page)).toContainText("ยังไม่ได้ใช้ token นี้");
  await expect(agentList(page)).toContainText("AI");
  expect(await page.content()).not.toContain(token);
  await expectUsable(page);

  expect(await connect(page, token)).toBe(200);
  await returnToTab(page);
  await expect(agentList(page)).toContainText("ใช้ล่าสุด");
});

test("เวลาที่ออก วันหมดอายุ และเวลาที่ใช้ แสดงตามเขตเวลาขององค์กร (AC-12, AC-21)", async ({
  page,
  user,
}) => {
  await openTeam(user);
  await nameField(page).fill("Claude");
  const created = page.waitForResponse((response) => response.request().method() === "POST");
  await button(page, "เพิ่ม").click();
  const { expires_at } = await (await created).json();
  const shown = new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(expires_at));
  await expect(dialog(page)).toContainText(`ใช้ได้ถึง ${shown}`);
  await button(page, "เสร็จแล้ว").click();

  await page.route("**/agents", async (route) => {
    const response = await route.fetch();
    const body = JSON.stringify(await response.json())
      .replace(/"token_created_at":"[^"]*"/, '"token_created_at":"2030-01-01T20:00:00Z"')
      .replace(/"token_expires_at":"[^"]*"/, '"token_expires_at":"2030-04-01T20:00:00Z"')
      .replace(/"last_used_at":null/, '"last_used_at":"2030-02-01T20:00:00Z"');
    await route.fulfill({ response, body });
  });
  await returnToTab(page);
  await expect(agentList(page)).toContainText("ออก token 2 ม.ค. 2573 03:00");
  await expect(agentList(page)).toContainText("หมดอายุ 2 เม.ย. 2573 03:00");
  await expect(agentList(page)).toContainText("ใช้ล่าสุด 2 ก.พ. 2573 03:00");
});

test("หมดเวลาล็อกอินระหว่างเปิดกล่อง token แล้ว token หายจากจอ (AC-14)", async ({ page, user }) => {
  await openTeam(user);
  await nameField(page).fill("Claude");
  await button(page, "เพิ่ม").click();
  await expect(command(page)).toBeVisible();
  await page.context().clearCookies();
  await returnToTab(page);
  await expect(page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" })).toBeVisible();
  expect(await page.content()).not.toContain("shiproom_agent_");
});

test("ถูกปฏิเสธสิทธิ์ตอนยืนยัน เห็นเหตุผลจากเซิร์ฟเวอร์ (AC-6)", async ({ page, user }) => {
  await openTeam(user);
  await addAgent(page, "Claude");
  const error = { code: "FORBIDDEN", message: "เฉพาะเจ้าขององค์กร", request_id: "test" };
  await page.route("**/agents/*", (route) => route.fulfill({ status: 403, json: { error } }));
  await button(page, "เอาออก Claude").click();
  await button(page, "เอาออก").click();
  await expect(page.getByText("เฉพาะเจ้าขององค์กร")).toBeVisible();
  await expect(dialog(page)).toBeHidden();
});

test("token หายเมื่อเปลี่ยนหน้าหรือโหลดใหม่ (AC-14)", async ({ page, user }) => {
  await openTeam(user);
  await nameField(page).fill("Claude");
  await button(page, "เพิ่ม").click();
  await expect(command(page)).toBeVisible();
  await page.goBack();
  await expect(heading(page, "ร้านกาแฟ")).toBeVisible();
  await expect(dialog(page)).toBeHidden();
  await page.goForward();
  await expect(agentList(page)).toContainText("Claude");
  await expect(dialog(page)).toBeHidden();

  await button(page, "ออก token ใหม่ Claude").click();
  await button(page, "ออก token ใหม่").click();
  await expect(command(page)).toBeVisible();
  await page.reload();
  await expect(agentList(page)).toContainText("Claude");
  await expect(dialog(page)).toBeHidden();
});

test("ทุกค่าที่ต้องเอาไปใช้มีปุ่มคัดลอก และถ้าเบราว์เซอร์ไม่ยอม เลือกข้อความไว้ให้ (AC-14)", async ({
  page,
  user,
}) => {
  await openTeam(user);
  await page.evaluate(`
    window.copied = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => void copied.push(text) },
      configurable: true,
    });
  `);
  await nameField(page).fill("Claude");
  await button(page, "เพิ่ม").click();
  await button(page, "คัดลอกคำสั่ง").click();
  await expect(page.getByText("คัดลอกแล้ว")).toBeVisible();
  const shown = await command(page).inputValue();
  await expect(page.getByText("คัดลอกแล้ว")).toBeHidden();
  await page.getByText("ใช้ agent อื่น").click();
  await button(page, "คัดลอก ถ้าเคยต่อ ShipRoom ในโฟลเดอร์นี้ ให้รันคำสั่งนี้ก่อน").click();
  await button(page, "คัดลอก ตรวจว่าต่อได้แล้ว ให้รันในโฟลเดอร์เดิม").click();
  await button(page, "คัดลอก ที่อยู่ MCP").click();
  await button(page, "คัดลอก Token").click();
  await expect(page.getByText("คัดลอกแล้ว").last()).toBeVisible();
  await expectUsable(page);
  expect(await page.evaluate("window.copied")).toEqual([
    shown,
    "claude mcp remove shiproom-cafe",
    "claude mcp list",
    `${new URL(page.url()).origin}/mcp`,
    shown.match(TOKEN)?.[0],
  ]);

  await page.evaluate(
    `Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true })`,
  );
  await button(page, "คัดลอกคำสั่ง").click();
  await expect(page.getByText("คัดลอกให้ไม่ได้")).toBeVisible();
  expect(await page.evaluate("getSelection().toString()")).toBe(shown);
});

test("กดคัดลอกซ้ำ ข้อความอยู่ครบเวลา และคัดลอกไม่ได้แล้วแตะช่องเลือกข้อความได้ (AC-14)", async ({
  page,
  user,
}) => {
  await openTeam(user);
  await page.evaluate(
    `Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} }, configurable: true })`,
  );
  await nameField(page).fill("Claude");
  await button(page, "เพิ่ม").click();
  await expect(command(page)).toBeVisible();
  const done = page.getByText("คัดลอกแล้ว");
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  await button(page, "คัดลอกคำสั่ง").click();
  await expect(done).toBeVisible();
  await page.clock.runFor(2900);
  await button(page, "คัดลอกคำสั่ง").click();
  await page.clock.runFor(2900);
  await expect(done).toBeVisible();
  await page.clock.runFor(200);
  await expect(done).toBeHidden();

  await page.evaluate(
    `Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true })`,
  );
  await page.getByText("ใช้ agent อื่น").click();
  await button(page, "คัดลอกคำสั่ง").click();
  await button(page, "คัดลอก Token").click();
  const tokenField = page.getByLabel("Token", { exact: true });
  await expect(tokenField).toBeFocused();
  for (const field of [tokenField, command(page)]) {
    await field.click();
    expect(await page.evaluate("getSelection().toString()")).toBe(await field.inputValue());
  }
});

test("ชื่อผิด ซ้ำ หรือครบ 10 บอกเหตุผลและไม่ลบที่พิมพ์ (AC-2, AC-3)", async ({ page, user }) => {
  await openTeam(user);
  const expectProblem = async (name: string, problem: string) => {
    await nameField(page).fill(name);
    await button(page, "เพิ่ม").click();
    await expect(page.getByRole("alert")).toHaveText(problem);
    await expect(nameField(page)).toBeFocused();
    await expect(nameField(page)).toHaveValue(name);
  };
  await expectProblem(" ", "ใส่ชื่อ agent");
  await expectProblem("ก".repeat(41), "ชื่อต้องไม่เกิน 40 ตัวอักษร และไม่มีอักขระพิเศษ");
  await expectUsable(page);
  await addAgent(page, "Claude");
  await expectProblem("claude", "มี agent ชื่อนี้แล้ว ถ้าไม่ได้คัดลอก token ไว้ ให้กดออก token ใหม่");
  await queryE2eDatabase(
    `INSERT INTO agents (org_id, project_id, name)
     SELECT org_id, id, 'ตัวที่ ' || n FROM projects, generate_series(2, 10) n WHERE org_id = $1`,
    [orgIdOf(page)],
  );
  await expectProblem("ใหม่", "มี agent ครบ 10 ตัวแล้ว เอาตัวที่ไม่ใช้ออกก่อน");
  await expect(agentList(page).getByRole("listitem")).toHaveCount(10);
  // เพิ่มผ่านฐานข้อมูลโดยไม่มี token แบบเดียวกับหลังกู้ข้อมูล
  await expect(agentList(page).getByText("ต้องออก token ใหม่", { exact: true })).toHaveCount(9);
});

test("ออก token ใหม่แล้วของเก่าใช้ไม่ได้ และบอกเมื่อหมดอายุ (AC-4, AC-13, AC-21)", async ({
  page,
  user,
}) => {
  await openTeam(user);
  const old = await addAgent(page, "Claude");
  await queryE2eDatabase("UPDATE agent_tokens SET expires_at = now() WHERE org_id = $1", [
    orgIdOf(page),
  ]);
  await returnToTab(page);
  await expect(agentList(page)).toContainText("token หมดอายุแล้ว ต้องออก token ใหม่");
  await expect(agentList(page)).toContainText("ยังไม่ได้ใช้ token นี้");
  await expectUsable(page);

  await button(page, "ออก token ใหม่ Claude").click();
  await expect(dialog(page)).toContainText(
    "token เดิมของ Claude จะใช้ไม่ได้ทันที ต้องรันคำสั่งต่อใหม่ทุกเครื่องที่ใช้",
  );
  await expectUsable(page);
  await button(page, "ยกเลิก").click();
  await expect(button(page, "ออก token ใหม่ Claude")).toBeFocused();
  await button(page, "ออก token ใหม่ Claude").click();
  await button(page, "ออก token ใหม่").click();
  const fresh = await readToken(page, "Claude");
  await expect(agentList(page)).not.toContainText("หมดอายุแล้ว");
  expect(await connect(page, old)).toBe(401);
  expect(await connect(page, fresh)).toBe(200);
});

/** กด Tab จนถึงปุ่มหรือช่องที่ต้องการ */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 12; i++) {
    if (await target.evaluate((element) => element.matches(":focus"))) break;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

test("ออก token ใหม่และคัดลอกทุกค่าได้ด้วยคีย์บอร์ดอย่างเดียว (AC-14, AC-15)", async ({ page, user }) => {
  await openTeam(user);
  const old = await addAgent(page, "Claude");
  await page.evaluate(`
    window.copied = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => void copied.push(text) },
      configurable: true,
    });
  `);
  await tabTo(page, button(page, "ออก token ใหม่ Claude"));
  await page.keyboard.press("Enter");
  await tabTo(page, button(page, "ออก token ใหม่"));
  await page.keyboard.press("Enter");
  await expect(button(page, "คัดลอกคำสั่ง")).toBeFocused();
  await page.keyboard.press("Enter");
  await tabTo(page, button(page, "คัดลอก ถ้าเคยต่อ ShipRoom ในโฟลเดอร์นี้ ให้รันคำสั่งนี้ก่อน"));
  await page.keyboard.press("Enter");
  await tabTo(page, button(page, "คัดลอก ตรวจว่าต่อได้แล้ว ให้รันในโฟลเดอร์เดิม"));
  await page.keyboard.press("Enter");
  await tabTo(page, page.locator("summary"));
  await page.keyboard.press("Enter");
  for (const name of ["คัดลอก ที่อยู่ MCP", "คัดลอก Token"]) {
    await tabTo(page, button(page, name));
    await page.keyboard.press("Enter");
  }
  const shown = await command(page).inputValue();
  const token = shown.match(TOKEN)?.[0];
  expect(token).not.toBe(old);
  expect(await page.evaluate("window.copied")).toEqual([
    shown,
    "claude mcp remove shiproom-cafe",
    "claude mcp list",
    `${new URL(page.url()).origin}/mcp`,
    token,
  ]);
  await tabTo(page, button(page, "เสร็จแล้ว"));
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeHidden();
});

test("เอาออกด้วยคีย์บอร์ดแล้วต่อไม่ได้ (AC-5, AC-15)", async ({ page, user }) => {
  await openTeam(user);
  await nameField(page).focus();
  await page.keyboard.type("Claude");
  await page.keyboard.press("Enter");
  await expect(button(page, "คัดลอกคำสั่ง")).toBeFocused();
  const [token = ""] = (await command(page).inputValue()).match(TOKEN) ?? [];
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();

  await tabTo(page, button(page, "เอาออก Claude"));
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toContainText("เอา Claude ออกจาก ร้านกาแฟ ใช่ไหม");
  await expect(button(page, "ยกเลิก")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByText("เอา Claude ออกแล้ว")).toBeFocused();
  await expect(agentList(page)).toBeHidden();
  expect(await connect(page, token)).toBe(401);
});

test("agent ถูกเอาออกจากอีกแท็บก่อนยืนยัน บอกว่ารายการเปลี่ยน (AC-19)", async ({ page, user }) => {
  await openTeam(user);
  for (const action of ["ออก token ใหม่", "เอาออก"]) {
    await addAgent(page, "Claude");
    await button(page, `${action} Claude`).click();
    await queryE2eDatabase("DELETE FROM agent_tokens WHERE org_id = $1", [orgIdOf(page)]);
    await queryE2eDatabase("UPDATE agents SET removed_at = now() WHERE org_id = $1", [
      orgIdOf(page),
    ]);
    await button(page, action).click();
    await expect(page.getByText("รายการเปลี่ยนไปแล้ว")).toBeFocused();
    await expect(dialog(page)).toBeHidden();
    await expect(agentList(page)).toBeHidden();
  }
});

test("คำตอบหายหลังเพิ่ม เห็น agent ในรายการและออก token ใหม่ได้ (AC-2, AC-4)", async ({ page, user }) => {
  await openTeam(user);
  await loseNextResponse(page, "**/agents");
  await nameField(page).fill("Claude");
  await button(page, "เพิ่ม").click();
  await expect(page.getByRole("alert")).toContainText("ต่ออินเทอร์เน็ตหรือเซิร์ฟเวอร์ไม่ได้");
  await expect(agentList(page)).toContainText("Claude");
  await button(page, "ออก token ใหม่ Claude").click();
  await button(page, "ออก token ใหม่").click();
  expect(await connect(page, await readToken(page, "Claude"))).toBe(200);
});

test("เปลี่ยนบัญชีจากแท็บอื่นแล้ว ไม่เพิ่ม agent ในชื่อของอีกคน", async ({ page, user }) => {
  await openTeam(user);
  const orgId = orgIdOf(page);
  const other = await page.context().newPage();
  await user.expireSession();
  await user.chooseAtGoogle({ name: "คนอื่น" });
  await other.goto("/sign-in");
  await other.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" }).click();
  await expect(other.getByLabel("ชื่อองค์กร")).toBeVisible();
  await nameField(page).fill("Claude");
  await button(page, "เพิ่ม").click();
  await expect(nameField(page)).toBeHidden();
  const rows = await queryE2eDatabase("SELECT 1 FROM agents WHERE org_id = $1", [orgId]);
  expect(rows).toEqual([]);
});

test("สมาชิกเห็นรายการแต่ไม่มีปุ่มจัดการ และเอาคนออกแล้วเตือนเรื่อง token (AC-6, AC-20)", async ({
  browser,
  page,
  user,
}) => {
  await openTeam(user);
  const team = page.url();
  await addAgent(page, "Claude");
  await expect(
    page.getByText("เมื่อมีคนออกจากองค์กร ให้ออก token ใหม่ของ agent ที่คนนั้นเคยต่อ"),
  ).toBeVisible();

  const member = await addMember(browser, page);
  await member.page.goto(team);
  await expect(agentList(member.page)).toContainText("Claude");
  await expect(nameField(member.page)).toBeHidden();
  await expect(agentList(member.page).getByRole("button")).toHaveCount(0);
  await expectUsable(member.page);

  await page.getByRole("link", { name: "สมาชิกขององค์กร" }).click();
  await page.getByRole("button", { name: /^เอาออก มานี/ }).click();
  await expect(dialog(page)).toContainText(
    "ถ้าคนนี้เคยต่อ agent token นั้นยังใช้ได้ ให้ออก token ใหม่ในหน้าทีมของโปรเจกต์",
  );
  await expectUsable(page);
});

test("โปรเจกต์ที่ไม่มีอยู่บอกว่าไม่พบ (AC-7)", async ({ page, user }) => {
  await openTeam(user);
  await page.goto(`/o/${orgIdOf(page)}/p/NOPE/team`);
  await expect(heading(page, "ไม่พบโปรเจกต์นี้")).toBeVisible();
});
