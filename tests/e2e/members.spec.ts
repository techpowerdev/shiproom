import { randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { expect, expectUsable, test, User } from "./fixtures.ts";

const newEmail = () => `${randomUUID()}@example.com`;
const emailField = (page: Page) => page.getByLabel("เชิญด้วยอีเมลบัญชี Google");
const googleLink = (page: Page) => page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" });
const joinButton = (page: Page) => page.getByRole("button", { name: "เข้าร่วม", exact: true });

/** คนอีกคนในเบราว์เซอร์อีกเครื่อง */
async function newUser(browser: Browser): Promise<User> {
  return new User(await (await browser.newContext()).newPage());
}

async function openMembers(user: User, orgName = "ทีมแมว"): Promise<void> {
  await user.signIn();
  await user.createOrg(orgName);
  await user.page.getByRole("link", { name: "สมาชิก" }).click();
  await expect(user.page.getByRole("heading", { name: "สมาชิก" })).toBeFocused();
}

async function invite(page: Page, email: string): Promise<string> {
  await emailField(page).fill(email);
  await page.getByRole("button", { name: "เชิญ", exact: true }).click();
  const link = page.getByLabel(`ลิงก์เชิญของ ${email}`);
  await expect(link).toBeVisible();
  return link.inputValue();
}

/** เจ้าของมีทีม และสมาชิกหนึ่งคนที่เข้าร่วมแล้ว */
async function teamOfTwo(owner: User, browser: Browser) {
  await openMembers(owner);
  const member = await newUser(browser);
  const person = { sub: randomUUID(), email: newEmail(), name: "มานี" };
  const url = await invite(owner.page, person.email);
  await member.chooseAtGoogle(person);
  await member.page.goto(url);
  await googleLink(member.page).click();
  await joinButton(member.page).click();
  await expect(member.page.getByRole("heading", { name: "ทีมแมว", exact: true })).toBeVisible();
  await owner.page.reload();
  await expect(owner.page.getByText(person.email)).toBeVisible();
  return { member, person, url };
}

test("เชิญ ล็อกอิน แล้วเข้าร่วม โดย token ไม่อยู่ใน URL ของคำขอใด (AC-1, AC-2, AC-3)", async ({
  browser,
  page,
  user,
}) => {
  await openMembers(user);
  await expectUsable(page);
  const email = newEmail();
  const url = await invite(page, email);
  await expect(page.getByRole("button", { name: "คัดลอกลิงก์" })).toBeFocused();
  await expect(page.getByText(/ลิงก์นี้แสดงครั้งเดียว/)).toBeVisible();
  await expectUsable(page);
  await page.reload();
  await expect(page.getByRole("list", { name: "คำเชิญที่รออยู่" })).toContainText(email);
  await expect(page.getByLabel(/ลิงก์เชิญของ/)).toBeHidden();

  const guest = await newUser(browser);
  const token = new URL(url).hash.slice(1);
  const requested: string[] = [];
  guest.page.on("request", (request) => {
    requested.push(request.url(), request.headers().referer ?? "");
  });
  await guest.chooseAtGoogle("cancel");
  await guest.page.goto(url);
  await expect(guest.page).toHaveURL("/sign-in?next=%2Finvite");
  await expect(guest.page.getByText("คุณได้รับคำเชิญ")).toBeVisible();
  await expectUsable(guest.page);
  await googleLink(guest.page).click();
  await expect(guest.page.getByRole("alert")).toHaveText("ยังไม่ได้เข้าสู่ระบบ ลองใหม่ได้");
  await guest.chooseAtGoogle({ email, name: "มานี" });
  await googleLink(guest.page).click();

  await expect(guest.page).toHaveURL("/invite");
  await expect(guest.page.getByRole("heading", { name: "เข้าร่วม ทีมแมว" })).toBeVisible();
  await expect(guest.page.getByText("สมหญิง ใจดี ชวนคุณเข้าร่วมองค์กรนี้")).toBeVisible();
  await expectUsable(guest.page);
  await page.reload();
  await expect(page.getByRole("list", { name: "รายชื่อสมาชิก" })).not.toContainText("มานี");

  await joinButton(guest.page).click();
  await expect(guest.page.getByRole("heading", { name: "ทีมแมว", exact: true })).toBeVisible();
  await expect(guest.page.getByText("บทบาทของคุณ: สมาชิก")).toBeVisible();
  expect(requested.join("\n")).not.toContain(token);

  await guest.page.goto(url);
  await expect(guest.page.getByRole("heading", { name: "ทีมแมว", exact: true })).toBeVisible();
});

test("ทำทั้งเส้นทางของเจ้าของด้วยคีย์บอร์ด (AC-15)", async ({ page, user }) => {
  await openMembers(user);
  await emailField(page).focus();
  await page.keyboard.type("ไม่ใช่อีเมล");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("ใส่อีเมลให้ถูกต้อง");
  await expect(emailField(page)).toBeFocused();
  await expectUsable(page);
  await emailField(page).fill("");
  await page.keyboard.type("b@example.com");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "คัดลอกลิงก์" })).toBeFocused();
  const cancel = page.getByRole("button", { name: "ยกเลิก b@example.com" });
  for (let i = 0; i < 4; i++) {
    if (await cancel.evaluate((element) => element.matches(":focus"))) break;
    await page.keyboard.press("Tab");
  }
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("ยกเลิกคำเชิญของ b@example.com แล้ว")).toBeFocused();
  await expect(page.getByLabel(/ลิงก์เชิญของ/)).toBeHidden();
  await expect(page.getByRole("heading", { name: "คำเชิญที่รออยู่" })).toBeHidden();
});

