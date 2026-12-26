import { spawnSync } from "node:child_process";
import { configDefaults, defineConfig } from "vitest/config";

const works = (command: string, args: string[]) =>
  spawnSync(command, args, { stdio: "ignore" }).status === 0;

// เทสต์สำรองข้อมูลต้องมี Docker, age และ aws ใน CI รันเสมอ ในเครื่องที่ไม่มีจะข้ามและบอกให้รู้
const canTestBackup =
  Boolean(process.env.CI) ||
  (works("docker", ["info"]) && works("age", ["--version"]) && works("aws", ["--version"]));
if (!canTestBackup) console.warn("ข้าม tests/backup เพราะไม่มี Docker, age หรือ aws ในเครื่องนี้");

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: [...configDefaults.exclude, ...(canTestBackup ? [] : ["tests/backup/**"])],
    globalSetup: "tests/support/database-setup.ts",
  },
});
