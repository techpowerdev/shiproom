import {
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { CardStatus } from "../../../domain/cards.ts";
import type { Card } from "./api.ts";

/** before คือการ์ดที่จะอยู่ถัดไป null คือท้ายช่อง ช่องเสร็จเรียงตามเวลาจึงไม่มี */
export type DropTarget = { status: CardStatus; before?: number | null };

const HOLD_MS = 350;
/** ขยับเกินนี้ก่อนครบเวลาแตะค้าง ถือว่าตั้งใจเลื่อนหน้าจอ */
const MOVE_PX = 6;
const EDGE_PX = 48;
const SCROLL_PX_PER_FRAME = 8;

type Point = { x: number; y: number };
type Drag = { card: Card; target: DropTarget | undefined };
type CardDragOptions = {
  container: RefObject<HTMLElement | null>;
  cards: Card[];
  isEnabled: boolean;
  onDrop: (card: Card, target: DropTarget) => void;
};

/** ลำดับใหม่เมื่อวางการ์ด ใช้แสดงผลก่อนเซิร์ฟเวอร์ตอบ */
export function placeCard(cards: Card[], card: Card, { status, before }: DropTarget): Card[] {
  const others = cards.filter(({ number }) => number !== card.number);
  const moved = { ...card, status };
  // ใบที่เพิ่งเสร็จอยู่บนสุดของช่องเสร็จ
  if (status === "done") return [moved, ...others];
  const index = others.findIndex(({ number }) => number === before);
  return index === -1 ? [...others, moved] : others.toSpliced(index, 0, moved);
}

/** อยู่ตรงนั้นอยู่แล้ว จึงไม่ต้องสั่ง */
export function isSamePlace(cards: Card[], card: Card, target: DropTarget): boolean {
  if (card.status !== target.status) return false;
  if (card.status === "done") return true;
  const column = cards.filter(({ status }) => status === card.status);
  const next = column[column.findIndex(({ number }) => number === card.number) + 1];
  return (next?.number ?? null) === target.before;
}

/**
 * ลากการ์ดด้วยเมาส์หรือปากกาได้ทันที ส่วนนิ้วต้องแตะค้างก่อน เพื่อให้ยังปัดเลื่อนจอได้
 * คีย์บอร์ดใช้เมนู "ย้ายไป" แทน
 */
export function useCardDrag({ container, cards, isEnabled, onDrop }: CardDragOptions) {
  const [drag, setDrag] = useState<Drag>();
  const ghostElement = useRef<HTMLDivElement>(null);
  const point = useRef<Point>({ x: 0, y: 0 });
  // สิ่งที่ตัวรับเหตุการณ์ระดับ document ต้องเห็นเป็นค่าล่าสุดเสมอ
  const latest = useRef({ cards, onDrop });
  latest.current = { cards, onDrop };
  const stopPress = useRef(() => {});
  const isClickBlocked = useRef(false);

  useEffect(() => () => stopPress.current(), []);

  const placeGhost = useCallback((element: HTMLDivElement | null) => {
    ghostElement.current = element;
    if (element) {
      element.style.transform = `translate(${point.current.x}px, ${point.current.y}px)`;
    }
  }, []);

  const press = (event: PointerEvent<HTMLElement>) => {
    const item = (event.target as Element).closest<HTMLElement>("[data-card]");
    const card = cards.find(({ number }) => String(number) === item?.dataset.card);
    // เริ่มลากได้ทีละนิ้ว และเฉพาะปุ่มหลัก
    if (!card || !isEnabled || !event.isPrimary || event.button !== 0) return;
    stopPress.current();

    const { pointerId, pointerType } = event;
    const start = { x: event.clientX, y: event.clientY };
    let current: Drag | undefined;
    let frame = 0;

    const show = () => {
      if (!current) return;
      placeGhost(ghostElement.current);
      const target = findTarget(container.current, point.current, card);
      const { target: shown } = current;
      if (target?.status === shown?.status && target?.before === shown?.before) return;
      current = { card, target };
      setDrag(current);
    };
    const scrollAtEdge = () => {
      const { x, y } = point.current;
      const left = edgeSpeed(x, window.innerWidth);
      const top = edgeSpeed(y, window.innerHeight);
      if (left) container.current?.scrollBy({ left, behavior: "instant" });
      if (top) window.scrollBy({ top, behavior: "instant" });
      if (left || top) show();
      frame = requestAnimationFrame(scrollAtEdge);
    };
    const lift = () => {
      current = { card, target: undefined };
      setDrag(current);
      show();
      frame = requestAnimationFrame(scrollAtEdge);
    };
    const hold = pointerType === "touch" ? setTimeout(lift, HOLD_MS) : undefined;

    const move = (moved: globalThis.PointerEvent) => {
      if (moved.pointerId !== pointerId) return;
      point.current = { x: moved.clientX, y: moved.clientY };
      if (current) return show();
      if (Math.hypot(moved.clientX - start.x, moved.clientY - start.y) < MOVE_PX) return;
      if (hold) stop();
      else lift();
    };
    const release = (released: globalThis.PointerEvent) => {
      if (released.pointerId !== pointerId) return;
      const target = current?.target;
      if (current) {
        isClickBlocked.current = true;
        setTimeout(allowClick);
      }
      stop();
      if (target && !isSamePlace(latest.current.cards, card, target)) {
        latest.current.onDrop(card, target);
      }
    };
    const cancel = (cancelled: globalThis.PointerEvent) => {
      if (cancelled.pointerId === pointerId) stop();
    };
    const cancelByKey = (pressed: KeyboardEvent) => {
      if (pressed.key !== "Escape" || !current) return;
      isClickBlocked.current = true;
      document.addEventListener("pointerup", () => setTimeout(allowClick), { once: true });
      stop();
    };
    // ระหว่างลากด้วยนิ้ว จอต้องไม่เลื่อนตาม และเมนูของลิงก์ต้องไม่ขึ้น
    const keepStill = (touched: Event) => {
      if (current || touched.type === "contextmenu") touched.preventDefault();
    };
    const allowClick = () => {
      isClickBlocked.current = false;
    };
    const stop = () => {
      clearTimeout(hold);
      cancelAnimationFrame(frame);
      current = undefined;
      setDrag(undefined);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("keydown", cancelByKey);
      document.removeEventListener("touchmove", keepStill);
      document.removeEventListener("contextmenu", keepStill);
      stopPress.current = () => {};
    };

    point.current = start;
    stopPress.current = stop;
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", release);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("keydown", cancelByKey);
    if (pointerType === "touch") {
      document.addEventListener("touchmove", keepStill, { passive: false });
      document.addEventListener("contextmenu", keepStill);
    }
  };

  return {
    drag: drag && { ...drag, ghost: placeGhost },
    handlers: {
      onPointerDown: press,
      // ปล่อยเมาส์บนลิงก์เดิมหลังลาก เบราว์เซอร์ยังส่ง click มา
      onClickCapture: (event: MouseEvent) => {
        if (!isClickBlocked.current) return;
        event.preventDefault();
        event.stopPropagation();
      },
    },
  };
}

function edgeSpeed(position: number, size: number): number {
  if (position < EDGE_PX) return -SCROLL_PX_PER_FRAME;
  return position > size - EDGE_PX ? SCROLL_PX_PER_FRAME : 0;
}

/** ช่องและจุดแทรกใต้นิ้วหรือเมาส์ */
function findTarget(
  container: HTMLElement | null,
  { x, y }: Point,
  dragged: Card,
): DropTarget | undefined {
  const columns = [...(container?.querySelectorAll<HTMLElement>("[data-status]") ?? [])];
  // ใช้แค่แนวนอน จึงวางใต้การ์ดใบสุดท้ายของช่องสั้นๆ ได้
  const column = columns.find((candidate) => {
    const { left, right } = candidate.getBoundingClientRect();
    return x >= left && x <= right;
  });
  const status = column?.dataset.status as CardStatus | undefined;
  if (!column || !status) return undefined;
  if (status === "done") return { status };
  const next = [...column.querySelectorAll<HTMLElement>("[data-card]")].find((item) => {
    if (item.dataset.card === String(dragged.number)) return false;
    const { top, height } = item.getBoundingClientRect();
    return y < top + height / 2;
  });
  return { status, before: next ? Number(next.dataset.card) : null };
}
