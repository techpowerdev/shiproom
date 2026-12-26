import { migrate } from "./migrate.ts";

const databaseUrl = process.env.MIGRATION_DATABASE_URL;
if (!databaseUrl) throw new Error("ต้องตั้ง MIGRATION_DATABASE_URL");

const ran = await migrate(databaseUrl);
console.log(ran.length > 0 ? `รันแล้ว: ${ran.join(", ")}` : "ฐานข้อมูลเป็นรุ่นล่าสุดแล้ว");
