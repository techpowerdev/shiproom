import type { Context } from "hono";

/** ทุกช่องจาก JSON ที่ส่งมา ว่างถ้า JSON เสียหรือไม่ใช่ object */
export async function readFields(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) return null;
    throw error;
  });
  return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
}

/** ค่าหนึ่งช่องจาก JSON ที่ส่งมา หรือ undefined ถ้าไม่มีหรือ JSON เสีย */
export async function readField(c: Context, field: string): Promise<unknown> {
  return (await readFields(c))[field];
}
