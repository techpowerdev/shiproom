import { useEffect, useRef, useState } from "react";
import type { CardStatus } from "../../../domain/cards.ts";
import { isStillSignedInAs } from "../../api.ts";
import type { Refresh } from "../../components/org-screen.tsx";
import {
  type Card,
  type CardCommands,
  cardCommands,
  describeCardFailure,
  readDenied,
  type SprintRef,
  STATUS_NAMES,
} from "./api.ts";
import { type DropTarget, placeCard } from "./card-order.ts";
import { placeName } from "./place-select.tsx";

type BoardCommandOptions = {
  orgId: string;
  userId: string;
  projectId: string;
  cards: Card[];
  refresh: Refresh;
  onDenied: (status: number) => void;
};

type Dropped = { number: number; target: DropTarget; isSaved: boolean };

/** คำสั่งที่สั่งจากบอร์ดโดยตรง ทำทีละคำสั่งตามลำดับที่สั่ง ผิดหรือไม่สำเร็จแล้วการ์ดกลับที่เดิมพร้อมเหตุผล */
export function useBoardCommand(options: BoardCommandOptions) {
  const { orgId, userId, projectId, cards, refresh, onDenied } = options;
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string>();
  const [pendingCount, setPendingCount] = useState(0);
  // ตำแหน่งที่เพิ่งวาง แสดงระหว่างรอเซิร์ฟเวอร์
  const [dropped, setDropped] = useState<Dropped[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: บอร์ดชุดใหม่มีผลของคำสั่งที่บันทึกแล้วอยู่ในตัว
  useEffect(() => {
    setDropped((waiting) => waiting.filter(({ isSaved }) => !isSaved));
  }, [cards]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const run = (
    work: (commands: CardCommands) => Promise<Card[]>,
    /** ทำเมื่อเซิร์ฟเวอร์บันทึกแล้ว และคืนข้อความที่จะบอก */
    report: (changed: Card[]) => string,
  ): Promise<boolean> => {
    setPendingCount((count) => count + 1);
    setMessage("");
    setError(undefined);
    const task = queue.current.then(() => attempt(work, report));
    queue.current = task;
    return task.finally(() => setPendingCount((count) => count - 1));
  };

  const attempt = async (
    work: (commands: CardCommands) => Promise<Card[]>,
    report: (changed: Card[]) => string,
  ): Promise<boolean> => {
    try {
      if (!(await isStillSignedInAs(userId))) {
        location.reload();
        return false;
      }
      setMessage(report(await work(cardCommands(orgId, projectId))));
      await refresh();
      return true;
    } catch (failure) {
      const denied = readDenied(failure);
      if (denied) {
        onDenied(denied);
        return false;
      }
      setError(describeCardFailure(failure));
      await refresh();
      return false;
    }
  };

  const move = (chosen: Card[], status: CardStatus) =>
    run(
      (commands) => commands.move(numbersOf(chosen), status),
      (moved) => `ย้าย ${chosen.length} ใบไป${STATUS_NAMES[status]}แล้ว${describeLeft(moved)}`,
    );

  const shown = dropped.reduce((all, { number, target }) => placeCard(all, number, target), cards);

  return {
    cards: shown,
    message,
    setMessage: (text: string) => {
      setMessage(text);
      setError(undefined);
    },
    error,
    isBusy: pendingCount > 0,
    move,
    assign: (chosen: Card[], user: string | null, name: string | null) =>
      run(
        (commands) => commands.assign(numbersOf(chosen), user),
        () =>
          name
            ? `มอบหมาย ${chosen.length} ใบให้ ${name} แล้ว`
            : `เอาผู้รับผิดชอบออกจาก ${chosen.length} ใบแล้ว`,
      ),
    /** ย้ายไปสปรินต์ หรือ Backlog เมื่อ place เป็น null */
    schedule: (chosen: Card[], place: SprintRef | null) =>
      run(
        (commands) => commands.schedule(numbersOf(chosen), place?.id ?? null),
        () => `ย้าย ${chosen.length} ใบไป ${placeName(place)} แล้ว`,
      ),
    drop: (card: Card, target: DropTarget) => {
      const drop = { number: card.number, target, isSaved: false };
      // คนอื่นอาจย้ายการ์ดไประหว่างที่ลากอยู่
      const from = shown.find(({ number }) => number === card.number)?.status ?? card.status;
      setDropped((waiting) => [...waiting, drop]);
      return run(
        (commands) => commands.move([card.number], target.status, target.before),
        (moved) => {
          // คงตำแหน่งที่วางไว้จนกว่าบอร์ดชุดใหม่จะมาถึง การ์ดจึงไม่เด้งกลับ
          setDropped((waiting) =>
            waiting.map((other) => (other === drop ? { ...drop, isSaved: true } : other)),
          );
          return from === target.status
            ? "เปลี่ยนลำดับแล้ว"
            : `ย้ายไป${STATUS_NAMES[target.status]}แล้ว${describeLeft(moved)}`;
        },
      ).then((isDone) => {
        if (!isDone) setDropped((waiting) => waiting.filter((other) => other !== drop));
        return isDone;
      });
    },
  };
}

const numbersOf = (cards: Card[]) => cards.map(({ number }) => number);

/** คนย้ายไปรอตรวจหรือเสร็จทั้งที่งานย่อยยังไม่ครบได้ แต่ต้องรู้ว่ายังเหลือ */
function describeLeft(moved: Card[]): string {
  const left = moved
    .filter(({ status }) => status === "review" || status === "done")
    .reduce((sum, { subtasks }) => sum + subtasks.total - subtasks.done, 0);
  return left > 0 ? ` ยังเหลืองานย่อย ${left} ข้อ` : "";
}