test("คัดลอกลิงก์ได้ และถ้าเบราว์เซอร์ไม่ยอม เลือกข้อความไว้ให้", async ({ page, user }) => {
  await openMembers(user);
  await page.evaluate(`
    window.copied = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => void copied.push(text) },
      configurable: true,
    });
  `);
  const url = await invite(page, "b@example.com");
  await page.getByRole("button", { name: "คัดลอกลิงก์" }).click();
  await expect(page.getByText("คัดลอกแล้ว")).toBeVisible();
  expect(await page.evaluate("window.copied")).toEqual([url]);

  await page.evaluate(
    `Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true })`,
  );
  await page.getByRole("button", { name: "คัดลอกลิงก์" }).click();
  await expect(page.getByText("คัดลอกให้ไม่ได้")).toBeVisible();
  expect(await page.evaluate("getSelection().toString()")).toBe(url);
});

test("ออกลิงก์ใหม่แล้วลิงก์เก่าใช้ไม่ได้ (AC-5, AC-11)", async ({ browser, page, user }) => {
  await openMembers(user);
  const email = newEmail();
  const old = await invite(page, email);
  await page.getByRole("button", { name: `สร้างลิงก์ใหม่ ${email}` }).click();
  await expect(page.getByText("ลิงก์เก่าใช้ไม่ได้แล้ว")).toBeVisible();
  const fresh = await page.getByLabel(`ลิงก์เชิญของ ${email}`).inputValue();
  expect(fresh).not.toBe(old);

  const guest = await newUser(browser);
  await guest.chooseAtGoogle({ email });
  await guest.page.goto(old);
  await googleLink(guest.page).click();
  await expect(guest.page.getByRole("heading", { name: "ลิงก์นี้ใช้ไม่ได้แล้ว" })).toBeVisible();
  await expectUsable(guest.page);

  // วางลิงก์ใหม่ในแท็บเดิม โดยหน้าไม่โหลดใหม่
  await guest.page.evaluate(`location.hash = "${new URL(fresh).hash}"`);
  await expect(joinButton(guest.page)).toBeVisible();
  await expect(guest.page).toHaveURL("/invite");
});

test("บัญชีที่อีเมลไม่ตรงไม่เห็นชื่อองค์กร และสลับบัญชีกลับมาที่คำเชิญเดิมได้ (AC-4)", async ({
  browser,
  page,
  user,
}) => {
  await openMembers(user);
  const email = newEmail();
  const url = await invite(page, email);
  const guest = await newUser(browser);
  await guest.signIn({ email: "wrong@example.com" });
  await guest.page.goto(url);
  await expect(guest.page.getByRole("heading", { name: "คำเชิญนี้ออกให้อีเมลอื่น" })).toBeVisible();
  await expect(guest.page.getByText("ตอนนี้คุณใช้ wrong@example.com")).toBeVisible();
  await expect(guest.page.getByText(/ทีมแมว|สมหญิง/)).toBeHidden();
  await expect(guest.page.getByText(email)).toBeHidden();
  await expectUsable(guest.page);

  await guest.page.getByRole("button", { name: "ใช้บัญชีอื่น" }).click();
  await expect(guest.page).toHaveURL("/sign-in?next=%2Finvite");
  await guest.chooseAtGoogle({ email });
  await googleLink(guest.page).click();
  await joinButton(guest.page).click();
  await expect(guest.page.getByRole("heading", { name: "ทีมแมว", exact: true })).toBeVisible();
});

