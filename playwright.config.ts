import { defineConfig } from "@playwright/test";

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
      APP_ENV: "test",
      APP_URL: `http://localhost:${PORT}`,
      PORT: String(PORT),
      // ยังไม่มีเทสต์ที่ล็อกอินผ่านหน้าจอ ค่าจึงมีไว้ให้เซิร์ฟเวอร์เริ่มได้เท่านั้น
      GOOGLE_CLIENT_ID: "test-client",
      GOOGLE_CLIENT_SECRET: "test-secret",
    },
  },
});
