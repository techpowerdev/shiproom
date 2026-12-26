import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import type { bodyLimit } from "hono/body-limit";
import type pg from "pg";
import { type AgentIdentity, authenticateAgent } from "../db/agents.ts";
import { clientIp } from "./client-ip.ts";
import type { Config } from "./config.ts";
import { ApiError } from "./errors.ts";
import { RateLimiter } from "./rate-limit.ts";
import { readAgentTokenHash } from "./tokens.ts";
import type { AppEnv } from "./types.ts";

const REQUESTS_PER_AGENT = 120;
const INVALID_TOKENS_PER_IP = 60;
const INSTRUCTIONS = "ต่อกับ ShipRoom แล้ว แต่ยังไม่มีเครื่องมือให้ใช้ จึงยังรับงานจากที่นี่ไม่ได้";

type McpOptions = { config: Config; pool: pg.Pool; limitBody: ReturnType<typeof bodyLimit> };

/**
 * ทางเข้าของ agent ใช้ token เท่านั้น ไม่ดูคุกกี้
 * ต้องอยู่ก่อนด่าน Origin ของหน้าเว็บ เพราะ agent ไม่ส่ง Origin
 */
export function mcpRoutes({ config, pool, limitBody }: McpOptions) {
  const routes = new Hono<AppEnv>();
  const perToken = new RateLimiter(REQUESTS_PER_AGENT);
  const invalidPerIp = new RateLimiter(INVALID_TOKENS_PER_IP);
  const handler = createMcpHandler(
    () => new McpServer({ name: "shiproom", version: "1" }, { instructions: INSTRUCTIONS }),
    {
      responseMode: "json",
      // การเชื่อมต่อค้างจะอยู่ต่อหลัง token ถูกยกเลิก และทำให้ระบบไม่ได้หลับ
      maxSubscriptions: 0,
      // ข้อความของไลบรารีอาจมีเนื้อหาของคำขอ จึงเก็บแค่ชนิด
      logger: { debug() {}, warn() {} },
      onerror: ({ name }) => {
        console.error(JSON.stringify({ level: "warn", event: "mcp", error: name }));
      },
    },
  );

  routes.use(async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store, no-transform");
  });

  routes.all("/", async (c, next) => {
    const origin = c.req.header("Origin");
    if (origin !== undefined && origin !== config.appUrl.origin) {
      throw new ApiError("FORBIDDEN", "เว็บอื่นเรียกที่นี่ไม่ได้");
    }

    const unauthenticated = () => {
      c.header("WWW-Authenticate", "Bearer");
      return new ApiError(
        "UNAUTHENTICATED",
        "token นี้ใช้ไม่ได้ ขอคำสั่งต่อใหม่จากเจ้าขององค์กรในหน้าทีมของโปรเจกต์",
      );
    };
    // นับก่อนเรียกฐานข้อมูลเสมอ คำขอที่ส่งมาพร้อมกันจึงไม่ทะลุโควตา
    const refund = invalidPerIp.consume(c, clientIp(c, config.clientIpHeader));
    const hash = readAgentTokenHash(c.req.header("Authorization"));
    if (!hash) throw unauthenticated();
    let agent: AgentIdentity | null;
    try {
      perToken.consume(c, hash.toString("hex"));
      agent = await authenticateAgent(pool, hash);
    } catch (error) {
      refund();
      throw error;
    }
    if (!agent) throw unauthenticated();
    refund();
    await next();
  });

  routes.post("/", limitBody, async (c) => {
    const parsedBody: unknown = await c.req.json().catch((error: unknown) => {
      if (error instanceof SyntaxError) return undefined;
      throw error;
    });
    // หลายคำสั่งในคำขอเดียวจะเลี่ยงโควตาได้
    if (typeof parsedBody !== "object" || parsedBody === null || Array.isArray(parsedBody)) {
      throw new ApiError("VALIDATION_FAILED", "ต้องส่ง JSON ครั้งละหนึ่งคำสั่ง");
    }
    return handler.fetch(c.req.raw, { parsedBody });
  });
  routes.all("/", (c) => {
    c.header("Allow", "POST");
    return c.body(null, 405);
  });

  return routes;
}
