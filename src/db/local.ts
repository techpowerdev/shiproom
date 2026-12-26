import { LOCAL_ADMIN_URL, prepareLocalDatabase } from "./local-database.ts";

const { appUrl, migrateUrl } = await prepareLocalDatabase(LOCAL_ADMIN_URL, "shiproom_dev", {
  reset: false,
});
console.log(`ใส่ค่านี้ใน .env\nDATABASE_URL=${appUrl}\nMIGRATION_DATABASE_URL=${migrateUrl}`);