test("ออกจากระบบตามปกติแล้วคำเชิญไม่ค้างให้คนถัดไป", async ({ browser, page, user }) => {
  await openMembers(user);
  const url = await invite(page, newEmail());
  const guest = await newUser(browser);
  await guest.signIn({ email: "wrong@example.com" });
  await guest.page.goto(url);
  const otherTab = await guest.page.context().newPage();
  await otherTab.goto(url);
  await expect(otherTab.getByRole("heading", { name: "คำเชิญนี้ออกให้อีเมลอื่น" })).toBeVisible();
  await guest.page.getByRole("button", { name: /บัญชี สมหญิง/ }).click();
  await guest.page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(guest.page).toHaveURL("/sign-in");
  await googleLink(guest.page).click();
  await expect(guest.page).toHaveURL("/welcome");
  for (const tab of [guest.page, otherTab]) {
    await tab.goto("/invite");
    await expect(tab.getByRole("heading", { name: "เปิดลิงก์คำเชิญเดิมอีกครั้ง" })).toBeVisible();
  }
});

test("เบราว์เซอร์ที่ปิดที่เก็บข้อมูล บอกให้เปิดลิงก์อีกครั้งแล้วเข้าร่วมได้ (AC-3)", async ({ browser, page, user }) => {
  await openMembers(user);
  const email = newEmail();
  const url = await invite(page, email);
  const guest = await newUser(browser);
  await guest.page.addInitScript({
    content: `Object.defineProperty(window, "sessionStorage", {
      get() { throw new Error("ปิดอยู่"); },
    });`,
  });
  await guest.chooseAtGoogle({ email });
  await guest.page.goto(url);
  await googleLink(guest.page).click();
  await expect(guest.page.getByRole("heading", { name: "เปิดลิงก์คำเชิญเดิมอีกครั้ง" })).toBeVisible();
  await guest.page.goto(url);
  await joinButton(guest.page).click();
  await expect(guest.page.getByRole("heading", { name: "ทีมแมว", exact: true })).toBeVisible();
});

