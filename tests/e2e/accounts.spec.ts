import { randomUUID } from "node:crypto";
import { expect, expectUsable, test, User } from "./fixtures.ts";

test("เข้าสู่ระบบครั้งแรก สร้างองค์กร แล้วออกจากระบบ ด้วยคีย์บอร์ดอย่างเดียว (AC-2, AC-8)", async ({
  page,
  user,
}) => {
  await user.chooseAtGoogle({});
  await page.goto("/");
  await expect(page).toHaveURL("/sign-in");
  await expectUsable(page);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL("/welcome");
  await expect(page.getByRole("heading", { name: "ตั้งชื่อองค์กร" })).toBeVisible();
  await expectUsable(page);
  const input = page.getByLabel("ชื่อองค์กร");
  for (let i = 0; i < 6; i++) {
    if (await input.evaluate((element) => element.matches(":focus"))) break;
    await page.keyboard.press("Tab");
  }
  await page.keyboard.press("Enter");
  await expect(page.getByText("ใส่ชื่อองค์กร")).toBeVisible();
  await expect(input).toBeFocused();
  await expectUsable(page);
  await page.keyboard.type("ทีมแมว");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(/\/o\/[\w-]{36}$/);
  await expect(page.getByRole("heading", { name: "ทีมแมว" })).toBeFocused();
  await expect(page.getByText("บทบาทของคุณ: เจ้าของ")).toBeVisible();
  await expect(page).toHaveTitle("ทีมแมว | ShipRoom");

  const account = page.getByRole("button", { name: "บัญชี สมหญิง ใจดี" });
  await account.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("owner@example.com")).toBeVisible();
  await expectUsable(page);
  await page.keyboard.press("Escape");
  await expect(page.getByText("owner@example.com")).toBeHidden();
  await expect(account).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/sign-in");

  await page.goBack().catch(() => {});
  await page.goto("/");
  await expect(page).toHaveURL("/sign-in");
});

test("กลับไปหน้าที่เปิดไว้หลังล็อกอิน (AC-1)", async ({ page, user }) => {
  await user.signIn();
  await user.createOrg("ทีม");
  const orgUrl = `${page.url()}?from=link#top`;
  await user.expireSession();

  await page.goto("about:blank");
  await page.goto(orgUrl);
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  await page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" }).click();
  await expect(page).toHaveURL(orgUrl);
});

test("อีเมลที่ไม่ได้รับอนุญาตเห็นว่าต้องขอคำเชิญ และออกจากระบบได้ (AC-3)", async ({ page, user }) => {
  await user.signIn({ email: "guest@example.com" }, "/o/some-org");
  await expect(page).toHaveURL("/welcome");
  await expect(
    page.getByText("บัญชี guest@example.com ยังไม่มีองค์กร ขอลิงก์เชิญจากเจ้าขององค์กร"),
  ).toBeVisible();
  await expect(page.getByLabel("ชื่อองค์กร")).toBeHidden();
  await expectUsable(page);
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page).toHaveURL("/sign-in");
});

test("สร้างครบ 5 องค์กรแล้วไม่มีปุ่มสร้าง (AC-3)", async ({ page, user }) => {
  await user.signIn();
  for (let i = 1; i <= 5; i++) {
    await user.createOrg(`ทีม ${i}`);
    if (i < 5) await page.goto("/welcome");
  }
  await page.getByRole("button", { name: /สลับองค์กร/ }).click();
  await expect(page.getByRole("link", { name: "ทีม 1" })).toBeVisible();
  await expect(page.getByRole("link", { name: "+ สร้างองค์กร" })).toBeHidden();
  await page.goto("/welcome");
  await expect(page.getByRole("heading", { name: "สร้างองค์กรครบ 5 องค์กรแล้ว" })).toBeVisible();
  await expect(page.getByLabel("ชื่อองค์กร")).toBeHidden();
});

