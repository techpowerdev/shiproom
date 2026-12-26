import type { Context } from "hono";

/** ค่าหนึ่งช่องจาก JSON ที่ส่งมา หรือ undefined ถ้าไม่มีหรือ JSON เสีย */
export async function readField(c: Context, field: string): Promise<unknown> {
  const body: unknown = await c.req.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) return null;
    throw error;
  });
  return body && typeof body === "object" ? (body as Record<string, unknown>)[field] : undefined;
}
