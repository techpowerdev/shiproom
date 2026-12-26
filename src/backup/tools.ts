import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { onExit } from "./clean-up.ts";

// ล็อกด้วย digest เพราะแท็กถูกย้ายได้ รุ่นหลักต้องไม่ต่ำกว่าฐานข้อมูลต้นทาง
export const POSTGRES_MAJOR = 17;
export const POSTGRES_IMAGE =
  "postgres:17@sha256:00bac32e99d4924150fa2a55aa5ae7ef0cea493b04f9484af55219ca20152a57";

// ส่งต่อเฉพาะค่าที่เครื่องมือต้องใช้ ความลับของขั้นหนึ่งจึงไม่ไปถึงเครื่องมือของอีกขั้น
const SHARED_ENV = ["PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT", "HTTPS_PROXY", "NO_PROXY"];

type Options = { env?: Record<string, string>; outputFile?: string };

/** รันเครื่องมือและคืน stdout โดยทิ้ง stderr เพราะอาจมีข้อมูลลูกค้าหรือที่อยู่ฐานข้อมูล */
export async function run(command: string, args: string[], options: Options = {}): Promise<string> {
  const env = { ...options.env };
  for (const name of SHARED_ENV) if (process.env[name]) env[name] = process.env[name];
  const output = options.outputFile ? await open(options.outputFile, "wx", 0o600) : null;
  try {
    const child = spawn(command, args, { env, stdio: ["ignore", output?.fd ?? "pipe", "ignore"] });
    const stop = onExit(() => child.kill());
    let stdout = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
    });
    try {
      await new Promise<void>((resolve, reject) => {
        child.on("error", reject);
        child.on("close", (code) => {
          if (code === 0) resolve();
          else reject(Object.assign(new Error(command), { code: `EXIT_${code}` }));
        });
      });
    } finally {
      stop();
    }
    return stdout;
  } finally {
    await output?.close();
  }
}

/** รัน pg_dump หรือ pg_restore จาก image โดยเห็นเฉพาะโฟลเดอร์ที่ให้ */
export function runPostgresTool(
  tool: "pg_dump" | "pg_restore",
  args: string[],
  { dir, env = {}, outputFile }: Options & { dir: string },
): Promise<string> {
  const docker = [
    // --init เพื่อให้หยุดเมื่อได้สัญญาณ และไม่ให้ Docker เก็บผลลัพธ์ไว้ในเครื่อง
    ...["run", "--rm", "--init", "--log-driver", "none", "--network", "host"],
    ...["--user", `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`],
    ...["--volume", `${dir}:${dir}`],
    // ใส่แค่ชื่อตัวแปร Docker อ่านค่าเอง รหัสจึงไม่อยู่ใน argument
    ...Object.keys(env).flatMap((name) => ["--env", name]),
  ];
  return run("docker", [...docker, POSTGRES_IMAGE, tool, ...args], { env, outputFile });
}

export async function sha256(file: string): Promise<string> {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}
