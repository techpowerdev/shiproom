import { Hono } from "hono";
import type pg from "pg";
import { createCard, listCards } from "../db/cards.ts";
import { createProject, getProject, ProjectNotFoundError, renameProject } from "../db/projects.ts";
import { isUuid, withOrg } from "../db/with-org.ts";
import { MAX_OPEN_CARDS, parseCardTitle, parseCreatableCardType } from "../domain/cards.ts";
import { MAX_PROJECTS_PER_ORG, parseProjectKey, parseProjectName } from "../domain/projects.ts";
import { readFields } from "./body.ts";
import { ApiError } from "./errors.ts";
import { readIdempotencyKey } from "./idempotency.ts";
import { requireOwner } from "./members.ts";
import type { AppEnv } from "./types.ts";

const NAME_MESSAGE = "ใส่ชื่อโปรเจกต์ 1–80 ตัวอักษรในบรรทัดเดียว และไม่มีอักขระพิเศษที่มองไม่เห็น";

/** โปรเจกต์และบอร์ดขององค์กรหนึ่ง ต่อจาก /orgs */
export function projectRoutes({ pool }: { pool: pg.Pool }) {
  const routes = new Hono<AppEnv>();

  routes.post("/:org/projects", async (c) => {
    const { user } = c.get("session");
    // อ่านก่อนเปิด transaction เพื่อไม่ให้ผู้ส่งที่ช้าถือการเชื่อมต่อฐานข้อมูลไว้
    const body = await readFields(c);
    const outcome = await withOrg(pool, c.req.param("org"), user.id, (context) => {
      requireOwner(context);
      const name = parseProjectName(body.name);
      if (!name) throw new ApiError("VALIDATION_FAILED", NAME_MESSAGE, [{ field: "name" }]);
      const key = parseProjectKey(body.key);
      if (!key) {
        throw new ApiError("VALIDATION_FAILED", "รหัสต้องเป็นอังกฤษหรือตัวเลข 2–8 ตัว และขึ้นต้นด้วยตัวอักษร", [
          { field: "key" },
        ]);
      }
      return createProject(context, { name, key, limit: MAX_PROJECTS_PER_ORG });
    });
    switch (outcome.result) {
      case "created":
        return c.json({ project: outcome.project }, 201);
      case "existing":
        return c.json({ project: outcome.project });
      case "key_taken": {
        const { key, name } = outcome.project;
        throw new ApiError("CONFLICT", `รหัส ${key} ใช้กับโปรเจกต์อื่นแล้ว ใช้รหัสอื่น`, [
          { reason: outcome.result, project: { key, name } },
        ]);
      }
      case "limit":
        throw new ApiError("CONFLICT", `มีโปรเจกต์ครบ ${MAX_PROJECTS_PER_ORG} โปรเจกต์แล้ว`, [
          { reason: outcome.result },
        ]);
    }
  });

  routes.get("/:org/projects/:project", async (c) => {
    const { user } = c.get("session");
    const board = await withOrg(pool, c.req.param("org"), user.id, async (context) => {
      const project = await getProject(context, requireProjectId(c.req.param("project")));
      return { project, cards: await listCards(context, project.id) };
    });
    return c.json(board);
  });

  // แต่ละคำสั่งเป็น path ของตัวเอง เทสต์ข้ามองค์กรจึงเห็นทุกคำสั่งโดยไม่ต้องเพิ่มชื่อ
  routes.post("/:org/projects/:project/actions/update_project", async (c) => {
    const { user } = c.get("session");
    const body = await readFields(c);
    const project = await withOrg(pool, c.req.param("org"), user.id, async (context) => {
      requireOwner(context);
      const { id } = await getProject(context, requireProjectId(c.req.param("project")));
      const name = parseProjectName(body.name);
      if (!name) throw new ApiError("VALIDATION_FAILED", NAME_MESSAGE, [{ field: "name" }]);
      return renameProject(context, id, name);
    });
    return c.json({ project });
  });

  routes.post("/:org/projects/:project/actions/create_card", async (c) => {
    const { user } = c.get("session");
    const body = await readFields(c);
    const outcome = await withOrg(pool, c.req.param("org"), user.id, async (context) => {
      const { id } = await getProject(context, requireProjectId(c.req.param("project")));
      const createKey = readIdempotencyKey(c);
      const title = parseCardTitle(body.title);
      if (!title) {
        throw new ApiError(
          "VALIDATION_FAILED",
          "ใส่ชื่อการ์ด 1–200 ตัวอักษรในบรรทัดเดียว และไม่มีอักขระพิเศษที่มองไม่เห็น",
          [{ field: "title" }],
        );
      }
      const type = parseCreatableCardType(body.type);
      if (!type) {
        throw new ApiError("VALIDATION_FAILED", "เลือกประเภทเป็นงานสร้างหรือทั่วไป", [{ field: "type" }]);
      }
      const card = { title, type, createKey, actorName: user.name, limit: MAX_OPEN_CARDS };
      return createCard(context, id, card);
    });
    switch (outcome.result) {
      case "created":
        return c.json({ card: outcome.card }, 201);
      case "existing":
        return c.json({ card: outcome.card });
      case "idempotency_mismatch": {
        const { number, title } = outcome.card;
        throw new ApiError("CONFLICT", "คำสั่งนี้เพิ่มการ์ดอื่นไปแล้ว", [
          { reason: outcome.result, card: { number, title } },
        ]);
      }
      case "limit":
        throw new ApiError(
          "CONFLICT",
          `มีการ์ดที่ยังไม่เสร็จครบ ${MAX_OPEN_CARDS.toLocaleString("en")} ใบแล้ว ทำการ์ดเดิมให้เสร็จก่อน`,
          [{ reason: outcome.result }],
        );
    }
  });

  return routes;
}

function requireProjectId(id: string): string {
  if (!isUuid(id)) throw new ProjectNotFoundError();
  return id;
}
