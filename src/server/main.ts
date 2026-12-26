import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { assertSafeRole } from "../db/assert-safe-role.ts";
import { createPool } from "../db/pool.ts";
import { createApp } from "./app.ts";
import { startCleanUp } from "./clean-up.ts";
import { readConfig } from "./config.ts";

const config = readConfig(process.env);
const pool = createPool(config.databaseUrl);
await assertSafeRole(pool);
startCleanUp(pool);
const webRoot = fileURLToPath(new URL("../../dist/web", import.meta.url));
const app = createApp({ config, pool, webRoot });

const server = serve({ fetch: app.fetch, port: config.port }, ({ port }) => {
  console.log(JSON.stringify({ level: "info", event: "started", app_env: config.appEnv, port }));
});

// ผู้ให้บริการส่งสัญญาณนี้ก่อนปิดเครื่อง ให้คำขอที่ค้างอยู่จบก่อน
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => server.close(() => pool.end().then(() => process.exit(0))));
}
