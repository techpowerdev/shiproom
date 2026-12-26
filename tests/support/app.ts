import type pg from "pg";
import { createApp } from "../../src/server/app.ts";
import { type Config, readConfig } from "../../src/server/config.ts";
import { TEST_IP_HEADER } from "./browser.ts";
import { FAKE_CLIENT } from "./fake-google.ts";

export const TEST_ENV = {
  APP_ENV: "test",
  APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://localhost/unused",
  GOOGLE_CLIENT_ID: FAKE_CLIENT.clientId,
  GOOGLE_CLIENT_SECRET: FAKE_CLIENT.clientSecret,
  ALLOWED_OWNER_EMAILS: "owner@example.com",
  CLIENT_IP_HEADER: TEST_IP_HEADER,
};

type Options = { pool: pg.Pool; webRoot?: string; env?: NodeJS.ProcessEnv };

export function createTestApp({ pool, webRoot = "/unused", env }: Options) {
  const config: Config = readConfig({ ...TEST_ENV, ...env });
  return createApp({ config, pool, webRoot });
}