test("สลับองค์กร และเปิดเว็บใหม่ได้องค์กรล่าสุด (AC-13)", async ({ page, user }) => {
  await user.signIn();
  await user.createOrg("ทีมหนึ่ง");
  const first = page.url();
  await page.getByRole("button", { name: /สลับองค์กร/ }).click();
  await page.getByRole("link", { name: "+ สร้างองค์กร" }).click();
  await user.createOrg(`ทีมสองที่ชื่อยาวมาก${"ก".repeat(60)}`);
  await expectUsable(page);

  await page.getByRole("button", { name: /สลับองค์กร/ }).click();
  await expect(page.locator("[aria-current=page]")).toContainText("ทีมสอง");
  await expectUsable(page);
  await page.getByRole("link", { name: "ทีมหนึ่ง" }).click();
  await expect(page).toHaveURL(first);
  await expect(page.getByRole("heading", { name: "ทีมหนึ่ง" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /ทีมสอง/ })).toBeHidden();
  await expect(page.getByRole("link", { name: "ทีมหนึ่ง" })).toBeHidden();

  await page.goto("/");
  await expect(page).toHaveURL(first);
});

test("องค์กรล่าสุดที่ไม่ได้เป็นสมาชิกแล้วถูกข้าม (AC-13)", async ({ page, user }) => {
  await user.signIn();
  await user.createOrg("ทีม");
  const url = page.url();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((name) => name.startsWith("last-org:"));
    localStorage.setItem(key ?? "", "11111111-1111-4111-8111-111111111111");
  });
  await page.goto("/");
  await expect(page).toHaveURL(url);
});

test("องค์กรของคนอื่นและหน้าที่ไม่มีบอกว่าไม่พบ", async ({ page, user }) => {
  await user.signIn();
  await user.createOrg("ทีม");
  await page.goto("/o/11111111-1111-4111-8111-111111111111");
  await expect(page.getByRole("heading", { name: "ไม่พบองค์กรนี้" })).toBeVisible();
  await expectUsable(page);
  await page.goto("/nothing");
  await expect(page.getByRole("heading", { name: "ไม่พบหน้านี้" })).toBeVisible();
  await page.getByRole("link", { name: "ไปองค์กรของฉัน" }).click();
  await expect(page.getByRole("heading", { name: "ทีม" })).toBeVisible();
});

test("ยกเลิกที่ Google เห็นเหตุผล แล้วลองใหม่กลับหน้าเดิม (AC-14)", async ({ page, user }) => {
  const sub = randomUUID();
  await user.signIn({ sub });
  await user.createOrg("ทีม");
  const orgUrl = page.url();
  await user.expireSession();
  await page.goto(orgUrl);
  const button = page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" });
  await user.chooseAtGoogle("cancel");
  await button.click();
  await expect(page.getByRole("alert")).toHaveText("ยังไม่ได้เข้าสู่ระบบ ลองใหม่ได้");
  await expectUsable(page);
  await user.chooseAtGoogle({ sub });
  await button.click();
  await expect(page).toHaveURL(orgUrl);
});

test("ล็อกอินซ้ำไม่สำเร็จ คนที่ล็อกอินอยู่ใช้งานต่อได้ (AC-14)", async ({ page, user }) => {
  await user.signIn();
  await user.createOrg("ทีม");
  const path = new URL(page.url()).pathname;
  await page.goto(`/sign-in?error=google_unavailable&next=${path}`);
  await expect(page.getByRole("alert")).toContainText("เชื่อมต่อ Google ไม่ได้");
  await page.getByRole("link", { name: "ใช้งานต่อ" }).click();
  await expect(page.getByRole("heading", { name: "ทีม" })).toBeVisible();
});

test("ข้อความและลิงก์ใน URL ที่ถูกแต่งไม่ถูกนำมาใช้ (AC-1, AC-14)", async ({ page }) => {
  await page.goto("/sign-in?error=โทรหาเรา&next=https://evil.example/");
  await expect(page.getByRole("alert")).toHaveText("เข้าสู่ระบบไม่สำเร็จ ลองใหม่อีกครั้ง");
  await expect(page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" })).toHaveAttribute(
    "href",
    "/api/v1/auth/google?next=%2F",
  );
});

