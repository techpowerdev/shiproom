import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { onExit } from "./clean-up.ts";
import { type Database, parseDatabaseUrl, withClient } from "./database.ts";
import { SafeError } from "./stage.ts";
import { POSTGRES_IMAGE, run } from "./tools.ts";

const START_TIMEOUT_MS = 60_000;

const readSql = (name: string) => readFile(new URL(`../db/${name}`, import.meta.url), "utf8");

/** เปิด Postgres ว่างในเครื่องที่มีบัญชีครบ ให้ลองกู้ แล้วทิ้งเมื่อจบ */
export async function withScratchDatabase<T>(work: (target: Database) => Promise<T>): Promise<T> {
  const password = randomBytes(24).toString("hex");
  const name = `shiproom-scratch-${randomBytes(6).toString("hex")}`;
  // ลบด้วยชื่อ เพราะอาจถูกสั่งหยุดก่อนรู้ว่า container เปิดเสร็จ
  const remove = onExit(() =>
    spawnSync("docker", ["rm", "--force", "--volumes", name], { stdio: "ignore" }),
  );
  try {
    // ไม่เก็บ log และไม่เขียนแถวที่ผิดพลาดลง log เพราะ log ของงานเป็นสาธารณะ
    await run(
      "docker",
      [
        ...["run", "--detach", "--rm", "--name", name, "--log-driver", "none"],
        ...["--publish", "127.0.0.1::5432", "--env", "POSTGRES_PASSWORD", POSTGRES_IMAGE],
        ...["-c", "log_min_messages=panic", "-c", "log_min_error_statement=panic"],
        ...["-c", "log_error_verbosity=terse", "-c", "fsync=off"],
      ],
      { env: { POSTGRES_PASSWORD: password } },
    );
    const address = (await run("docker", ["port", name, "5432/tcp"])).trim();
    const urlFor = (user: string) => `postgres://${user}:${password}@${address}/postgres`;

    const admin = parseDatabaseUrl("ฐานข้อมูลชั่วคราว", urlFor("postgres"));
    const setup = `${await readSql("setup-roles.sql")}\n${await readSql("setup-backup-role.sql")}`;
    const deadline = Date.now() + START_TIMEOUT_MS;
    for (;;) {
      try {
        await withClient(admin.client, (client) => client.query("SELECT 1"));
        break;
      } catch {
        if (Date.now() > deadline) throw new SafeError("ฐานข้อมูลชั่วคราวไม่พร้อมใช้งาน");
        await sleep(250);
      }
    }
    await withClient(admin.client, (client) =>
      client.query(setup.replace(/'CHANGE_ME_\w+'/g, `'${password}'`)),
    );
    return await work(parseDatabaseUrl("ฐานข้อมูลชั่วคราว", urlFor("shiproom_migrate")));
  } finally {
    remove();
  }
}
