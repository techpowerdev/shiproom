import type { CardStatus, CardType } from "./cards.ts";

// กติกาการเปลี่ยนสถานะของการ์ด ใช้ชุดเดียวกันทั้งคำสั่งจากหน้าเว็บและจาก agent

/** อีกใบของคู่ */
export type PairState = {
  number: number;
  status: CardStatus;
  deleted: boolean;
  /** ถูกลบและยังกู้คืนได้ */
  restorable: boolean;
};

export type CardState = {
  type: CardType;
  status: CardStatus;
  /** งานสร้างมีเฉพาะการ์ด QA ที่ยังไม่ถูกลบ การ์ด QA มีงานสร้างเสมอแม้ถูกลบแล้ว */
  pair: PairState | null;
};

/** message อ่านต่อจากรหัสการ์ดได้ และบอกสิ่งที่ทำแทนได้เสมอ */
export type Rejection = { reason: string; rule?: string; message: string };

/** รหัสการ์ดที่คนอ่าน เช่น CAFE-7 */
type CodeOf = (number: number) => string;

/** เหมือน Rejection แต่ข้อความอาจอ้างถึงอีกใบของคู่ */
export type CardRejection = Omit<Rejection, "message"> & {
  message: string | ((codeOf: CodeOf) => string);
  /** เลขการ์ด QA ที่ต้องผ่านก่อน */
  qaCard?: number;
};

/** พร้อมตรวจเมื่องานสร้างอยู่รอตรวจและไม่ได้ถูกลบ */
const isReadyForQa = ({ pair }: CardState) => pair?.status === "review" && !pair.deleted;

const qaNotReady = ({ pair }: CardState): CardRejection => ({
  reason: "qa_not_ready",
  message: (codeOf) => {
    if (!pair) return "ยังตรวจไม่ได้ เพราะไม่มีงานสร้างที่ผูกไว้";
    const build = codeOf(pair.number);
    if (pair.deleted) {
      return pair.restorable
        ? `ยังตรวจไม่ได้ ${build} ถูกลบแล้ว กู้คืนก่อนจึงตรวจได้`
        : `ตรวจไม่ได้ ${build} กู้คืนไม่ได้แล้ว ลบการ์ด QA ใบนี้ได้`;
    }
    if (pair.status === "done") return `ยังตรวจไม่ได้ ${build} เสร็จไปก่อนตรวจ เปิดงานใหม่ก่อน`;
    return `ยังตรวจไม่ได้ รอ ${build} ทำเสร็จและไปช่องรอตรวจก่อน`;
  },
});

/** เหตุผลที่การ์ด QA ไปช่องนี้ไม่ได้ ไม่ว่าตอนนี้อยู่ช่องไหน */
function checkQaTarget(card: CardState, to: CardStatus): CardRejection | null {
  switch (to) {
    case "review":
      return { reason: "qa_has_no_review", message: "เป็นการ์ด QA ไม่มีช่องรอตรวจ ให้ย้ายไปกำลังทำแทน" };
    case "done":
      return {
        reason: "qa_needs_result",
        message: "เป็นการ์ด QA เสร็จได้ด้วยผลตรวจเท่านั้น ย้ายไปเสร็จเองไม่ได้",
      };
    case "in_progress":
      return isReadyForQa(card) ? null : qaNotReady(card);
    case "todo":
      return null;
  }
}

/**
 * ตรวจการ์ดทุกใบของคำสั่งย้ายเดียวกัน คืนเหตุผลของทุกใบที่ย้ายไม่ได้
 * ถ้างานสร้างออกจากรอตรวจในคำสั่งนี้ด้วย ต้องตรวจการ์ด QA กับสถานะหลังคำสั่ง
 * แม้การ์ด QA อยู่ช่องปลายทางแล้ว เพราะต้องกลับไปรอทำ
 */
export function checkMoves(
  cards: (CardState & { number: number })[],
  to: CardStatus,
): (CardRejection & { number: number })[] {
  const leaving = new Set(
    cards.filter((card) => leavesReview(card, to)).map(({ number }) => number),
  );
  return cards.flatMap((card) => {
    const { pair, number } = card;
    const rejection =
      card.type === "qa" && pair && leaving.has(pair.number)
        ? checkQaTarget({ ...card, pair: { ...pair, status: to } }, to)
        : checkMove(card, to);
    return rejection ? [{ ...rejection, number }] : [];
  });
}