test("Session หมดอายุระหว่างพิมพ์ชื่อ คนเดิมได้ชื่อคืน คนอื่นไม่เห็น (AC-12)", async ({ page, user }) => {
  await user.signIn();
  await page.getByLabel("ชื่อองค์กร").fill("ชื่อที่พิมพ์ค้าง");
  await user.expireSession();
  await page.getByRole("button", { name: "สร้างองค์กร", exact: true }).click();
  await expect(page).toHaveURL("/sign-in?next=%2Fwelcome");
  await page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" }).click();
  await expect(page.getByLabel("ชื่อองค์กร")).toHaveValue("ชื่อที่พิมพ์ค้าง");

  await user.expireSession();
  await user.signIn({ name: "คนอื่น" });
  await expect(page.getByLabel("ชื่อองค์กร")).toHaveValue("");
});

test("สร้างสำเร็จแต่คำตอบหาย แล้วกดใหม่ได้องค์กรเดิม ถ้าแก้ชื่อจะถามก่อน (AC-11)", async ({ page, user }) => {
  await user.signIn();
  const submit = page.getByRole("button", { name: "สร้างองค์กร", exact: true });
  const name = page.getByLabel("ชื่อองค์กร");
  // ให้เซิร์ฟเวอร์ทำงานจนเสร็จ แต่เบราว์เซอร์ไม่ได้คำตอบ
  await page.route(
    "**/api/v1/orgs",
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await name.fill("ชื่อแรก");
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("ตรวจการเชื่อมต่อแล้วลองใหม่");
  await expect(name).toHaveValue("ชื่อแรก");

  await page.reload();
  await name.fill("ชื่อใหม่");
  await submit.click();
  await expect(page.getByText("องค์กร ชื่อแรก สร้างแล้ว")).toBeVisible();
  await expectUsable(page);
  await page.getByRole("button", { name: "สร้างอีกองค์กรชื่อ ชื่อใหม่" }).click();
  await expect(page.getByRole("heading", { name: "ชื่อใหม่" })).toBeVisible();
  await page.getByRole("button", { name: /สลับองค์กร/ }).click();
  await expect(page.getByRole("link", { name: /ชื่อแรก|ชื่อใหม่/ })).toHaveCount(2);
});

test("กดสร้างสองครั้งติดกันได้องค์กรเดียว (AC-11)", async ({ page, user }) => {
  await user.signIn();
  await page.getByLabel("ชื่อองค์กร").fill("ทีมเดียว");
  await page.getByRole("button", { name: "สร้างองค์กร", exact: true }).dblclick();
  await expect(page.getByRole("heading", { name: "ทีมเดียว" })).toBeVisible();
  await page.getByRole("button", { name: /สลับองค์กร/ }).click();
  await expect(page.getByRole("link", { name: "ทีมเดียว" })).toHaveCount(1);
});

test("ออกจากระบบไม่สำเร็จต้องไม่บอกว่าออกแล้ว", async ({ page, user }) => {
  await user.signIn();
  await page.route("**/sign-out", (route) => route.abort());
  await page.getByRole("button", { name: /บัญชี/ }).click();
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page.getByRole("alert")).toContainText("ยังไม่ได้ออกจากระบบ");
  await expect(page).toHaveURL("/welcome");
});

test("เปิดข้อมูลไม่สำเร็จแล้วกดลองใหม่ได้", async ({ page, user }) => {
  await page.route("**/api/v1/me", (route) => route.abort(), { times: 1 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "เปิดหน้านี้ไม่สำเร็จ" })).toBeVisible();
  await expectUsable(page);
  await page.getByRole("button", { name: "ลองใหม่" }).click();
  await expect(page).toHaveURL("/sign-in");

  await user.signIn();
  await user.createOrg("ทีม");
  await page.route("**/api/v1/orgs/*", (route) => route.abort(), { times: 1 });
  await page.reload();
  await page.getByRole("button", { name: "ลองใหม่" }).click();
  await expect(page.getByRole("heading", { name: "ทีม" })).toBeVisible();
});

