import { type Context, Hono } from "hono";
import type pg from "pg";
import { assignCards, NotAMemberError } from "../db/card-assignment.ts";
import { deleteCard, restoreCard, updateCard } from "../db/card-edits.ts";
import { listCardEvents } from "../db/card-history.ts";
import { BeforeNotFoundError, moveCards } from "../db/card-moves.ts";
import {
  CardNotFoundError,
  CardRejectedError,
  createCard,
  listDeletedCards,
  listDoneCards,
  OpenCardLimitError,
  readFullCard,
} from "../db/cards.ts";
import type { ActorContext } from "../db/events.ts";
import { getProject, type Project, ProjectNotFoundError } from "../db/projects.ts";
import { addSubtasks, removeSubtask, SubtaskNotFoundError, tickSubtask } from "../db/subtasks.ts";
import { isUuid, withOrg } from "../db/with-org.ts";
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
import type { AppEnv } from "./types.ts";

export const CARDS_PER_PAGE = 50;
export const EVENTS_PER_PAGE = 20;

const MAX_CARD_NUMBER = 2_147_483_647;
const ACTIONS = "/:org/projects/:project/actions";

type Work<T> = (context: ActorContext & { hash: Buffer }, project: Project) => Promise<T>;

/** การ์ดและงานย่อยของโปรเจกต์หนึ่ง ต่อจาก /orgs */
export function cardRoutes({ pool }: { pool: pg.Pool }) {
  const routes = new Hono<AppEnv>();

  // ตรวจองค์กรและโปรเจกต์ก่อนเสมอ คนนอกจึงได้ 404 แม้ข้อมูลที่ส่งมาผิดด้วย
  const inProject = <T>(c: Context<AppEnv>, work: Work<T>): Promise<T> => {
    const { hash, user } = c.get("session");
    return withOrg(pool, c.req.param("org") ?? "", user.id, async (context) => {
      const project = await getProject(context, requireProjectId(c.req.param("project") ?? ""));
      try {
        return await work({ ...context, hash, actorName: user.name }, project);
      } catch (error) {
        throw toApiError(error, project);
      }
    });
  };

  routes.get("/:org/projects/:project/cards", async (c) => {
    const page = await inProject(c, async (context, { id }) => {
      const { status, deleted, cursor } = c.req.query();
      const after = cursor === undefined ? null : parseCursor(cursor);
      if (cursor !== undefined && !after) throw invalid("cursor", "cursor ใช้ไม่ได้");
      const request = { after, limit: CARDS_PER_PAGE };
      if (status === "done" && deleted === undefined) return listDoneCards(context, id, request);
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
      return createCard(context, id, { title, type, createKey, limit: MAX_OPEN_CARDS });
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
    }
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

export function requireProjectId(id: string): string {
  if (!isUuid(id)) throw new ProjectNotFoundError();
  return id;
}

/** แปลงผลที่ต้องบอกรหัสการ์ด เช่น CAFE-7 ข้อผิดพลาดอื่นส่งต่อตามเดิม */
function toApiError(error: unknown, { key }: Project): unknown {
  const codeOf = (number: number) => `${key}-${number}`;
  if (error instanceof CardNotFoundError) {
    // ข้อความเหมือนกันไม่ว่าเลขนั้นถูกลบ อยู่โปรเจกต์อื่น หรือไม่เคยมี
    const reason = "card_not_found";
    const details = error.numbers.map((number) => ({ reason, card: codeOf(number) }));
    return new ApiError("NOT_FOUND", "ไม่พบการ์ดนี้", details.length > 0 ? details : [{ reason }]);
  }
  if (error instanceof SubtaskNotFoundError) {
    return new ApiError("NOT_FOUND", "ไม่พบงานย่อยนี้", [{ reason: "subtask_not_found" }]);
  }
  if (error instanceof CardRejectedError) {
    const [first] = error.rejections;
    const others = error.rejections.length - 1;
    const message = first ? `${codeOf(first.number)} ${first.message}` : error.message;
    return new ApiError(
      "RULE_REJECTED",
      others > 0 ? `${message} และมีอีก ${others} ใบที่ทำไม่ได้` : message,
      error.rejections.map(({ reason, rule, number }) => ({ reason, rule, card: codeOf(number) })),
    );
  }
  if (error instanceof BeforeNotFoundError) {
    return invalid("before", "จุดที่แทรกต้องเป็นการ์ดอื่นในช่องปลายทาง");
  }
  if (error instanceof NotAMemberError) {
    return invalid("user", "มอบหมายได้เฉพาะสมาชิกปัจจุบันขององค์กร");
  }
  if (error instanceof OpenCardLimitError) {
    return new ApiError(
      "CONFLICT",
      `มีการ์ดที่ยังไม่เสร็จได้ไม่เกิน ${MAX_OPEN_CARDS.toLocaleString("en")} ใบ ทำการ์ดเดิมให้เสร็จก่อน`,
      [{ reason: "limit" }],
    );
  }
  return error;
}

const invalid = (field: string, message: string) =>
  new ApiError("VALIDATION_FAILED", message, [{ field }]);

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
