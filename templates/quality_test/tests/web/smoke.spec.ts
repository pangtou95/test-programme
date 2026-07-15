import { expect, test } from "@playwright/test";
import { readQualityConfig, webPages } from "../config";

const config = readQualityConfig();
test.describe("Web Smoke", () => {
  for (const target of webPages(config)) {
    test(`@smoke opens ${target.name}`, async ({ page }) => {
      test.skip(!config.web.enabled, "web target is disabled");

      const response = await page.goto(target.path);
      expect(response, `No document response for ${target.path}`).not.toBeNull();
      expect(response?.status(), `Unexpected status for ${target.path}`).toBeLessThan(400);
      await expect(page.locator("body")).toBeVisible();

      const requiredText = target.requiredText || config.web.requiredText;
      if (requiredText) {
        await expect(page.locator("body")).toContainText(requiredText);
      }
    });
  }
});