test("โหมดมืดยังอ่านได้", async ({ page, user }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await user.signIn();
  await expect(page.getByRole("heading", { name: "ตั้งชื่อองค์กร" })).toBeVisible();
  await page.getByRole("button", { name: /บัญชี/ }).click();
  await expectUsable(page);
});

test("เปลี่ยนบัญชีในอีกแท็บแล้ว แท็บเดิมไม่สร้างองค์กรให้ผิดคน (AC-12)", async ({ page, user }) => {
  await user.signIn({ name: "คนแรก" });
  await page.getByLabel("ชื่อองค์กร").fill("ของคนแรก");
  const otherTab = new User(await page.context().newPage());
  await user.expireSession();
  await otherTab.signIn({ name: "คนที่สอง" });
  await expect(otherTab.page).toHaveURL("/welcome");

  await page.getByRole("button", { name: "สร้างองค์กร", exact: true }).click();
  await expect(page.getByRole("button", { name: "บัญชี คนที่สอง" })).toBeVisible();
  await expect(page.getByLabel("ชื่อองค์กร")).toHaveValue("");
  await expect(page.getByRole("button", { name: /องค์กร/ })).toHaveCount(1);
});

test("กลับมาที่แท็บเดิมหลังออกจากระบบในอีกแท็บ ไม่เห็นข้อมูลของคนเดิม", async ({ page, user }) => {
  await user.signIn();
  await user.createOrg("ทีม");
  await user.expireSession();
  await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByText("ทีม")).toBeHidden();
});

test("พิมพ์ต่อระหว่างรอผลไม่ทำให้ร่างเก่ากลับมา (AC-11)", async ({ page, user }) => {
  await user.signIn();
  await page.route("**/api/v1/me", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  const input = page.getByLabel("ชื่อองค์กร");
  await input.fill("ทีม");
  await input.press("Enter");
  await input.pressSequentially("ก", { timeout: 200 }).catch(() => {});
  await expect(page.getByRole("heading", { name: "ทีม" })).toBeVisible();
  await page.goto("/welcome");
  await expect(page.getByLabel("ชื่อองค์กร")).toHaveValue("");
});

test("ไปหน้าอื่นระหว่างรอสร้าง ไม่ถูกดึงกลับ", async ({ page, user }) => {
  await user.signIn();
  await user.createOrg("ทีมเดิม");
  const original = page.url();
  await page.goto("/welcome");
  let finish = () => {};
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/api/v1/orgs", async (route) => {
    await held;
    await route.continue();
  });
  await page.getByLabel("ชื่อองค์กร").fill("ทีมใหม่");
  await page.getByRole("button", { name: "สร้างองค์กร", exact: true }).click();
  await page.getByRole("link", { name: "กลับไปองค์กรของฉัน" }).click();
  await expect(page.getByRole("heading", { name: "ทีมเดิม" })).toBeVisible();
  finish();
  await page.getByRole("button", { name: /สลับองค์กร/ }).click();
  await expect(page.getByRole("link", { name: "ทีมใหม่" })).toBeVisible();
  await expect(page).toHaveURL(original);
});

