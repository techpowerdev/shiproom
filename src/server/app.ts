import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type pg from "pg";
import { AccessDeniedError } from "../db/invites.ts";
import { BusyError, ProjectNotFoundError } from "../db/projects.ts";
import { OrgNotFoundError } from "../db/with-org.ts";
import { createApi } from "./api.ts";
import { clientIp } from "./client-ip.ts";
import type { Config } from "./config.ts";
import { ApiError, errorResponse } from "./errors.ts";
import { mcpRoutes } from "./mcp.ts";
import { rejectCrossSite, securityHeaders } from "./request-guards.ts";
import type { AppEnv } from "./types.ts";

const NOT_FOUND_MESSAGE = "ไม่พบสิ่งที่ขอ";
const MAX_BODY_BYTES = 64 * 1024;
const BUSY_RETRY_SECONDS = 2;

export type AppDependencies = { config: Config; pool: pg.Pool; webRoot: string };

export function createApp({ config, pool, webRoot }: AppDependencies) {
  const app = new Hono<AppEnv>();

  app.use(async (c, next) => {
    c.set("requestId", randomUUID());
    await next();
  });
  app.use(securityHeaders);

  // ห้ามแตะฐานข้อมูลที่นี่ ไม่อย่างนั้นการตรวจสุขภาพจะปลุกฐานข้อมูลตลอด (ADR-0004)
  app.get("/healthz", (c) => c.json({ status: "ok" }));

  const limitBody = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: () => {
      throw new ApiError("VALIDATION_FAILED", "ข้อมูลที่ส่งมาใหญ่เกินไป");
    },
  });
  app.route("/mcp", mcpRoutes({ config, pool, limitBody }));

  app.use(rejectCrossSite(config.appUrl));
  app.use(limitBody);
  app.use("/api/*", async (c, next) => {
    c.set("clientIp", clientIp(c, config.clientIpHeader));
    await next();
  });
  app.route("/api/v1", createApi({ config, pool }));
  app.all("/api/*", (c) => errorResponse(c, "NOT_FOUND", NOT_FOUND_MESSAGE));

  // โปรแกรมที่ต่อ /mcp โดยไม่มี token มาหาข้อมูล OAuth ที่นี่ ต้องไม่ได้หน้าเว็บ
  app.all("/.well-known/*", (c) => errorResponse(c, "NOT_FOUND", NOT_FOUND_MESSAGE));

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
    if (error instanceof ApiError) {
      return errorResponse(c, error.code, error.message, error.details);
    }
    // ตอบเหมือน path ที่ไม่มีอยู่ เพื่อไม่บอกว่าองค์กรหรือโปรเจกต์นั้นมีจริง
    if (error instanceof OrgNotFoundError || error instanceof ProjectNotFoundError) {
      return errorResponse(c, "NOT_FOUND", NOT_FOUND_MESSAGE);
    }
    if (error instanceof AccessDeniedError) {
      switch (error.reason) {
        case "signed_out":
          return errorResponse(c, "UNAUTHENTICATED", "ยังไม่ได้เข้าสู่ระบบ");
        case "not_found":
          return errorResponse(c, "NOT_FOUND", NOT_FOUND_MESSAGE);
        case "forbidden":
          return errorResponse(c, "FORBIDDEN", "เฉพาะเจ้าขององค์กรทำได้");
      }
    }
    if (error instanceof BusyError || isLockTimeout(error)) {
      c.header("Retry-After", String(BUSY_RETRY_SECONDS));
      return errorResponse(c, "BUSY", "มีคำสั่งอื่นกำลังทำงานอยู่ รอสักครู่แล้วลองใหม่");
    }
    console.error(
      JSON.stringify({ level: "error", request_id: c.get("requestId"), error: error.stack }),
    );
    return errorResponse(c, "INTERNAL", "ระบบผิดพลาด ลองใหม่อีกครั้ง");
  });

  return app;
}

// รอล็อกนานเกิน lock_timeout ทั้งคำสั่งถูกยกเลิกแล้ว จึงส่งใหม่ได้
const isLockTimeout = (error: Error) => "code" in error && error.code === "55P03";
