import { CARD_STATUSES, type CardStatus, type CardType } from "./cards.ts";

const MOVE_CAUSES = [
  "user",
  "subtask_ticked",
  "subtask_unticked",
  "subtasks_added",
  "build_left_review",
  "restored",
] as const;
export type MoveCause = (typeof MOVE_CAUSES)[number];

const UNASSIGN_CAUSES = ["user", "member_removed"] as const;
type UnassignCause = (typeof UNASSIGN_CAUSES)[number];

const SCHEDULE_CAUSES = ["user", "sprint_deleted"] as const;
export type ScheduleCause = (typeof SCHEDULE_CAUSES)[number];

/** เหตุที่การ์ด QA ต้องเริ่มตรวจใหม่ */
const RESTART_CAUSES = ["build_left_review", "restored"] as const;
export type RestartCause = (typeof RESTART_CAUSES)[number];

/** ชื่อ ณ ตอนที่บันทึก จึงอ่านได้แม้สปรินต์ถูกลบ */
type SprintRef = { sprint_id: string; name: string };

type SubtaskRef = { subtask_id: string; title: string };

/** สิ่งที่บันทึกในตาราง events ซึ่งแก้ภายหลังไม่ได้ (BR-08) */
export type RecordedChange =
  | {
      action: "card_created";
      detail: {
        type: CardType;
        title: string;
        sprint?: SprintRef;
        /** เลขงานสร้างที่การ์ด QA ใบนี้ตรวจ */
        checks?: number;
      };
    }
  | {
      action: "card_updated";
      detail: { title?: { from: string; to: string }; detail_changed?: true };
    }
  | { action: "card_moved"; detail: { from: CardStatus; to: CardStatus; cause: MoveCause } }
  | {
      action: "card_scheduled";
      /** null คือ Backlog */
      detail: { from: SprintRef | null; to: SprintRef | null; cause: ScheduleCause };
    }
  | { action: "card_assigned"; detail: { user_id: string; name: string } }
  | { action: "card_unassigned"; detail: { user_id: string | null; cause: UnassignCause } }
  | { action: "card_deleted"; detail?: undefined }
  | { action: "card_restored"; detail?: undefined }
  | { action: "subtasks_added"; detail: { titles: string[] } }
  | { action: "subtask_ticked"; detail: SubtaskRef }
  | { action: "subtask_unticked"; detail: SubtaskRef }
  | { action: "subtask_removed"; detail: SubtaskRef }
  /** บันทึกที่งานสร้าง card คือเลขการ์ด QA */
  | { action: "qa_added"; detail: { card: number } }
  | { action: "qa_removed"; detail: { card: number } }
  | { action: "qa_restored"; detail: { card: number } }
  | { action: "qa_checks_cleared"; detail: { subtasks: SubtaskRef[]; cause: RestartCause } };

/** สิ่งที่ส่งให้หน้าเว็บ มีเฉพาะค่าที่แสดง จึงไม่มีรหัสผู้ใช้ */
export type CardChange =
  | { action: "card_created"; title: string; sprint?: string; checks?: number }
  | { action: "card_updated"; title?: { from: string; to: string }; detail_changed: boolean }
  | { action: "card_moved"; from: CardStatus; to: CardStatus; cause: MoveCause }
  /** ชื่อสปรินต์ หรือ null คือ Backlog */
  | { action: "card_scheduled"; from: string | null; to: string | null; cause: ScheduleCause }
  | { action: "card_assigned"; name: string }
  | { action: "card_unassigned"; name: string; cause: UnassignCause }
  | { action: "card_deleted" }
  | { action: "card_restored" }
  | { action: "subtasks_added"; titles: string[] }
  | { action: "subtask_ticked"; title: string }
  | { action: "subtask_unticked"; title: string }
  | { action: "subtask_removed"; title: string }
  | { action: "qa_added"; card: number }
  | { action: "qa_removed"; card: number }
  | { action: "qa_restored"; card: number }
  | { action: "qa_checks_cleared"; titles: string[]; cause: RestartCause };

type Action = RecordedChange["action"];
type Fields = Record<string, unknown>;
type Shown<A extends Action> = Omit<Extract<CardChange, { action: A }>, "action">;