test("คำตอบของการเข้าร่วมหาย กดอีกครั้งแล้วเข้าได้ (AC-6)", async ({ browser, page, user }) => {
  await openMembers(user);
  const email = newEmail();
  const url = await invite(page, email);
  const guest = await newUser(browser);
  await guest.page.route(
    "**/api/v1/invites/accept",
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await guest.chooseAtGoogle({ email });
  await guest.page.goto(url);
  await googleLink(guest.page).click();
  await joinButton(guest.page).click();
  await expect(guest.page.getByRole("alert")).toContainText("ลองใหม่");
  await joinButton(guest.page).click();
  await expect(guest.page.getByRole("heading", { name: "ทีมแมว", exact: true })).toBeVisible();
});

test("เจ้าของเอาสมาชิกออก แล้วลิงก์เดิมพากลับเข้ามาไม่ได้ (AC-7, AC-8)", async ({ browser, page, user }) => {
  const { member, person, url } = await teamOfTwo(user, browser);
  await member.page.getByRole("link", { name: "สมาชิก" }).click();
  const list = member.page.getByRole("list", { name: "รายชื่อสมาชิก" });
  await expect(list).toContainText("สมหญิง ใจดี");
  await expect(emailField(member.page)).toBeHidden();
  await expect(member.page.getByRole("button", { name: /เอาออก/ })).toHaveCount(0);
  await expectUsable(member.page);

  const pending = newEmail();
  await invite(page, pending);
  const remove = page.getByRole("button", { name: `เอาออก มานี ${person.email}` });
  await remove.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(`เอา มานี (${person.email}) ออกจาก ทีมแมว ใช่ไหม`);
  await expect(dialog).toContainText(pending);
  await expect(dialog).toContainText("การ์ดที่คนนี้ถืออยู่จะไม่มีผู้รับผิดชอบ");
  await expect(dialog.getByRole("button", { name: "ยกเลิก" })).toBeFocused();
  await expectUsable(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(remove).toBeFocused();
  await remove.click();
  await page.route("**/members/*", (route) => route.abort(), { times: 1 });
  await dialog.getByRole("button", { name: "เอาออก" }).click();
  await expect(dialog.getByRole("alert")).toContainText("ลองใหม่");
  await dialog.getByRole("button", { name: "เอาออก" }).click();
  await expect(page.getByText("เอา มานี ออกแล้ว")).toBeFocused();
  await expect(page.getByText(person.email)).toBeHidden();

  await member.page.reload();
  await expect(member.page).toHaveURL("/welcome");
  await member.page.goto(url);
  await expect(member.page.getByRole("heading", { name: "ลิงก์นี้ใช้ไม่ได้แล้ว" })).toBeVisible();
});

test("สมาชิกออกเองแล้วไป /welcome หรือองค์กรอื่นที่ยังอยู่ เจ้าของไม่มีปุ่มออก (AC-9, AC-10)", async ({
  browser,
  page,
  user,
}) => {
  const { member } = await teamOfTwo(user, browser);
  await expect(page.getByRole("button", { name: "ออกจากองค์กร" })).toHaveCount(0);
  await member.page.getByRole("link", { name: "สมาชิก" }).click();
  await member.page.getByRole("button", { name: "ออกจากองค์กร" }).click();
  const dialog = member.page.getByRole("dialog");
  await expect(dialog).toContainText("จะกลับมาได้เมื่อเจ้าของเชิญใหม่");
  await dialog.getByRole("button", { name: "ออกจากองค์กร" }).click();
  await expect(member.page).toHaveURL("/welcome");

  // คนที่มีองค์กรของตัวเองด้วย ไปองค์กรนั้นแทน
  const other = await newUser(browser);
  const email = newEmail();
  await user.page.goto("/");
  await user.page.getByRole("link", { name: "สมาชิก" }).click();
  const url = await invite(page, email);
  const sub = randomUUID();
  await other.signIn({ sub });
  await other.createOrg("ทีมของฉัน");
  await other.expireSession();
  await other.chooseAtGoogle({ sub, email });
  await other.page.goto(url);
  await googleLink(other.page).click();
  await joinButton(other.page).click();
  await other.page.getByRole("link", { name: "สมาชิก" }).click();
  await other.page.getByRole("button", { name: "ออกจากองค์กร" }).click();
  await other.page.getByRole("dialog").getByRole("button", { name: "ออกจากองค์กร" }).click();
  await expect(other.page.getByRole("heading", { name: "ทีมของฉัน", exact: true })).toBeVisible();
});

test("รายการเปลี่ยนไปก่อนแล้ว บอกและอ่านใหม่ ไม่พาออกจากหน้า", async ({ browser, page, user }) => {
  const { member, person } = await teamOfTwo(user, browser);
  await member.page.getByRole("link", { name: "สมาชิก" }).click();
  await member.page.getByRole("button", { name: "ออกจากองค์กร" }).click();
  await member.page.getByRole("dialog").getByRole("button", { name: "ออกจากองค์กร" }).click();
  await expect(member.page).toHaveURL("/welcome");

  await page.getByRole("button", { name: /เอาออก มานี/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "เอาออก" }).click();
  await expect(page.getByText("รายการเปลี่ยนไปแล้ว")).toBeVisible();
  await expect(page.getByText(person.email)).toBeHidden();
});

test("เชิญสมาชิกอยู่แล้วหรือครบ 20 ใบ บอกเหตุผลและไม่ลบที่พิมพ์ (AC-11, AC-12)", async ({ page, user }) => {
  await openMembers(user);
  await emailField(page).fill("owner@example.com");
  await page.getByRole("button", { name: "เชิญ", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("อีเมลนี้เป็นสมาชิกอยู่แล้ว");
  await expect(emailField(page)).toHaveValue("owner@example.com");
  await expect(emailField(page)).toBeFocused();

  const orgId = page.url().split("/").at(-2);
  await page.evaluate(async (id) => {
    for (let i = 0; i < 20; i++) {
      await fetch(`/api/v1/orgs/${id}/invites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: `p${i}@example.com` }),
      });
    }
  }, orgId);
  await emailField(page).fill("one-more@example.com");
  await page.getByRole("button", { name: "เชิญ", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("ครบ 20 ใบแล้ว");
  await expect(page.getByRole("list", { name: "คำเชิญที่รออยู่" }).getByRole("listitem")).toHaveCount(
    20,
  );
  await expectUsable(page);
  await page.getByRole("button", { name: "ยกเลิก p0@example.com" }).click();
  await expect(page.getByText("ยกเลิกคำเชิญของ p0@example.com แล้ว")).toBeVisible();
  await expect(page.getByRole("alert")).toBeHidden();
  await expect(emailField(page)).toHaveValue("one-more@example.com");
});

test("อ่านรายการใหม่ไม่สำเร็จ ลิงก์ที่เพิ่งสร้างยังอยู่", async ({ page, user }) => {
  await openMembers(user);
  await page.route("**/members", (route) => route.abort(), { times: 1 });
  await invite(page, "b@example.com");
  await expect(page.getByText("ข้อมูลด้านล่างอาจไม่ใช่ล่าสุด")).toBeVisible();
  await expectUsable(page);
  await page.getByRole("button", { name: "อ่านใหม่" }).click();
  await expect(page.getByText("ข้อมูลด้านล่างอาจไม่ใช่ล่าสุด")).toBeHidden();
  await expect(page.getByLabel("ลิงก์เชิญของ b@example.com")).toBeVisible();
  await expect(page.getByRole("list", { name: "คำเชิญที่รออยู่" })).toContainText("b@example.com");
});

test("session หมดอายุระหว่างจัดการ ไปล็อกอินแล้วกลับมาหน้าเดิม", async ({ page, user }) => {
  await openMembers(user);
  const url = page.url();
  await user.expireSession();
  await emailField(page).fill("b@example.com");
  await page.getByRole("button", { name: "เชิญ", exact: true }).click();
  await expect(googleLink(page)).toBeVisible();
  await googleLink(page).click();
  await expect(page).toHaveURL(url);
  await expect(emailField(page)).toBeVisible();
});

/** กลับมาที่แท็บนี้หลังไปทำอย่างอื่น */
const returnToTab = (page: Page) =>
  page.evaluate(`document.dispatchEvent(new Event("visibilitychange"))`);

async function pressTabUntil(page: Page, name: string | RegExp): Promise<void> {
  const button = page.getByRole("button", { name, exact: true });
  await expect(button).toBeEnabled();
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press("Tab");
    if (await button.evaluate((element) => element.matches(":focus"))) return;
  }
  await expect(button).toBeFocused();
}

for (const isOffline of [false, true]) {
  test(`ถูกเอาออกขณะเปิดหน้าค้างไว้ ข้อมูลเดิมหายจากจอ${isOffline ? " แม้อ่านใหม่ไม่สำเร็จ" : ""} (AC-8)`, async ({
    browser,
    page,
    user,
  }) => {
    const { member, person } = await teamOfTwo(user, browser);
    const other = await newUser(browser);
    await openMembers(other, "ทีมหมา");
    await member.page.goto(await invite(other.page, person.email));
    await joinButton(member.page).click();
    await member.page.getByRole("button", { name: /ทีมหมา/ }).click();
    await member.page.getByRole("link", { name: "ทีมแมว" }).click();
    await member.page.getByRole("link", { name: "สมาชิก" }).click();
    await expect(member.page.getByText("owner@example.com")).toBeVisible();

    await page.getByRole("button", { name: /เอาออก มานี/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "เอาออก" }).click();
    await expect(page.getByText("เอา มานี ออกแล้ว")).toBeVisible();

    if (isOffline) await member.page.route("**/api/v1/orgs/*", (route) => route.abort());
    await returnToTab(member.page);
    await expect(
      isOffline
        ? member.page.getByRole("button", { name: "ลองใหม่" })
        : member.page.getByRole("heading", { name: "ไม่พบองค์กรนี้" }),
    ).toBeVisible();
    await expect(member.page.getByText("owner@example.com")).toBeHidden();
    await expect(member.page.getByText("ทีมแมว")).toBeHidden();
  });
}

test("เข้าร่วม เอาออก และออกเอง ด้วยคีย์บอร์ดอย่างเดียว (AC-15)", async ({ browser, page, user }) => {
  await openMembers(user);
  const guests = [];
  for (const name of ["มานี", "ปิติ"]) {
    const guest = await newUser(browser);
    const email = newEmail();
    await guest.chooseAtGoogle({ email, name });
    await guest.page.goto(await invite(page, email));
    await googleLink(guest.page).focus();
    await guest.page.keyboard.press("Enter");
    await pressTabUntil(guest.page, /^เข้าร่วม$/);
    await guest.page.keyboard.press("Enter");
    await expect(guest.page.getByRole("heading", { name: "ทีมแมว", exact: true })).toBeFocused();
    guests.push(guest);
  }

  await page.reload();
  await pressTabUntil(page, /เอาออก มานี/);
  await page.keyboard.press("Enter");
  await pressTabUntil(page, "เอาออก");
  await page.keyboard.press("Enter");
  await expect(page.getByText("เอา มานี ออกแล้ว")).toBeFocused();

  const { page: last } = guests[1] as User;
  await last.keyboard.press("Tab");
  await last.keyboard.press("Enter");
  await pressTabUntil(last, "ออกจากองค์กร");
  await last.keyboard.press("Enter");
  await expect(last.getByRole("dialog").getByRole("button", { name: "ยกเลิก" })).toBeFocused();
  await last.keyboard.press("Tab");
  await last.keyboard.press("Enter");
  await expect(last).toHaveURL("/welcome");
});

test("กด Escape ซ้ำระหว่างเอาออก กล่องยังอยู่และบอกว่าไม่สำเร็จ", async ({ browser, page, user }) => {
  await teamOfTwo(user, browser);
  let fail = () => {};
  const failed = new Promise<void>((resolve) => {
    fail = resolve;
  });
  await page.route("**/members/*", async (route) => {
    await failed;
    await route.abort();
  });
  await page.getByRole("button", { name: /เอาออก มานี/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "เอาออก" }).click();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
  await expect(dialog.getByRole("button", { name: "กำลังเอาออก" })).toBeVisible();
  fail();
  await expect(dialog.getByRole("alert")).toContainText("ลองใหม่");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("ลิงก์ที่ถูกใช้แล้วหายจากหน้าของเจ้าของเมื่ออ่านรายการใหม่", async ({ browser, page, user }) => {
  await openMembers(user);
  const email = newEmail();
  const url = await invite(page, email);
  const guest = await newUser(browser);
  await guest.chooseAtGoogle({ email, name: "มานี" });
  await guest.page.goto(url);
  await googleLink(guest.page).click();
  await joinButton(guest.page).click();
  await expect(guest.page.getByRole("heading", { name: "ทีมแมว", exact: true })).toBeVisible();

  await page.getByRole("button", { name: `ยกเลิก ${email}` }).click();
  await expect(page.getByText("รายการเปลี่ยนไปแล้ว")).toBeVisible();
  await expect(page.getByLabel(/ลิงก์เชิญของ/)).toBeHidden();
  await expect(page.getByRole("list", { name: "รายชื่อสมาชิก" })).toContainText(email);
});

test("วางลิงก์ใหม่ระหว่างรอเข้าร่วม คำเชิญใหม่ไม่หาย", async ({ browser, page, user }) => {
  await openMembers(user);
  const email = newEmail();
  const first = await invite(page, email);
  const other = await newUser(browser);
  await openMembers(other, "ทีมหมา");
  const second = await invite(other.page, email);

  const guest = await newUser(browser);
  await guest.chooseAtGoogle({ email });
  await guest.page.goto(first);
  await googleLink(guest.page).click();
  let answer = () => {};
  const pasted = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await guest.page.route(
    "**/api/v1/invites/accept",
    async (route) => {
      await pasted;
      await route.continue();
    },
    { times: 1 },
  );
  await joinButton(guest.page).click();
  await guest.page.evaluate(`location.hash = "${new URL(second).hash}"`);
  await expect(guest.page.getByRole("heading", { name: "เข้าร่วม ทีมหมา" })).toBeVisible();
  const accepted = guest.page.waitForResponse("**/api/v1/me");
  answer();
  await accepted;
  await guest.page.reload();
  await joinButton(guest.page).click();
  await expect(guest.page.getByRole("heading", { name: "ทีมหมา", exact: true })).toBeVisible();
});

test("ลิงก์ถูกยกเลิกตอนกดเข้าร่วม บอกเหตุผลและ focus ที่หัวข้อ (AC-5)", async ({ browser, page, user }) => {
  await openMembers(user);
  const email = newEmail();
  const url = await invite(page, email);
  const guest = await newUser(browser);
  await guest.chooseAtGoogle({ email });
  await guest.page.goto(url);
  await googleLink(guest.page).click();
  await expect(joinButton(guest.page)).toBeVisible();
  await page.getByRole("button", { name: `ยกเลิก ${email}` }).click();
  await expect(page.getByText(`ยกเลิกคำเชิญของ ${email} แล้ว`)).toBeVisible();
  await joinButton(guest.page).click();
  await expect(guest.page.getByRole("heading", { name: "ลิงก์นี้ใช้ไม่ได้แล้ว" })).toBeFocused();
});