/** งานสร้างที่ออกจากรอตรวจ การ์ด QA ของใบนั้นต้องเริ่มตรวจใหม่ */
export const leavesReview = ({ type, status }: CardState, to: CardStatus) =>
  type === "build" && status === "review" && to !== "review";

/** เหตุผลที่คนย้ายการ์ดไปช่องนี้ไม่ได้ หรือ null ถ้าย้ายได้ */
export function checkMove(card: CardState, to: CardStatus): CardRejection | null {
  const { type, status, pair } = card;
  if (status === to) return null;
  if (type === "qa") {
    const rejection = checkQaTarget(card, to);
    if (rejection) return rejection;
  }
  if (type === "build" && to === "done" && pair) {
    return {
      reason: "qa_not_passed",
      rule: "BR-03",
      message: (codeOf) => `ยังเสร็จไม่ได้ ต้องให้การ์ด QA ${codeOf(pair.number)} ผ่านก่อน`,
      qaCard: pair.number,
    };
  }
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
  card: CardState,
  kind: SubtaskChange["kind"],
): CardRejection | null {
  const { type, status } = card;
  const isTick = kind === "ticked" || kind === "unticked";
  if (type === "qa" && isTick && !isReadyForQa(card)) return qaNotReady(card);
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
  { type, status }: Pick<CardState, "type" | "status">,
  change: SubtaskChange,
): CardStatus {
  switch (change.kind) {
    case "ticked":
      // BR-02 การ์ด QA จบได้ด้วยผลตรวจเท่านั้น
      if (change.left === 0 && type !== "qa") return type === "build" ? "review" : "done";
      // BR-01
      return status === "todo" ? "in_progress" : status;
    case "added":
    case "unticked":
      return status === "review" ? "in_progress" : status;
    case "removed":
      return status;
  }
}

/** เหตุผลที่สร้างการ์ด QA ให้ใบนี้ไม่ได้ ใช้เมื่อรู้แล้วว่ายังไม่มีคู่ */
export function checkAddQa({
  type,
  status,
}: Pick<CardState, "type" | "status">): CardRejection | null {
  if (type !== "build") {
    return {
      reason: "not_a_build",
      message: "ไม่ใช่งานสร้าง จึงมีการ์ด QA ไม่ได้ ให้เพิ่มงานสร้างใหม่แทน",
    };
  }
  if (status === "done") {
    return {
      reason: "build_done",
      message: "เสร็จแล้ว ย้ายกลับไปกำลังทำก่อนจึงสร้างการ์ด QA ได้",
    };
  }
  return null;
}

/** เหตุผลที่กู้คืนการ์ด QA ไม่ได้ otherQa คือการ์ด QA ใบอื่นที่ใช้อยู่ของงานสร้างเดียวกัน */
export function checkRestoreQa(build: PairState, otherQa: number | null): CardRejection | null {
  if (build.status === "done") {
    return {
      reason: "build_done",
      message: (codeOf) => {
        const code = codeOf(build.number);
        if (!build.deleted) return `กู้คืนไม่ได้ ${code} เสร็จแล้ว ย้าย ${code} กลับไปกำลังทำก่อน`;
        return build.restorable
          ? `กู้คืนไม่ได้ ${code} เสร็จแล้วและถูกลบ กู้คืน ${code} แล้วย้ายกลับไปกำลังทำก่อน`
          : `กู้คืนไม่ได้ ${code} เสร็จแล้วและกู้คืนไม่ได้แล้ว ให้เพิ่มงานสร้างใหม่แทน`;
      },
    };
  }
  if (otherQa !== null) {
    return {
      reason: "build_has_qa",
      message: (codeOf) =>
        `กู้คืนไม่ได้ ${codeOf(build.number)} มีการ์ด QA ${codeOf(otherQa)} แล้ว ใช้ใบนั้นหรือลบก่อน`,
    };
  }
  return null;
}
