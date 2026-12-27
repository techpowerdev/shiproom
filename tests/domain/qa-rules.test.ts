import { expect, test } from "vitest";
import {
  type CardRejection,
  checkAddQa,
  checkMove,
  checkMoves,
  checkRestoreQa,
  checkSubtaskChange,
  type PairState,
  statusAfterSubtaskChange,
} from "../../src/domain/card-rules.ts";
import {
  CARD_STATUSES,
  type CardStatus,
  parseCardTitle,
  qaCardTitle,
} from "../../src/domain/cards.ts";

const codeOf = (number: number) => `CAFE-${number}`;
const textOf = (rejection: CardRejection | null) =>
  typeof rejection?.message === "function" ? rejection.message(codeOf) : rejection?.message;

const pairOf = (number: number, status: CardStatus, change: Partial<PairState> = {}) => ({
  number,
  status,
  deleted: false,
  restorable: false,
  ...change,
});
const buildCard = (status: CardStatus, qa: CardStatus) => ({
  number: 7,
  type: "build" as const,
  status,
  pair: pairOf(8, qa),
});
const qaCard = (status: CardStatus, build: PairState) => ({
  number: 8,
  type: "qa" as const,
  status,
  pair: build,
});

const QA_STATUSES = ["todo", "in_progress"] as const;
const everyPair = CARD_STATUSES.flatMap((build) => QA_STATUSES.map((qa) => ({ build, qa })));

test.each(everyPair)(
  "BR-03 งานสร้างที่ $build กับ QA ที่ $qa ไปเสร็จไม่ได้ ทางอื่นเหมือนไม่มีคู่ (AC-5, AC-6)",
  ({ build, qa }) => {
    const card = buildCard(build, qa);
    for (const to of CARD_STATUSES) {
      if (to === "done" && build !== "done") {
        const rejection = checkMove(card, to);
        expect(rejection).toMatchObject({ reason: "qa_not_passed", rule: "BR-03", qaCard: 8 });
        expect(textOf(rejection)).toContain("CAFE-8");
      } else {
        expect(checkMove(card, to), to).toEqual(checkMove({ ...card, pair: null }, to));
      }
    }
  },
);

test.each(everyPair)("การ์ด QA ที่ $qa เมื่องานสร้างอยู่ $build (AC-7, AC-8)", ({ build, qa }) => {
  const card = qaCard(qa, pairOf(7, build));
  const reasonFor = (to: CardStatus) => checkMove(card, to)?.reason;
  const notReady = build === "review" ? undefined : "qa_not_ready";
  expect(reasonFor("todo")).toBeUndefined();
  expect(reasonFor("in_progress")).toBe(qa === "in_progress" ? undefined : notReady);
  expect(reasonFor("review")).toBe("qa_has_no_review");
  expect(reasonFor("done")).toBe("qa_needs_result");
  for (const kind of ["ticked", "unticked"] as const) {
    expect(checkSubtaskChange(card, kind)?.reason, kind).toBe(notReady);
  }
  for (const kind of ["added", "removed"] as const) {
    expect(checkSubtaskChange(card, kind), kind).toBeNull();
  }
});

test("ยังไม่พร้อมตรวจบอกรหัสงานสร้างและสิ่งที่รอ (AC-7, AC-11)", () => {
  const messageWhen = (build: PairState) => textOf(checkMove(qaCard("todo", build), "in_progress"));
  expect(messageWhen(pairOf(7, "todo"))).toContain("รอ CAFE-7");
  expect(messageWhen(pairOf(7, "done"))).toContain("CAFE-7 เสร็จไปก่อนตรวจ");
  // อยู่รอตรวจแต่ถูกลบ ก็ยังตรวจไม่ได้
  const deleted = { deleted: true, restorable: true };
  expect(messageWhen(pairOf(7, "review", deleted))).toContain("กู้คืนก่อน");
  const expired = { deleted: true, restorable: false };
  expect(messageWhen(pairOf(7, "review", expired))).toContain("ลบการ์ด QA ใบนี้ได้");
});

