import type { CardStatus, CardType, CreatableCardType } from "../../../domain/cards.ts";
import { orgPath, type Project, post, RequestError, send } from "../../api.ts";

export type Card = { number: number; type: CardType; title: string; status: CardStatus };
export type Board = { project: Project; cards: Card[] };

export const STATUS_NAMES: Record<CardStatus, string> = {
  todo: "รอทำ",
  in_progress: "กำลังทำ",
  review: "รอตรวจ",
  done: "เสร็จ",
};
export const TYPE_NAMES: Record<CardType, string> = {
  build: "งานสร้าง",
  qa: "QA",
  general: "ทั่วไป",
};

// projectId มาจากเซิร์ฟเวอร์เสมอ ห้ามใช้ค่าจาก URL ของหน้า
const projectPath = (orgId: string, projectId: string, rest = "") =>
  orgPath(orgId, `projects/${encodeURIComponent(projectId)}${rest}`);

export const getBoard = (orgId: string, projectId: string) =>
  send<Board>(projectPath(orgId, projectId));

export const createProject = async (orgId: string, fields: { name: string; key: string }) =>
  (await post<{ project: Project }>(orgPath(orgId, "projects"), fields)).project;

export const renameProject = (orgId: string, projectId: string, name: string) =>
  post<{ project: Project }>(projectPath(orgId, projectId, "/actions/update_project"), { name });

export const createCard = async (
  orgId: string,
  projectId: string,
  fields: { title: string; type: CreatableCardType },
  createKey: string,
) => {
  const path = projectPath(orgId, projectId, "/actions/create_card");
  return (await post<{ card: Card }>(path, fields, { "Idempotency-Key": createKey })).card;
};

/** รายละเอียดแรกที่เซิร์ฟเวอร์ส่งมากับข้อผิดพลาด */
type Detail = {
  field?: string;
  reason?: string;
  project?: Pick<Project, "key" | "name">;
  card?: Pick<Card, "number" | "title">;
};

export function readFailure(failure: unknown): Detail & { status?: number } {
  if (!(failure instanceof RequestError)) return {};
  return { ...(failure.details as Detail[])[0], status: failure.status };
}
