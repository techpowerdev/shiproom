import { randomUUID } from "node:crypto";
import type pg from "pg";
import { type Card, createCard } from "../../src/db/cards.ts";
import { createProject, type Project } from "../../src/db/projects.ts";
import { withOrg } from "../../src/db/with-org.ts";
import type { TestUser } from "./accounts.ts";

export async function newProject(
  pool: pg.Pool,
  user: Pick<TestUser, "id">,
  orgId: string,
  key: string,
  name = `โปรเจกต์ ${key}`,
): Promise<Project> {
  const outcome = await withOrg(pool, orgId, user.id, (context) =>
    createProject(context, { name, key, limit: 1000 }),
  );
  if (outcome.result !== "created") throw new Error(`สร้างโปรเจกต์ไม่สำเร็จ: ${outcome.result}`);
  return outcome.project;
}

export async function addCard(
  pool: pg.Pool,
  user: Pick<TestUser, "id">,
  orgId: string,
  projectId: string,
  title = "การ์ดทดสอบ",
): Promise<Card> {
  const outcome = await withOrg(pool, orgId, user.id, (context) =>
    createCard({ ...context, actorName: "ทดสอบ" }, projectId, {
      title,
      type: "build",
      sprintId: null,
      withQa: false,
      createKey: randomUUID(),
      limit: 1000,
    }),
  );
  if (outcome.result !== "created") throw new Error(`เพิ่มการ์ดไม่สำเร็จ: ${outcome.result}`);
  return outcome.card;
}
