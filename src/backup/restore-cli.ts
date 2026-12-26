import { resolve } from "node:path";
import { parseDatabaseUrl } from "./database.ts";
import { restoreBackup } from "./restore-backup.ts";
import { runCommand, SafeError } from "./stage.ts";

await runCommand(async () => {
  const [file, expectedSha256, identity] = process.argv.slice(2);
  if (!file || !expectedSha256 || !identity) {
    throw new SafeError("วิธีใช้: npm run backup:restore -- <ไฟล์สำรอง> <SHA-256> <ไฟล์กุญแจ>");
  }
  const target = parseDatabaseUrl("RESTORE_DATABASE_URL", process.env.RESTORE_DATABASE_URL);
  const { createdAt, commit } = await restoreBackup({
    file: resolve(file),
    expectedSha256: expectedSha256.toLowerCase(),
    identity: resolve(identity),
    target,
  });
  console.log(`กู้แล้ว จำนวนแถวตรงกับตอนสำรอง\nสำรองเมื่อ: ${createdAt}\nรุ่นของโค้ด: ${commit}`);
});