test("การ์ด QA ที่ติ๊กครบยังอยู่กำลังทำ และข้อแรกเริ่มงาน (AC-8)", () => {
  for (const left of [0, 1]) {
    for (const status of QA_STATUSES) {
      const change = { kind: "ticked", left } as const;
      expect(statusAfterSubtaskChange({ type: "qa", status }, change)).toBe("in_progress");
    }
  }
  for (const kind of ["added", "unticked", "removed"] as const) {
    for (const status of QA_STATUSES) {
      expect(statusAfterSubtaskChange({ type: "qa", status }, { kind })).toBe(status);
    }
  }
});

test("การ์ด QA ที่เสร็จแล้วย้ายออกไม่ได้ เพราะเปิดใหม่เป็นหน้าที่ของ qa/002", () => {
  const card = qaCard("done", pairOf(7, "done"));
  for (const to of ["todo", "in_progress", "review"] as const) {
    expect(checkMove(card, to), to).not.toBeNull();
  }
});

test.each(QA_STATUSES)("ย้ายทั้งคู่จากรอตรวจ ตรวจ QA ที่ %s กับสถานะหลังคำสั่ง (AC-10)", (qa) => {
  const cards = [buildCard("review", qa), qaCard(qa, pairOf(7, "review"))];
  for (const list of [cards, cards.toReversed()]) {
    const [rejection, ...others] = checkMoves(list, "in_progress");
    expect(others).toEqual([]);
    expect(rejection).toMatchObject({ number: 8, reason: "qa_not_ready" });
    expect(textOf(rejection ?? null)).toContain("รอ CAFE-7");
    expect(checkMoves(list, "todo")).toEqual([]);
    const reasons = checkMoves(list, "done").map(({ reason }) => reason);
    expect(reasons.sort()).toEqual(["qa_needs_result", "qa_not_passed"]);
  }
});

test("จัดลำดับในช่องเดิมได้เสมอ และงานสร้างใบอื่นออกจากรอตรวจไม่กระทบ (AC-7, AC-10)", () => {
  const checking = qaCard("in_progress", pairOf(7, "review"));
  const other = { ...buildCard("review", "todo"), number: 9, pair: pairOf(10, "todo") };
  expect(checkMoves([checking, other], "in_progress")).toEqual([]);
  // งานสร้างไม่ได้ออกจากรอตรวจ
  const stale = qaCard("in_progress", pairOf(7, "in_progress"));
  expect(checkMoves([buildCard("in_progress", "in_progress"), stale], "in_progress")).toEqual([]);
});

test("สร้างคู่ได้เฉพาะงานสร้างที่ยังไม่เสร็จ (AC-2)", () => {
  for (const status of CARD_STATUSES) {
    const expected = status === "done" ? "build_done" : undefined;
    expect(checkAddQa({ type: "build", status })?.reason, status).toBe(expected);
    expect(checkAddQa({ type: "general", status })?.reason).toBe("not_a_build");
    expect(checkAddQa({ type: "qa", status })?.reason).toBe("not_a_build");
  }
});

test("กู้คืนการ์ด QA ไม่ได้ถ้างานสร้างเสร็จแล้วหรือมีใบอื่น (AC-12)", () => {
  for (const status of CARD_STATUSES) {
    for (const deleted of [false, true]) {
      for (const restorable of deleted ? [false, true] : [false]) {
        const build = pairOf(7, status, { deleted, restorable });
        const rejection = checkRestoreQa(build, null);
        expect(rejection?.reason).toBe(status === "done" ? "build_done" : undefined);
        if (rejection) expect(textOf(rejection)).toContain("CAFE-7");
      }
    }
  }
  const taken = checkRestoreQa(pairOf(7, "todo"), 9);
  expect(taken?.reason).toBe("build_has_qa");
  expect(textOf(taken)).toContain("CAFE-9");
});

test("ชื่อการ์ด QA ยาวไม่เกินที่เก็บได้และผ่านตัวตรวจชื่อ (AC-2)", () => {
  expect(qaCardTitle("ทำเมนู")).toBe("ตรวจ: ทำเมนู");
  for (const title of [
    "ก".repeat(200),
    "🚀".repeat(200),
    `${"ก".repeat(193)} ${"ข".repeat(6)}`,
    "e\u0301".repeat(100),
  ]) {
    const qaTitle = qaCardTitle(parseCardTitle(title) as string);
    expect([...qaTitle].length).toBeLessThanOrEqual(200);
    expect(parseCardTitle(qaTitle)).toBe(qaTitle);
  }
});
