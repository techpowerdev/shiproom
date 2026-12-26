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
import { type DropTarget, isSamePlace } from "./card-order.ts";

const HOLD_MS = 350;
/** ขยับเกินนี้ก่อนครบเวลาแตะค้าง ถือว่าตั้งใจเลื่อนหน้าจอ */
const MOVE_PX = 6;
const EDGE_PX = 32;
/** ต้องลากไปทางขอบเกินนี้ก่อนจอจึงเลื่อน แค่จับการ์ดที่อยู่ใกล้ขอบไม่นับ */
const TOWARD_EDGE_PX = 16;
/** บางเครื่องส่ง click ตามหลังการแตะช้ากว่าปล่อยนิ้ว */
const TOUCH_CLICK_MS = 300;
const SCROLL_PX_PER_FRAME = 8;

type Point = { x: number; y: number };
type Drag = { card: Card; target: DropTarget | undefined };
type CardDragOptions = {
  container: RefObject<HTMLElement | null>;
  cards: Card[];
  isEnabled: boolean;
  onDrop: (card: Card, target: DropTarget) => void;
};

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
  const isLifted = useRef(false);

  useEffect(() => () => stopPress.current(), []);

  useEffect(() => {
    // Safari ไม่สนใจตัวรับที่เพิ่มหลังเริ่มแตะ จึงต้องมีไว้ตั้งแต่แรก จอจะได้ไม่เลื่อนระหว่างลาก
    const element = container.current;
    const keepStill = (event: TouchEvent) => {
      if (isLifted.current) event.preventDefault();
    };
    element?.addEventListener("touchmove", keepStill, { passive: false });
    return () => element?.removeEventListener("touchmove", keepStill);
  }, [container]);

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
    if (!card || !isEnabled || !event.isPrimary || event.button !== 0 || event.ctrlKey) return;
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
      const left = edgeSpeed(x, start.x, window.innerWidth);
      const top = edgeSpeed(y, start.y, window.innerHeight);
      if (left) container.current?.scrollBy({ left, behavior: "instant" });
      if (top) window.scrollBy({ top, behavior: "instant" });
      if (left || top) show();
      frame = requestAnimationFrame(scrollAtEdge);
    };
    const lift = () => {
      isLifted.current = true;
      current = { card, target: undefined };
      setDrag(current);
      show();
      frame = requestAnimationFrame(scrollAtEdge);
    };
    const hold = pointerType === "touch" ? setTimeout(lift, HOLD_MS) : undefined;

    const move = (moved: globalThis.PointerEvent) => {
      if (moved.pointerId !== pointerId) return;
      // เมนูของเบราว์เซอร์อาจกลืนการปล่อยเมาส์ไป
      if (pointerType === "mouse" && moved.buttons === 0) return stop();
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
        setTimeout(allowClick, pointerType === "touch" ? TOUCH_CLICK_MS : 0);
      }
      stop();
      if (target && !isSamePlace(latest.current.cards, card.number, target)) {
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
    // แตะค้างที่ลิงก์แล้วเบราว์เซอร์เปิดเมนูของลิงก์ ซึ่งขัดการลาก
    const blockMenu = (opened: Event) => opened.preventDefault();
    const allowClick = () => {
      isClickBlocked.current = false;
    };
    const stop = () => {
      clearTimeout(hold);
      cancelAnimationFrame(frame);
      isLifted.current = false;
      current = undefined;
      setDrag(undefined);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("keydown", cancelByKey);
      document.removeEventListener("contextmenu", blockMenu);
      stopPress.current = () => {};
    };

    point.current = start;
    stopPress.current = stop;
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", release);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("keydown", cancelByKey);
    if (pointerType === "touch") document.addEventListener("contextmenu", blockMenu);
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

function edgeSpeed(position: number, start: number, size: number): number {
  const moved = position - start;
  if (position < EDGE_PX && moved < -TOWARD_EDGE_PX) return -SCROLL_PX_PER_FRAME;
  return position > size - EDGE_PX && moved > TOWARD_EDGE_PX ? SCROLL_PX_PER_FRAME : 0;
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
