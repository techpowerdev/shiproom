import type { TestProject } from "vitest/node";
import {
  LOCAL_ADMIN_URL,
  type LocalDatabase,
  prepareLocalDatabase,
} from "../../src/db/local-database.ts";

declare module "vitest" {
  interface ProvidedContext {
    database: LocalDatabase;
  }
}

export default async function setup(project: TestProject) {
  const database = await prepareLocalDatabase(LOCAL_ADMIN_URL, "shiproom_test", { reset: true });
  project.provide("database", database);
}
