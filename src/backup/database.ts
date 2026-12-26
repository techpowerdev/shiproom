import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { rootCertificates } from "node:tls";
import pg from "pg";
import { SafeError } from "./stage.ts";

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** เนื้อหาที่ไม่สำรอง เพื่อให้ session คำเชิญ และ token ของ agent ที่ออกก่อนกู้ใช้ไม่ได้หลังกู้ */
export const EMPTY_TABLES = ["agent_tokens", "invites", "sessions"];

export type Database = {
  isLocal: boolean;
  client: pg.ClientConfig;
  /** ค่าเดียวกันในรูปที่ pg_dump และ pg_restore อ่าน */
  toolEnv: (dir: string) => Promise<Record<string, string>>;
};

/** อ่านที่อยู่ฐานข้อมูล ถ้าอยู่นอกเครื่องจะเข้ารหัสและตรวจใบรับรองเสมอ ไม่ว่า sslmode เขียนว่าอะไร */
export function parseDatabaseUrl(name: string, value: string | undefined): Database {
  const url = URL.parse(value?.trim() ?? "");
  const database = decodeURIComponent(url?.pathname.slice(1) ?? "");
  if (!url || !/^postgres(ql)?:$/.test(url.protocol) || !url.username || !database) {
    throw new SafeError(`${name} ต้องเป็นที่อยู่ฐานข้อมูลเต็ม`);
  }
  // ค่าท้าย URL เช่น ?host= เปลี่ยนเครื่องปลายทางได้
  const extra = [...url.searchParams.keys()].filter(
    (key) => key !== "sslmode" && key !== "channel_binding",
  );
  if (extra.length > 0) throw new SafeError(`${name} มีค่าท้ายที่อยู่ที่ไม่รองรับ`);

  const isLocal = LOCAL_HOSTS.includes(url.hostname);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const port = Number(url.port || 5432);
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  return {
    isLocal,
    client: {
      ...{ host, port, user, password, database },
      ssl: isLocal ? false : { rejectUnauthorized: true, ca: [...rootCertificates] },
      connectionTimeoutMillis: 60_000,
    },
    async toolEnv(dir) {
      const env: Record<string, string> = {
        PGHOST: host,
        PGPORT: String(port),
        PGUSER: user,
        PGPASSWORD: password,
        PGDATABASE: database,
        PGCONNECT_TIMEOUT: "60",
        PGSSLMODE: "disable",
      };
      if (!isLocal) {
        // libpq หาใบรับรองรากไม่เจอใน image จึงใช้ชุดเดียวกับ Node
        env.PGSSLMODE = "verify-full";
        env.PGSSLROOTCERT = join(dir, "ca.pem");
        await writeFile(env.PGSSLROOTCERT, rootCertificates.join("\n"));
      }
      return env;
    },
  };
}

export async function withClient<T>(
  config: pg.ClientConfig,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client(config);
  // การเชื่อมต่อที่หลุดจะทำให้คำสั่งถัดไปผิดพลาดเอง
  client.on("error", () => {});
  try {
    await client.connect();
    return await work(client);
  } finally {
    await client.end().catch(() => {});
  }
}

export type RowCounts = Record<string, number>;

export async function countRows(client: pg.Client): Promise<RowCounts> {
  // ถ้า RLS จะกรองแถว ให้ผิดพลาดแทนการนับได้ไม่ครบ
  await client.query("SET row_security = off");
  const { rows: tables } = await client.query<{ name: string }>(
    `SELECT relname AS name FROM pg_class
     WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY relname`,
  );
  const counts: RowCounts = {};
  for (const { name } of tables) {
    const { rows } = await client.query<{ total: string }>(
      `SELECT count(*) AS total FROM public.${pg.escapeIdentifier(name)}`,
    );
    counts[name] = Number(rows[0]?.total);
  }
  return counts;
}

/** จำนวนแถวที่สำเนาต้องมี เมื่อเทียบกับต้นทาง */
export function expectedCounts(source: RowCounts): RowCounts {
  return Object.fromEntries(
    Object.entries(source).map(([table, total]) => [
      table,
      EMPTY_TABLES.includes(table) ? 0 : total,
    ]),
  );
}

export function sameCounts(a: RowCounts, b: RowCounts): boolean {
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names].every((name) => a[name] === b[name]);
}
