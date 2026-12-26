import { defineConfig } from "@playwright/test";
import { FAKE_GOOGLE_URL } from "./tests/e2e/fixtures.ts";
import { TEST_ENV } from "./tests/support/app.ts";

const PORT = 3100;

export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "phone", use: { viewport: { width: 360, height: 740 }, hasTouch: true } },
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: "node --env-file-if-exists=.env tests/support/e2e-server.ts",
    url: `http://localhost:${PORT}/healthz`,
    env: {
      ...TEST_ENV,
      APP_URL: `http://localhost:${PORT}`,
      PORT: String(PORT),
      TEST_GOOGLE_ISSUER_URL: FAKE_GOOGLE_URL,
    },
  },
});
