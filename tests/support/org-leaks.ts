import type pg from "pg";
import type { Browser } from "./browser.ts";

type Route = { method: string; path: string };
type AppWithRoutes = { routes: Route[] };
type Probe = { app: AppWithRoutes; member: Browser; otherOrgId: string; owner: pg.Pool };

/** อ่านจากแอปเอง endpoint ใหม่จึงถูกตรวจโดยไม่ต้องมาเพิ่มที่นี่ */
export function listEndpoints({ routes }: AppWithRoutes): Route[] {
  const seen = new Map<string, Route>();
  for (const { method, path } of routes) {
    if (method !== "ALL") seen.set(`${method} ${path}`, { method, path });
    // app.all() กับ middleware หน้าตาเหมือนกันในรายการ จึงลองเรียกไว้ก่อนถ้ามี :org
    else if (path.includes("/:org")) seen.set(`ALL ${path}`, { method: "GET", path });
  }
  return [...seen.values()];
}

/** เรียกทุก endpoint ที่มี :org ด้วยคนที่ไม่ได้เป็นสมาชิก คืนรายการที่ไม่ปิด */
export async function findOrgLeaks({ app, member, otherOrgId, owner }: Probe): Promise<string[]> {
  const endpoints = listEndpoints(app).filter(({ path }) => path.includes("/:org"));
  if (endpoints.length === 0) throw new Error("ไม่พบ endpoint ที่มี :org จึงไม่ได้ตรวจอะไรเลย");

  const leaks: string[] = [];
  for (const { method, path } of endpoints) {
    const before = await snapshot(owner, otherOrgId);
    const answers = [];
    for (const orgId of [otherOrgId, "00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
      const url = path.replace(":org", orgId).replaceAll(/:\w+/g, "x");
      answers.push(await ask(member, method, url));
    }
    const isClosed = answers.every((answer) => answer.startsWith("404 "));
    const isUniform = new Set(answers).size === 1;
    const isUnchanged = (await snapshot(owner, otherOrgId)) === before;
    if (!isClosed || !isUniform || !isUnchanged) leaks.push(`${method} ${path}`);
  }
  return leaks;
}

async function ask(member: Browser, method: string, url: string): Promise<string> {
  const hasBody = method !== "GET";
  const response = await member.request(url, {
    method,
    headers: hasBody
      ? {
          Origin: "http://localhost:3000",
          "Content-Type": "application/json",
          "Idempotency-Key": "k",
        }
      : {},
    body: hasBody ? "{}" : undefined,
  });
  const text = (await response.text()).replace(/"request_id":"[^"]*"/, "");
  return `${response.status} ${text}`;
}

// ทุกตารางที่มี org_id รวมถึงตารางที่จะเพิ่มในอนาคต
async function snapshot(owner: pg.Pool, orgId: string): Promise<string> {
  const { rows: tables } = await owner.query<{ name: string }>(
    `SELECT quote_ident(table_name) AS name FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'org_id' ORDER BY 1`,
  );
  const read = async (table: string, column: string) =>
    (
      await owner.query(
        `SELECT to_jsonb(t)::text AS row FROM public.${table} t WHERE ${column} = $1 ORDER BY 1`,
        [orgId],
      )
    ).rows;
  const result = [await read("organizations", "id")];
  for (const { name } of tables) result.push(await read(name, "org_id"));
  return JSON.stringify(result);
}
