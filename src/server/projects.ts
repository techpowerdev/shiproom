import { Hono } from "hono";
import type pg from "pg";
import { readBoardCards } from "../db/cards.ts";
import { listMembers } from "../db/invites.ts";
import { createProject, getProject, renameProject } from "../db/projects.ts";
import { findSprint, listOpenSprints, readToday } from "../db/sprints.ts";
import { withOrg } from "../db/with-org.ts";
import { MAX_PROJECTS_PER_ORG, parseProjectKey, parseProjectName } from "../domain/projects.ts";
import { agentRoutes } from "./agents.ts";
import { readFields } from "./body.ts";
import { CARDS_PER_PAGE, cardRoutes } from "./cards.ts";
import { writeCursor } from "./cursor.ts";
import { ApiError } from "./errors.ts";
import { requireProjectId } from "./in-project.ts";
import { requireOwner } from "./members.ts";
import { sprintRoutes } from "./sprints.ts";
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
    const { hash, user } = c.get("session");
    const board = await withOrg(pool, c.req.param("org"), user.id, async (context) => {
      const project = await getProject(context, requireProjectId(c.req.param("project")));
      // บอร์ดใช้แค่ชื่อ จึงไม่ส่งอีเมลและบทบาทไปด้วย
      const members = await listMembers({ ...context, hash });
      const sprints = await listOpenSprints(context, project.id);
      const page = {
        project,
        members: members.map(({ id, name }) => ({ id, name })),
        today: await readToday(context),
        sprints,
      };
      const running = sprints.find(({ status }) => status === "running");
      if (!running) {
        return { ...page, sprint: null, cards: [], done: { total: 0, next_cursor: null } };
      }
      const sprint = await findSprint(context, project.id, running.id);
      const { cards, next, openTotal, doneTotal } = await readBoardCards(
        context,
        project.id,
        running.id,
        CARDS_PER_PAGE,
      );
      return {
        ...page,
        // นับจากการอ่านครั้งเดียวกับการ์ด ตัวเลขบนหัวบอร์ดจึงตรงกับในช่อง
        sprint: { ...sprint, total: openTotal + doneTotal, done: doneTotal },
        cards,
        done: { total: doneTotal, next_cursor: writeCursor(next) },
      };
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

  routes.route("/", cardRoutes({ pool }));
  routes.route("/", sprintRoutes({ pool }));
  routes.route("/", agentRoutes({ pool }));

  return routes;
}
