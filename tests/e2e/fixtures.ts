import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page, type Route } from "@playwright/test";
import { TEST_IP_HEADER } from "../support/browser.ts";
import { FAKE_CHOICE_COOKIE } from "../support/fake-google.ts";

export { expect };
export const FAKE_GOOGLE_URL = "http://127.0.0.1:3101";
export const ALLOWED_EMAIL = "owner@example.com";

type Person = { sub?: string; email?: string; name?: string };

/** ผู้ใช้ใหม่ทุกเทสต์ ที่มี IP ของตัวเอง เทสต์จึงรันพร้อมกันได้โดยไม่แย่งโควตา */
export class User {
  readonly page: Page;
  constructor(page: Page) {
    this.page = page;
  }

  /** เลือกบัญชีที่ Google จะส่งกลับมา หรือกดยกเลิก */
  async chooseAtGoogle(choice: "cancel" | Person): Promise<void> {
    const account = { sub: randomUUID(), email: ALLOWED_EMAIL, name: "สมหญิง ใจดี" };
    await this.page.context().addCookies([
      {
        name: FAKE_CHOICE_COOKIE,
        value:
          choice === "cancel"
            ? "cancel"
            : encodeURIComponent(JSON.stringify({ ...account, ...choice })),
        url: FAKE_GOOGLE_URL,
      },
    ]);
  }

  async signIn(person: Person = {}, path = "/"): Promise<void> {
    await this.chooseAtGoogle(person);
    await this.page.goto(path);
    await this.page.getByRole("link", { name: "เข้าสู่ระบบด้วย Google" }).click();
  }

  async createOrg(name: string): Promise<void> {
    await this.page.getByLabel("ชื่อองค์กร").fill(name);
    await this.page.getByRole("button", { name: "สร้างองค์กร", exact: true }).click();
    await expect(this.page.getByRole("heading", { name })).toBeVisible();
  }

  async expireSession(): Promise<void> {
    await this.page.context().clearCookies({ name: "__Host-session" });
  }
}

export const test = base.extend<{ user: User }>({
  extraHTTPHeaders: async ({ browserName: _ }, use) => {
    const part = () => Math.floor(Math.random() * 256);
    await use({ [TEST_IP_HEADER]: `10.${part()}.${part()}.${part()}` });
  },
  user: async ({ page }, use) => {
    await use(new User(page));
  },
});

export async function expectUsable(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    "document.documentElement.scrollWidth - document.documentElement.clientWidth",
  );
  expect(overflow).toBe(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
}

/**
 * ดักคำขอแรกที่ตรงกับ url แล้วปล่อยคำขอต่อไปตามปกติ
 * ไม่ใช้ `times: 1` เพราะ Playwright จะปิดการดักทันทีหลังคำขอแรก ชนกับคำขอถัดไปของหน้าเว็บแล้วค้างเป็นบางครั้ง
 */
export async function routeOnce(
  page: Page,
  url: string,
  handler: (route: Route) => Promise<void>,
): Promise<void> {
  if (process.env.E2E_TIMES) return void (await page.route(url, handler, { times: 1 }));
  let isUsed = false;
  await page.route(url, (route) => {
    if (isUsed) return route.fallback();
    isUsed = true;
    return handler(route);
  });
}
