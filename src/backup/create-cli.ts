import { createBackup, readBackupConfig } from "./create-backup.ts";
import { runCommand } from "./stage.ts";

await runCommand(async () => {
  const config = readBackupConfig(process.env);
  const { key, sha256 } = await createBackup(config);
  // log เป็นสาธารณะ พิมพ์ได้เฉพาะค่าเหล่านี้
  console.log(`สำรองและลองกู้แล้ว\nไฟล์: ${key}\nSHA-256: ${sha256}\nกุญแจ: ${config.recipient}`);
});
