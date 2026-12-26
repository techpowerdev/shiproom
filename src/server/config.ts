const APP_ENVS = ["development", "test", "staging", "production"] as const;
type AppEnv = (typeof APP_ENVS)[number];

export type Config = { appEnv: AppEnv; appUrl: URL; port: number };

// ค่าที่ผิดต้องทำให้เซิร์ฟเวอร์ไม่เริ่ม ดีกว่าเดาค่าแล้วเปิดสิ่งที่ควรปิด
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const appEnv = APP_ENVS.find((name) => name === env.APP_ENV);
  if (!appEnv) throw new Error(`APP_ENV ต้องเป็น ${APP_ENVS.join(", ")}`);

  if (!env.APP_URL || !URL.canParse(env.APP_URL)) throw new Error("APP_URL ต้องเป็น URL เต็ม");
  const appUrl = new URL(env.APP_URL);
  const isDeployed = appEnv === "staging" || appEnv === "production";
  if (isDeployed && appUrl.protocol !== "https:") throw new Error("APP_URL ต้องเป็น https");

  const port = Number(env.PORT || 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("PORT ไม่ถูกต้อง");

  return { appEnv, appUrl, port };
}
