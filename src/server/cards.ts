import { Hono } from "hono";
import type pg from "pg";
import { assignCards, NotAMemberError } from "../db/card-assignment.ts";
import { deleteCard, restoreCard, updateCard } from "../db/card-edits.ts";
import { listCardEvents } from "../db/card-history.ts";
import { BeforeNotFoundError, moveCards } from "../db/card-moves.ts";
import { scheduleCards } from "../db/card-schedule.ts";
import {
  addQaCard,
  type Card,
  CardNotFoundError,
  createCard,
  listDeletedCards,
  listDoneCards,
  readFullCard,
} from "../db/cards.ts";
import { findSprint } from "../db/sprints.ts";
import { addSubtasks, removeSubtask, tickSubtask } from "../db/subtasks.ts";
import { isUuid } from "../db/with-org.ts";
import {
  MAX_CARDS_PER_COMMAND,
  MAX_OPEN_CARDS,
  MAX_SUBTASKS_PER_CARD,
  MAX_SUBTASKS_PER_COMMAND,
  parseCardDetail,
  parseCardStatus,
  parseCardTitle,
  parseCreatableCardType,
  parseSubtaskTitles,
} from "../domain/cards.ts";
import { readFields } from "./body.ts";
import { parseCursor, parseHistoryCursor, writeCursor, writeHistoryCursor } from "./cursor.ts";
import { ApiError } from "./errors.ts";
import { readIdempotencyKey } from "./idempotency.ts";
import { ACTIONS, invalid, projectWork } from "./in-project.ts";
import { readSprintTarget } from "./sprints.ts";
import type { AppEnv } from "./types.ts";

export const CARDS_PER_PAGE = 50;
export const EVENTS_PER_PAGE = 20;

const MAX_CARD_NUMBER = 2_147_483_647;

