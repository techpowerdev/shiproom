import type { Context } from "hono";
import type pg from "pg";
import { NotAMemberError } from "../db/card-assignment.ts";
import { BeforeNotFoundError } from "../db/card-moves.ts";
import { CardNotFoundError, CardRejectedError, OpenCardLimitError } from "../db/cards.ts";
import type { ActorContext } from "../db/events.ts";
import { getProject, type Project, ProjectNotFoundError } from "../db/projects.ts";
import { SprintNotFoundError, SprintRejectedError } from "../db/sprints.ts";
import { SubtaskNotFoundError } from "../db/subtasks.ts";
import { isUuid, withOrg } from "../db/with-org.ts";
import { MAX_OPEN_CARDS } from "../domain/cards.ts";
import { ApiError } from "./errors.ts";
import type { AppEnv } from "./types.ts";

export const ACTIONS = "/:org/projects/:project/actions";

type Work<T> = (context: ActorContext & { hash: Buffer }, project: Project) => Promise<T>;

/**
 * รันงานใน transaction ของโปรเจกต์ใน path และแปลงข้อผิดพลาดเป็นคำตอบ
 * ตรวจองค์กรและโปรเจกต์ก่อนเสมอ คนนอกจึงได้ 404 แม้ข้อมูลที่ส่งมาผิดด้วย
 */
export const projectWork =
  (pool: pg.Pool) =>
  <T>(c: Context<AppEnv>, work: Work<T>): Promise<T> => {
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
  if (error instanceof SprintNotFoundError) {
    // ข้อความเหมือนกันไม่ว่าถูกลบ อยู่โปรเจกต์อื่น หรือไม่เคยมี
    return new ApiError("NOT_FOUND", "ไม่พบสปรินต์นี้", [{ reason: "sprint_not_found" }]);
  }
  if (error instanceof SprintRejectedError) {
    const { message, ...detail } = error.rejection;
    return new ApiError("RULE_REJECTED", message, [detail]);
  }
  if (error instanceof SubtaskNotFoundError) {
    return new ApiError("NOT_FOUND", "ไม่พบงานย่อยนี้", [{ reason: "subtask_not_found" }]);
  }
  if (error instanceof CardRejectedError) {
    const [first] = error.rejections;
    const others = error.rejections.length - 1;
    const text = typeof first?.message === "function" ? first.message(codeOf) : first?.message;
    const message = first ? `${codeOf(first.number)} ${text}` : error.message;
    return new ApiError(
      "RULE_REJECTED",
      others > 0 ? `${message} และมีอีก ${others} ใบที่ทำไม่ได้` : message,
      error.rejections.map(({ reason, rule, number, qaCard }) => ({
        reason,
        rule,
        card: codeOf(number),
        ...(qaCard !== undefined && { qa_card: codeOf(qaCard) }),
      })),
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

export const invalid = (field: string, message: string) =>
  new ApiError("VALIDATION_FAILED", message, [{ field }]);
