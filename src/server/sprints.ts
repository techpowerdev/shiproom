import { Hono } from "hono";
import type pg from "pg";
import { readBacklog } from "../db/backlog.ts";
import { listMembers } from "../db/invites.ts";
import { createSprint, deleteSprint, startSprint, updateSprint } from "../db/sprint-edits.ts";
import type { SprintFields } from "../db/sprints.ts";
import { isUuid } from "../db/with-org.ts";
import {
  isSprintPeriod,
  MAX_PLANNED_SPRINTS,
  MAX_SPRINT_DAYS,
  parseSprintDate,
  parseSprintGoal,
  parseSprintName,
} from "../domain/sprints.ts";
import { readFields } from "./body.ts";
import { ApiError } from "./errors.ts";
import { readIdempotencyKey } from "./idempotency.ts";
import { ACTIONS, invalid, projectWork } from "./in-project.ts";
import type { AppEnv } from "./types.ts";

type Fields = Record<string, unknown>;

/** สปรินต์และ Backlog ของโปรเจกต์หนึ่ง ต่อจาก /orgs */
export function sprintRoutes({ pool }: { pool: pg.Pool }) {
  const routes = new Hono<AppEnv>();
  const inProject = projectWork(pool);

  routes.get("/:org/projects/:project/backlog", async (c) => {
    const backlog = await inProject(c, async (context, project) => {
      const members = await listMembers(context);
      return {
        project,
        // ใช้แค่ชื่อ จึงไม่ส่งอีเมลและบทบาทไปด้วย
        members: members.map(({ id, name }) => ({ id, name })),
        ...(await readBacklog(context, project.id)),
      };
    });
    return c.json(backlog);
  });

  routes.post(`${ACTIONS}/create_sprint`, async (c) => {
    const body = await readFields(c);
    const outcome = await inProject(c, (context, { id }) => {
      const createKey = readIdempotencyKey(c);
      const fields = requireSprintFields(body);
      return createSprint(context, id, { ...fields, createKey, limit: MAX_PLANNED_SPRINTS });
    });
    switch (outcome.result) {
      case "created":
        return c.json({ sprint: outcome.sprint }, 201);
      case "existing":
        return c.json({ sprint: outcome.sprint });
      case "idempotency_mismatch":
        throw new ApiError("CONFLICT", "คำสั่งนี้สร้างสปรินต์อื่นไปแล้ว", [
          { reason: outcome.result, sprint: outcome.sprint },
        ]);
      case "limit":
        throw new ApiError(
          "CONFLICT",
          `วางสปรินต์ล่วงหน้าได้ไม่เกิน ${MAX_PLANNED_SPRINTS} สปรินต์ เริ่มหรือลบอันเดิมก่อน`,
          [{ reason: outcome.result }],
        );
    }
  });

  routes.post(`${ACTIONS}/update_sprint`, async (c) => {
    const body = await readFields(c);
    const { result, sprint } = await inProject(c, (context, { id }) =>
      updateSprint(context, id, {
        id: requireSprintId(body.sprint),
        version: requireVersion(body.version),
        ...requireSprintFields(body),
      }),
    );
    if (result === "stale") throw staleSprint(sprint);
    return c.json({ sprint });
  });

  routes.post(`${ACTIONS}/delete_sprint`, async (c) => {
    const body = await readFields(c);
    await inProject(c, (context, { id }) =>
      deleteSprint(context, id, requireSprintId(body.sprint)),
    );
    return c.body(null, 204);
  });

  routes.post(`${ACTIONS}/start_sprint`, async (c) => {
    const body = await readFields(c);
    const outcome = await inProject(c, (context, { id }) =>
      startSprint(context, id, {
        id: requireSprintId(body.sprint),
        version: requireVersion(body.version),
        ...requirePeriod(body),
      }),
    );
    switch (outcome.result) {
      case "started":
        return c.json({ sprint: outcome.sprint });
      case "already_started":
        throw new ApiError("CONFLICT", "มีคนเริ่มสปรินต์นี้ไปแล้วด้วยวันที่อื่น", [
          { reason: outcome.result, sprint: outcome.sprint },
        ]);
      case "stale":
        throw staleSprint(outcome.sprint);
      case "day_changed":
        throw new ApiError("CONFLICT", "วันนี้เปลี่ยนไปแล้ว ดูวันที่ใหม่แล้วยืนยันอีกครั้ง", [
          { reason: outcome.result, today: outcome.today },
        ]);
    }
  });

  return routes;
}

const staleSprint = (sprint: unknown) =>
  new ApiError("CONFLICT", "มีคนแก้สปรินต์นี้ไปก่อน ดูค่าล่าสุดแล้วลองอีกครั้ง", [{ reason: "stale", sprint }]);

/** เทียบและแฮชเป็นตัวพิมพ์เล็กเสมอ รหัสเดียวกันจึงไม่ถูกมองว่าเป็นคนละที่ */
function requireSprintId(raw: unknown): string {
  if (typeof raw !== "string" || !isUuid(raw)) throw invalid("sprint", "ระบุสปรินต์");
  return raw.toLowerCase();
}

/** รหัสสปรินต์ หรือ null คือ Backlog ไม่ส่งมาถือว่าผิด เพื่อไม่ให้การ์ดหลุดออกโดยไม่ตั้งใจ */
export const readSprintTarget = (raw: unknown): string | null =>
  raw === null ? null : requireSprintId(raw);

function requireVersion(raw: unknown): number {
  if (!Number.isSafeInteger(raw) || Number(raw) < 1) {
    throw invalid("version", "ต้องส่ง version ของสปรินต์");
  }
  return Number(raw);
}

function requirePeriod(body: Fields): Pick<SprintFields, "starts_on" | "ends_on"> {
  const starts_on = parseSprintDate(body.starts_on);
  if (!starts_on) throw invalid("starts_on", "ใส่วันเริ่มที่มีจริง");
  const ends_on = parseSprintDate(body.ends_on);
  if (!ends_on) throw invalid("ends_on", "ใส่วันจบที่มีจริง");
  if (!isSprintPeriod(starts_on, ends_on)) {
    throw invalid("ends_on", `วันจบต้องไม่ก่อนวันเริ่ม และสปรินต์ยาวได้ไม่เกิน ${MAX_SPRINT_DAYS} วัน`);
  }
  return { starts_on, ends_on };
}

function requireSprintFields(body: Fields): SprintFields {
  const name = parseSprintName(body.name);
  if (!name) {
    throw invalid("name", "ใส่ชื่อสปรินต์ 1–80 ตัวอักษรในบรรทัดเดียว และไม่มีอักขระพิเศษที่มองไม่เห็น");
  }
  const goal = parseSprintGoal(body.goal);
  if (goal === null) {
    throw invalid("goal", "เป้าหมายยาวได้ไม่เกิน 200 ตัวอักษรในบรรทัดเดียว เว้นว่างได้");
  }
  return { name, goal, ...requirePeriod(body) };
}