/** การ์ดและงานย่อยของโปรเจกต์หนึ่ง ต่อจาก /orgs */
export function cardRoutes({ pool }: { pool: pg.Pool }) {
  const routes = new Hono<AppEnv>();
  const inProject = projectWork(pool);

  routes.get("/:org/projects/:project/cards", async (c) => {
    const page = await inProject(c, async (context, { id }) => {
      const { status, deleted, cursor, sprint } = c.req.query();
      const after = cursor === undefined ? null : parseCursor(cursor);
      if (cursor !== undefined && !after) throw invalid("cursor", "cursor ใช้ไม่ได้");
      const request = { after, limit: CARDS_PER_PAGE };
      if (status === "done" && deleted === undefined) {
        if (sprint === undefined) return listDoneCards(context, id, request);
        const sprintId = sprint === "none" ? null : readSprintTarget(sprint);
        if (sprintId !== null) await findSprint(context, id, sprintId);
        return listDoneCards(context, id, { ...request, sprintId });
      }
      if (sprint !== undefined) throw invalid("sprint", "เลือกสปรินต์ได้เฉพาะการ์ดที่เสร็จ");
      if (deleted === "true" && status === undefined) return listDeletedCards(context, id, request);
      throw invalid("status", "เลือกอ่านได้เฉพาะ status=done หรือ deleted=true");
    });
    return c.json({ cards: page.cards, next_cursor: writeCursor(page.next) });
  });

  routes.get("/:org/projects/:project/cards/:no", async (c) => {
    const card = await inProject(c, (context, { id }) => {
      return readFullCard(context, id, requireNumberInPath(c.req.param("no")));
    });
    return c.json({ card });
  });

  routes.get("/:org/projects/:project/cards/:no/events", async (c) => {
    const page = await inProject(c, (context, { id }) => {
      const number = requireNumberInPath(c.req.param("no"));
      const readAfter = () => {
        const { cursor } = c.req.query();
        const after = cursor === undefined ? null : parseHistoryCursor(cursor);
        if (cursor !== undefined && !after) throw invalid("cursor", "cursor ใช้ไม่ได้");
        return after;
      };
      return listCardEvents(context, id, number, { readAfter, limit: EVENTS_PER_PAGE });
    });
    return c.json({ events: page.events, next_cursor: writeHistoryCursor(page.next) });
  });

  routes.post(`${ACTIONS}/create_card`, async (c) => {
    // อ่านก่อนเปิด transaction เพื่อไม่ให้ผู้ส่งที่ช้าถือการเชื่อมต่อฐานข้อมูลไว้
    const body = await readFields(c);
    const outcome = await inProject(c, (context, { id }) => {
      const createKey = readIdempotencyKey(c);
      const title = requireTitle(body.title);
      const type = parseCreatableCardType(body.type);
      if (!type) throw invalid("type", "เลือกประเภทเป็นงานสร้างหรือทั่วไป");
      const { with_qa: withQa = false } = body;
      if (typeof withQa !== "boolean") throw invalid("with_qa", "ระบุว่าสร้างการ์ด QA คู่กันหรือไม่");
      if (withQa && type !== "build") throw invalid("with_qa", "สร้างการ์ด QA คู่กันได้เฉพาะงานสร้าง");
      const sprintId = readSprintTarget(body.sprint ?? null);
      const limit = MAX_OPEN_CARDS;
      return createCard(context, id, { title, type, sprintId, withQa, createKey, limit });
    });
    switch (outcome.result) {
      case "created":
        return c.json({ card: outcome.card, qa_card: outcome.qaCard }, 201);
      case "existing":
        return c.json({ card: outcome.card, qa_card: outcome.qaCard });
      case "idempotency_mismatch":
        throw sentAsOtherCard(outcome.card);
    }
  });

  routes.post(`${ACTIONS}/add_qa_card`, async (c) => {
    const body = await readFields(c);
    const { result, card } = await inProject(c, (context, { id }) => {
      const createKey = readIdempotencyKey(c);
      const buildNumber = requireCardNumber(body.card);
      return addQaCard(context, id, { buildNumber, createKey, limit: MAX_OPEN_CARDS });
    });
    if (result === "idempotency_mismatch") throw sentAsOtherCard(card);
    return c.json({ card }, result === "created" ? 201 : 200);
  });

  routes.post(`${ACTIONS}/update_card`, async (c) => {
    const body = await readFields(c);
    const { result, card } = await inProject(c, (context, { id }) => {
      const number = requireCardNumber(body.card);
      const { version } = body;
      if (!isPositiveInteger(version)) throw invalid("version", "ต้องส่ง version ของการ์ด");
      const title = requireTitle(body.title);
      const detail = parseCardDetail(body.detail);
      if (detail === null) {
        throw invalid("detail", "รายละเอียดยาวได้ไม่เกิน 10,000 ตัวอักษร และไม่มีอักขระควบคุม");
      }
      return updateCard(context, id, { number, version, title, detail });
    });
    if (result === "stale") {
      throw new ApiError("CONFLICT", "มีคนแก้การ์ดนี้ไปก่อน ดูค่าล่าสุดแล้วเลือกว่าจะบันทึกทับหรือไม่", [
        { reason: result, card },
      ]);
    }
    return c.json({ card });
  });

  routes.post(`${ACTIONS}/move_cards`, async (c) => {
    const body = await readFields(c);
    const cards = await inProject(c, (context, { id }) => {
      const numbers = requireCardNumbers(body.cards);
      const to = parseCardStatus(body.status);
      if (!to) throw invalid("status", "เลือกช่องปลายทาง");
      const before = readBefore(body.before);
      if (before !== undefined && to === "done") {
        throw invalid("before", "ช่องเสร็จเรียงตามเวลาที่เสร็จ จึงเลือกตำแหน่งไม่ได้");
      }
      if (typeof before === "number" && numbers.includes(before)) throw new BeforeNotFoundError();
      return moveCards(context, id, { numbers, to, before, openLimit: MAX_OPEN_CARDS });
    });
    return c.json({ cards });
  });

  routes.post(`${ACTIONS}/schedule_cards`, async (c) => {
    const body = await readFields(c);
    const cards = await inProject(c, (context, { id }) => {
      const numbers = requireCardNumbers(body.cards);
      return scheduleCards(context, id, { numbers, sprintId: readSprintTarget(body.sprint) });
    });
    return c.json({ cards });
  });

  routes.post(`${ACTIONS}/assign_cards`, async (c) => {
    const body = await readFields(c);
    const cards = await inProject(c, (context, { id }) => {
      const numbers = requireCardNumbers(body.cards);
      const { user } = body;
      if (user !== null && (typeof user !== "string" || !isUuid(user))) throw new NotAMemberError();
      return assignCards(context, id, { numbers, userId: user?.toLowerCase() ?? null });
    });
    return c.json({ cards });
  });

  routes.post(`${ACTIONS}/delete_card`, async (c) => {
    const body = await readFields(c);
    await inProject(c, (context, { id }) => deleteCard(context, id, requireCardNumber(body.card)));
    return c.body(null, 204);
  });

  routes.post(`${ACTIONS}/restore_card`, async (c) => {
    const body = await readFields(c);
    const card = await inProject(c, (context, { id }) => {
      const number = requireCardNumber(body.card);
      return restoreCard(context, id, { number, openLimit: MAX_OPEN_CARDS });
    });
    return c.json({ card });
  });

  routes.post(`${ACTIONS}/add_subtasks`, async (c) => {
    const body = await readFields(c);
    const outcome = await inProject(c, (context, { id }) => {
      const key = readIdempotencyKey(c);
      const number = requireCardNumber(body.card);
      const titles = parseSubtaskTitles(body.titles);
      if (!titles) {
        throw invalid(
          "titles",
          `ใส่งานย่อย 1–${MAX_SUBTASKS_PER_COMMAND} ข้อ ข้อละ 1–200 ตัวอักษร และไม่มีอักขระควบคุม`,
        );
      }
      return addSubtasks(context, id, { number, titles, key, limit: MAX_SUBTASKS_PER_CARD });
    });
    switch (outcome.result) {
      case "added":
        return c.json({ card: outcome.card }, 201);
      case "existing":
        return c.json({ card: outcome.card });
      case "idempotency_mismatch":
        throw new ApiError("CONFLICT", "คำสั่งนี้เพิ่มงานย่อยอื่นไปแล้ว", [{ reason: outcome.result }]);
      case "limit":
        throw new ApiError(
          "CONFLICT",
          `การ์ดหนึ่งใบมีงานย่อยได้ไม่เกิน ${MAX_SUBTASKS_PER_CARD} ข้อ แยกเป็นการ์ดใหม่แทน`,
          [{ reason: outcome.result }],
        );
    }
  });

  routes.post(`${ACTIONS}/tick_subtask`, async (c) => {
    const body = await readFields(c);
    const card = await inProject(c, (context, { id }) => {
      const number = requireCardNumber(body.card);
      const subtaskId = requireSubtaskId(body.subtask);
      const { done } = body;
      if (typeof done !== "boolean") throw invalid("done", "ระบุว่าติ๊กหรือเอาติ๊กออก");
      return tickSubtask(context, id, { number, subtaskId, done });
    });
    return c.json({ card });
  });

  routes.post(`${ACTIONS}/remove_subtask`, async (c) => {
    const body = await readFields(c);
    const card = await inProject(c, (context, { id }) => {
      const number = requireCardNumber(body.card);
      return removeSubtask(context, id, { number, subtaskId: requireSubtaskId(body.subtask) });
    });
    return c.json({ card });
  });

  return routes;
}

