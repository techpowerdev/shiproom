import { LOCAL_ADMIN_URL, prepareLocalDatabase } from "../../src/db/local-database.ts";

const { appUrl } = await prepareLocalDatabase(LOCAL_ADMIN_URL, "shiproom_test_e2e", {
  reset: true,
});
process.env.DATABASE_URL = appUrl;
await import("../../src/server/main.ts");
