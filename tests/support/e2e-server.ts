import { LOCAL_ADMIN_URL, prepareLocalDatabase } from "../../src/db/local-database.ts";
import { startFakeGoogle } from "./fake-google.ts";

const { appUrl } = await prepareLocalDatabase(LOCAL_ADMIN_URL, "shiproom_test_e2e", {
  reset: true,
});
process.env.DATABASE_URL = appUrl;
await startFakeGoogle(Number(new URL(process.env.TEST_GOOGLE_ISSUER_URL ?? "").port));
await import("../../src/server/main.ts");