// เพิ่มชนิดใหม่ใน RecordedChange แล้วต้องเพิ่มตัวอ่านที่นี่ จึงจะผ่านการตรวจชนิดข้อมูล
const READERS: { [A in Action]: (fields: Fields, assignee: string) => Shown<A> | null } = {
  card_created: ({ title, sprint, checks }) => {
    if (!isText(title)) return null;
    // รายการก่อนมีสปรินต์ และการ์ดที่เพิ่มเข้า Backlog ไม่มี sprint
    const name = sprint === undefined ? undefined : readPlace(sprint);
    if (name === null || (sprint !== undefined && !name)) return null;
    // มีเฉพาะการ์ด QA
    if (checks !== undefined && !isCardNumber(checks)) return null;
    return { title, ...(name && { sprint: name }), ...(checks !== undefined && { checks }) };
  },
  card_updated: ({ title, detail_changed }) => {
    const isDetailChanged = detail_changed === true;
    if (title === undefined) return isDetailChanged ? { detail_changed: true } : null;
    if (!isFields(title) || !isText(title.from) || !isText(title.to)) return null;
    return { title: { from: title.from, to: title.to }, detail_changed: isDetailChanged };
  },
  card_moved: (fields) => {
    const from = CARD_STATUSES.find((status) => status === fields.from);
    const to = CARD_STATUSES.find((status) => status === fields.to);
    const cause = MOVE_CAUSES.find((known) => known === fields.cause);
    return from && to && cause ? { from, to, cause } : null;
  },
  card_scheduled: (fields) => {
    const from = readPlace(fields.from);
    const to = readPlace(fields.to);
    const cause = SCHEDULE_CAUSES.find((known) => known === fields.cause);
    return from !== undefined && to !== undefined && cause ? { from, to, cause } : null;
  },
  card_assigned: ({ name }) => (isText(name) ? { name } : null),
  card_unassigned: (fields, name) => {
    const cause = UNASSIGN_CAUSES.find((known) => known === fields.cause);
    return cause ? { name, cause } : null;
  },
  card_deleted: () => ({}),
  card_restored: () => ({}),
  subtasks_added: ({ titles }) =>
    Array.isArray(titles) && titles.length > 0 && titles.every(isText) ? { titles } : null,
  subtask_ticked: readTitle,
  subtask_unticked: readTitle,
  subtask_removed: readTitle,
  qa_added: readCard,
  qa_removed: readCard,
  qa_restored: readCard,
  qa_checks_cleared: ({ subtasks, cause }) => {
    const known = RESTART_CAUSES.find((value) => value === cause);
    if (!known || !Array.isArray(subtasks) || subtasks.length === 0) return null;
    const titles = subtasks.map((subtask) => (isFields(subtask) ? subtask.title : undefined));
    return titles.every(isText) ? { titles, cause: known } : null;
  },
};

/**
 * แปลงแถวจากฐานข้อมูลเป็นสิ่งที่แสดงได้ หรือ null ถ้าไม่รู้จักหรือข้อมูลไม่ครบ
 * เลือกเฉพาะช่องที่รู้จัก เพราะสเปกอื่นอาจเก็บค่าที่ไม่ควรส่งออก
 * assignee คือชื่อของคนที่ถูกเอาออกจากผู้รับผิดชอบ ซึ่งหาจากรายการมอบหมายก่อนหน้า
 */
export function readCardChange(
  action: string,
  detail: unknown,
  assignee: string | null,
): CardChange | null {
  if (!Object.hasOwn(READERS, action) || !isFields(detail)) return null;
  const known = action as Action;
  const fields = READERS[known](detail, assignee ?? "สมาชิก");
  return fields && ({ action: known, ...fields } as CardChange);
}

function readTitle({ title }: Fields): { title: string } | null {
  return isText(title) ? { title } : null;
}

function readCard({ card }: Fields): { card: number } | null {
  return isCardNumber(card) ? { card } : null;
}

/** ชื่อสปรินต์ null คือ Backlog หรือ undefined ถ้าข้อมูลไม่ครบ */
function readPlace(place: unknown): string | null | undefined {
  if (place === null) return null;
  return isFields(place) && isText(place.name) ? place.name : undefined;
}

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

const isCardNumber = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