test("เมนูที่เปิดระหว่างโหลดไม่ปิดเอง และเลือกองค์กรเดิมแล้ว focus กลับที่ปุ่ม (AC-8)", async ({ page, user }) => {
  await user.signIn();
  await user.createOrg("ทีมหนึ่ง");
  await page.goto("/welcome");
  await user.createOrg("ทีมสอง");
  const button = page.getByRole("button", { name: /สลับองค์กร/ });
  let finish = () => {};
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/api/v1/orgs/*", async (route) => {
    await held;
    await route.continue();
  });
  await button.click();
  await page.getByRole("link", { name: "ทีมหนึ่ง" }).click();
  await expect(page.getByText("กำลังโหลด")).toBeVisible();
  await button.click();
  finish();
  await expect(page.getByRole("heading", { name: "ทีมหนึ่ง" })).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");

  await page.getByRole("link", { name: "ทีมหนึ่ง" }).click();
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(button).toBeFocused();

  await page.goto(`${page.url()}?from=link#top`);
  await button.click();
  await page.getByRole("link", { name: "ทีมหนึ่ง" }).click();
  await expect(button).toBeFocused();
});

test("เปิดหน้าล็อกอินทั้งที่ล็อกอินแล้ว ไปหน้าที่ตั้งใจไว้ (AC-1)", async ({ page, user }) => {
  await user.signIn();
  await user.createOrg("ทีมหนึ่ง");
  const first = new URL(page.url()).pathname;
  await page.goto("/welcome");
  await user.createOrg("ทีมสอง");
  await page.goto(`/sign-in?next=${first}`);
  await expect(page).toHaveURL(first);
  await page.goto("/sign-in?next=/sign-in");
  await expect(page).toHaveURL(first);
});

test("องค์กรในรายชื่อที่เข้าไม่ได้แล้ว ไม่พาวนกลับมาที่เดิม (AC-13)", async ({ page, user }) => {
  await user.signIn();
  await user.createOrg("ทีม");
  const url = page.url();
  const gone = "11111111-1111-4111-8111-111111111111";
  await page.route(
    "**/api/v1/me",
    async (route) => {
      const response = await route.fetch();
      const me = await response.json();
      me.orgs = [{ id: gone, name: "ที่ออกมาแล้ว", role: "member" }];
      await route.fulfill({ response, json: me });
    },
    { times: 1 },
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "ไม่พบองค์กรนี้" })).toBeVisible();
  await expect(page.getByRole("button", { name: "เลือกองค์กร" })).toBeVisible();
  await page.getByRole("link", { name: "ไปองค์กรของฉัน" }).click();
  await expect(page).toHaveURL(url);
});

test("สลับแท็บระหว่างโหลด แล้วเน็ตหลุด ไม่ทำให้หน้าค้าง", async ({ page }) => {
  let calls = 0;
  let finish = () => {};
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/api/v1/me", async (route) => {
    if (++calls > 1) return route.abort();
    await held;
    await route.continue();
  });
  await page.goto("/");
  await expect(page.getByText("กำลังโหลด")).toBeVisible();
  await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
  finish();
  await expect(page).toHaveURL("/sign-in");
});

test("เปลี่ยนบัญชีในอีกแท็บแล้วกลับมา เห็นข้อมูลของบัญชีใหม่", async ({ page, user }) => {
  await user.signIn({ name: "คนแรก" });
  await user.createOrg("ของคนแรก");
  const otherTab = new User(await page.context().newPage());
  await user.expireSession();
  await otherTab.signIn({ name: "คนที่สอง" });
  await expect(otherTab.page).toHaveURL("/welcome");
  await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");
  await expect(page).toHaveURL("/welcome");
  await expect(page.getByRole("button", { name: "บัญชี คนที่สอง" })).toBeVisible();
  await expect(page.getByText("ของคนแรก")).toBeHidden();
});

test("เปิดหน้าขององค์กรด้วย path ที่ลงท้ายด้วย / ได้", async ({ page, user }) => {
  await user.signIn();
  await user.createOrg("ทีมแมว");
  const orgUrl = page.url();
  await page.goto(`${orgUrl}/`);
  await expect(page.getByRole("heading", { name: "ทีมแมว", exact: true })).toBeVisible();
  await page.goto(`${orgUrl}/members/`);
  await expect(page.getByRole("heading", { name: "สมาชิก", exact: true })).toBeVisible();
  await page.goto(`${orgUrl}/unknown`);
  await expect(page.getByRole("heading", { name: "ไม่พบหน้านี้" })).toBeVisible();
});
