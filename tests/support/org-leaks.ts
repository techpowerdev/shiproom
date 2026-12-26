import type pg from "pg";
import type { Browser } from "./browser.ts";

type Route = { method: string; path: string };
type AppWithRoutes = { routes: Route[] };
type Probe = {
  app: AppWithRoutes;
  /** สมาชิกขององค์กรอื่น ที่ต้องเข้าไม่ถึงข้อมูลใดของเป้าหมาย */
  outsider: Browser;
  outsiderOrgId: string;
  /** เจ้าขององค์กรเป้าหมาย ใช้พิสูจน์ว่า URL ที่ลองไปถึง endpoint จริง */
  insider: Browser;
  /** รหัสจริงขององค์กรเป้าหมาย ชื่อตรงกับพารามิเตอร์ใน path */
  ids: { org: string; [param: string]: string };
  owner: pg.Pool;
};

const EVERY_METHOD = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const MISSING_ID = "00000000-0000-4000-8000-000000000000";

/** อ่านจากแอปเอง endpoint ใหม่จึงถูกตรวจโดยไม่ต้องมาเพิ่มที่นี่ */
export function listEndpoints({ routes }: AppWithRoutes): Route[] {
  const seen = new Map(routes.map(({ method, path }) => [`${method} ${path}`, { method, path }]));
  return [...seen.values()];
}

const paramsOf = (path: string) => path.split("/").filter((segment) => segment.includes(":"));
export const takesOrg = ({ path }: Route) => paramsOf(path).length > 0;

/** เรียกทุก endpoint ที่มีพารามิเตอร์ด้วยคนนอก คืนรายการที่ไม่ปิดพร้อมเหตุผล */
export async function findOrgLeaks(probe: Probe): Promise<string[]> {
  const endpoints = listEndpoints(probe.app).filter(takesOrg);
  if (endpoints.length === 0) throw new Error("ไม่พบ endpoint ที่มี :org จึงไม่ได้ตรวจอะไรเลย");

  const leaks: string[] = [];
  for (const { method, path } of endpoints) {
    // app.all() กับ middleware หน้าตาเหมือนกันในรายการ จึงลองทุก method
    for (const verb of method === "ALL" ? EVERY_METHOD : [method]) {
      const reason = await findLeak(probe, verb, path);
      if (reason) leaks.push(`${verb} ${path}: ${reason}`);
    }
  }
  return leaks;
}

async function findLeak(probe: Probe, method: string, path: string): Promise<string | null> {
  const { ids, outsider, outsiderOrgId, insider, owner } = probe;
  const attempts = [ids, { ...ids, org: MISSING_ID }, { ...ids, org: "not-a-uuid" }];
  // รหัสของชั้นในจากองค์กรอื่น ใต้องค์กรที่ตัวเองเป็นสมาชิกจริง
  if (paramsOf(path).length > 1) attempts.push({ ...ids, org: outsiderOrgId });

  const before = await snapshot(owner, ids.org);
  const answers = [];
  for (const attempt of attempts) answers.push(await ask(outsider, method, fill(path, attempt)));
  if (!answers.every(({ status }) => status === 404)) return "คนนอกไม่ได้ 404";
  if (new Set(answers.map(({ text }) => text)).size > 1) return "คำตอบบอกใบ้ว่ามีอยู่จริง";
  if ((await snapshot(owner, ids.org)) !== before) return "ข้อมูลเปลี่ยน";
  const reached = await ask(insider, method, fill(path, ids));
  return reached.status === 404 ? "เจ้าของก็ไม่พบ จึงยังไม่ได้ตรวจจริง" : null;
}

function fill(path: string, ids: Record<string, string>): string {
  const segments = path.split("/").map((segment) => {
    if (!segment.includes(":")) return segment;
    const id = ids[segment.slice(1)];
    // รวมถึง :orgId, :org? และ :org{regex} ที่แทนค่าผิดแล้วได้ 404 เหมือนปลอดภัย
    if (!segment.startsWith(":") || !id) {
      throw new Error(`ไม่รู้จัก ${segment} ใน ${path} ใส่รหัสจริงขององค์กรเป้าหมายใน ids ก่อน`);
    }
    return id;
  });
  return segments.join("/").replace(/\*$/, "x");
}

async function ask(browser: Browser, method: string, url: string) {
  const isRead = method === "GET";
  const response = await browser.request(url, {
    method,
    headers: isRead
      ? {}
      : {
          Origin: "http://localhost:3000",
          "Content-Type": "application/json",
          "Idempotency-Key": "k",
        },
    body: isRead ? undefined : "{}",
  });
  const body = (await response.text()).replace(/"request_id":"[^"]*"/, "");
  return { status: response.status, text: JSON.stringify([body, [...response.headers]]) };
}

// ทุกตารางที่มี org_id รวมถึงตารางที่จะเพิ่มในอนาคต
// ยกเว้น probe ที่ app-role.test.ts สร้างแล้วลบในฐานข้อมูลเดียวกันระหว่างที่เทสต์นี้รันอยู่
async function snapshot(owner: pg.Pool, orgId: string): Promise<string> {
  const { rows: tables } = await owner.query<{ name: string }>(
    `SELECT quote_ident(table_name) AS name FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'org_id' AND table_name <> 'probe'
     ORDER BY 1`,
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
