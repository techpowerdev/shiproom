import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("หน้าแรกเปิดได้ ไม่ล้นจอ และผ่านการตรวจการเข้าถึง", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "ShipRoom" })).toBeVisible();

  const overflow = await page.evaluate(
    "document.documentElement.scrollWidth - document.documentElement.clientWidth",
  );
  expect(overflow).toBe(0);

  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
});