const sentAsOtherCard = ({ number, title }: Card) =>
  new ApiError("CONFLICT", "คำสั่งนี้เพิ่มการ์ดอื่นไปแล้ว", [
    { reason: "idempotency_mismatch", card: { number, title } },
  ]);

const isPositiveInteger = (raw: unknown): raw is number =>
  Number.isSafeInteger(raw) && Number(raw) > 0;

const parseCardNumber = (raw: unknown): number | null =>
  isPositiveInteger(raw) && raw <= MAX_CARD_NUMBER ? raw : null;

/** เลขใน URL ที่ใช้ไม่ได้ ตอบเหมือนการ์ดที่ไม่มี */
function requireNumberInPath(raw: string): number {
  const number = /^[1-9]\d{0,9}$/.test(raw) ? parseCardNumber(Number(raw)) : null;
  if (!number) throw new CardNotFoundError([]);
  return number;
}

function requireCardNumber(raw: unknown): number {
  const number = parseCardNumber(raw);
  if (!number) throw invalid("card", "ระบุเลขการ์ด");
  return number;
}

function requireCardNumbers(raw: unknown): number[] {
  const numbers = Array.isArray(raw) ? raw.map(parseCardNumber) : [];
  const isValid = numbers.length >= 1 && numbers.length <= MAX_CARDS_PER_COMMAND;
  if (!isValid || new Set(numbers).size !== numbers.length || numbers.includes(null)) {
    throw invalid("cards", `เลือกการ์ด 1–${MAX_CARDS_PER_COMMAND} ใบ และไม่ซ้ำกัน`);
  }
  return numbers as number[];
}

function readBefore(raw: unknown): number | null | undefined {
  if (raw === undefined || raw === null) return raw;
  const number = parseCardNumber(raw);
  if (!number) throw invalid("before", "จุดที่แทรกต้องเป็นเลขการ์ด หรือ null คือท้ายช่อง");
  return number;
}

function requireTitle(raw: unknown): string {
  const title = parseCardTitle(raw);
  if (!title) {
    throw invalid("title", "ใส่ชื่อการ์ด 1–200 ตัวอักษรในบรรทัดเดียว และไม่มีอักขระพิเศษที่มองไม่เห็น");
  }
  return title;
}

function requireSubtaskId(raw: unknown): string {
  if (typeof raw !== "string" || !isUuid(raw)) throw invalid("subtask", "ระบุงานย่อย");
  return raw;
}
