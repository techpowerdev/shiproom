import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { type Context, Hono } from "hono";

type ErrorCode = "NOT_FOUND" | "INTERNAL";
type Env = { Variables: { requestId: string } };

function errorBody(c: Context<Env>, code: ErrorCode, message: string) {
  return { error: { code, message, request_id: c.get("requestId") } };
}

export function createApp(webRoot: string) {
  const app = new Hono<Env>();

  app.use(async (c, next) => {
    c.set("requestId", randomUUID());
    await next();
  });

  // ห้ามแตะฐานข้อมูลที่นี่ ไม่อย่างนั้นการตรวจสุขภาพจะปลุกฐานข้อมูลตลอด (ADR-0004)
  app.get("/healthz", (c) => c.json({ status: "ok" }));

  app.all("/api/*", (c) => c.json(errorBody(c, "NOT_FOUND", "ไม่พบสิ่งที่ขอ"), 404));

  app.use(
    "/assets/*",
    serveStatic({
      root: webRoot,
      // ชื่อไฟล์มีแฮชของเนื้อหา จึงเก็บไว้ได้ตลอด
      onFound: (_path, c) => c.header("Cache-Control", "public, max-age=31536000, immutable"),
    }),
  );
  app.get("/assets/*", (c) => c.text("ไม่พบไฟล์", 404));

  // หน้าเว็บเลือกหน้าเองจาก path ทุก path จึงได้ไฟล์เดียวกัน
  app.get("*", async (c) => {
    const html = await readFile(join(webRoot, "index.html"), "utf8");
    c.header("Cache-Control", "no-cache");
    return c.html(html);
  });

  app.onError((error, c) => {
    console.error(
      JSON.stringify({ level: "error", request_id: c.get("requestId"), error: error.stack }),
    );
    return c.json(errorBody(c, "INTERNAL", "ระบบผิดพลาด ลองใหม่อีกครั้ง"), 500);
  });

  return app;
}
