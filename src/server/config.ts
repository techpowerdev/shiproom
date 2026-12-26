import { normalizeEmail } from "../domain/organizations.ts";

const APP_ENVS = ["development", "test", "staging", "production"] as const;
const GOOGLE_ISSUER = "https://accounts.google.com";

export type GoogleConfig = { issuer: URL; clientId: string; clientSecret: string };
export type Config = {
  appEnv: (typeof APP_ENVS)[number];
  appUrl: URL;
  port: number;
  databaseUrl: string;
  google: GoogleConfig;
  allowedOwnerEmails: ReadonlySet<string>;
  clientIpHeader: string | null;
};

// ค่าที่ผิดต้องทำให้เซิร์ฟเวอร์ไม่เริ่ม ดีกว่าเดาค่าแล้วเปิดสิ่งที่ควรปิด
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`ต้องตั้ง ${name}`);
    return value;
  };

  const appEnv = APP_ENVS.find((name) => name === env.APP_ENV);
  if (!appEnv) throw new Error(`APP_ENV ต้องเป็น ${APP_ENVS.join(", ")}`);

  const appUrl = URL.parse(required("APP_URL"));
  if (!appUrl) throw new Error("APP_URL ต้องเป็น URL เต็ม");
  const isDeployed = appEnv === "staging" || appEnv === "production";
  if (isDeployed && appUrl.protocol !== "https:") throw new Error("APP_URL ต้องเป็น https");

  const port = Number(env.PORT || 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("PORT ไม่ถูกต้อง");

  // ตัวแทนของ Google ล็อกอินเป็นใครก็ได้ จึงเปิดได้เฉพาะในเทสต์บนเครื่องตัวเอง
  const fakeIssuer = env.TEST_GOOGLE_ISSUER_URL;
  if (fakeIssuer && !(appEnv === "test" && appUrl.hostname === "localhost")) {
    throw new Error("TEST_GOOGLE_ISSUER_URL ใช้ได้เฉพาะ APP_ENV=test บน localhost");
  }

  // ถ้าว่างบนระบบจริง ทุกคนที่ผ่าน proxy จะใช้โควตาเดียวกัน คนเดียวก็ทำให้คนอื่นล็อกอินไม่ได้
  const clientIpHeader = isDeployed ? required("CLIENT_IP_HEADER") : env.CLIENT_IP_HEADER?.trim();

  return {
    appEnv,
    appUrl,
    port,
    databaseUrl: required("DATABASE_URL"),
    google: {
      issuer: new URL(fakeIssuer || GOOGLE_ISSUER),
      clientId: required("GOOGLE_CLIENT_ID"),
      clientSecret: required("GOOGLE_CLIENT_SECRET"),
    },
    allowedOwnerEmails: new Set(
      (env.ALLOWED_OWNER_EMAILS ?? "").split(",").map(normalizeEmail).filter(Boolean),
    ),
    clientIpHeader: clientIpHeader || null,
  };
}
