import type { CardStatus, CardType } from "./cards.ts";

// กติกาการเปลี่ยนสถานะของการ์ด ใช้ชุดเดียวกันทั้งคำสั่งจากหน้าเว็บและจาก agent

export type CardState = { type: CardType; status: CardStatus };

/** message อ่านต่อจากรหัสการ์ดได้ และบอกสิ่งที่ทำแทนได้เสมอ */
export type Rejection = { reason: string; rule?: string; message: string };

const QA_LOCKED: Rejection = {
  reason: "qa_not_supported",
  message: "เป็นการ์ด QA ซึ่งยังย้ายหรือติ๊กไม่ได้ ให้ทำที่การ์ดงานสร้างแทน",
};

/** เหตุผลที่คนย้ายการ์ดไปช่องนี้ไม่ได้ หรือ null ถ้าย้ายได้ */
export function checkMove({ type, status }: CardState, to: CardStatus): Rejection | null {
  if (status === to) return null;
  if (type === "qa") return QA_LOCKED;
  if (status === "done") {
    if (to === "in_progress") return null;
    return {
      reason: "done_reopens_to_in_progress",
      message: "เสร็จแล้ว เปิดใหม่ได้ด้วยการย้ายไปกำลังทำเท่านั้น",
    };
  }
  if (to === "review" && type === "general") {
    return {
      reason: "general_has_no_review",
      message: "เป็นงานทั่วไป ไม่มีช่องรอตรวจ ให้ย้ายไปเสร็จได้เลย",
    };
  }
  if (to === "done" && type === "build" && status !== "review") {
    return {
      reason: "build_needs_review",
      rule: "BR-04",
      message: "เป็นงานสร้าง ต้องย้ายไปรอตรวจก่อน แล้วจึงย้ายไปเสร็จ",
    };
  }
  return null;
}

/** ถูกส่งกลับ นับเฉพาะการเปิดการ์ดที่เสร็จแล้วใหม่ */
export const isReturned = (from: CardStatus, to: CardStatus) => from === "done" && to !== "done";

export type SubtaskChange =
  | { kind: "added" | "unticked" | "removed" }
  /** left คือจำนวนข้อที่ยังไม่ติ๊กหลังติ๊กข้อนี้แล้ว */
  | { kind: "ticked"; left: number };

/** เหตุผลที่แก้งานย่อยแบบนี้ไม่ได้ หรือ null ถ้าแก้ได้ */
export function checkSubtaskChange(
  { type, status }: CardState,
  kind: SubtaskChange["kind"],
): Rejection | null {
  if (type === "qa" && (kind === "ticked" || kind === "unticked")) return QA_LOCKED;
  if (status === "done") {
    return {
      reason: "card_done",
      message: "เสร็จแล้ว ย้ายกลับไปกำลังทำก่อนจึงแก้งานย่อยได้",
    };
  }
  return null;
}

/** สถานะหลังแก้งานย่อย ใช้เมื่อ checkSubtaskChange ให้ผ่านแล้ว */
export function statusAfterSubtaskChange(
  { type, status }: CardState,
  change: SubtaskChange,
): CardStatus {
  switch (change.kind) {
    case "ticked":
      // BR-02
      if (change.left === 0) return type === "build" ? "review" : "done";
      // BR-01
      return status === "todo" ? "in_progress" : status;
    case "added":
    case "unticked":
      return status === "review" ? "in_progress" : status;
    case "removed":
      return status;
  }
}
