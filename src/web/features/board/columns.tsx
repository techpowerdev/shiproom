import { useLayoutEffect, useRef, useState } from "react";
import { CARD_STATUSES } from "../../../domain/cards.ts";
import { Link } from "../../router.tsx";
import { type Board, type Card, STATUS_NAMES, TYPE_NAMES } from "./api.ts";
import { useCardDrag } from "./card-drag.ts";
import type { DropTarget } from "./card-order.ts";

type ColumnsProps = {
  projectKey: string;
  /** การ์ดที่ตรงตัวกรอง ตามลำดับบนบอร์ด */
  cards: Card[];
  done: Board["done"];
  /** ใบที่เสร็จซึ่งอ่านมาแล้ว รวมใบที่ถูกกรองออก */
  loadedDoneCount: number;
  isFiltered: boolean;
  labels: Map<string, string>;
  /** ไม่มีค่าเมื่อไม่ได้อยู่ในโหมดเลือก */
  selected: ReadonlySet<number> | undefined;
  /** ไม่มีค่าระหว่างที่คำสั่งก่อนหน้ายังไม่เสร็จ */
  onToggle: ((number: number) => void) | undefined;
  canDrag: boolean;
  onDrop: (card: Card, target: DropTarget) => void;
  cardHref: (number: number) => string;
  onOpen: () => void;
  showMoreDone: () => Promise<void>;
};

export function Columns(props: ColumnsProps) {
  const { projectKey, cards, done, loadedDoneCount, isFiltered, labels, selected } = props;
  const { onToggle, canDrag, onDrop, cardHref, onOpen, showMoreDone } = props;
  const container = useRef<HTMLElement>(null);
  const { drag, handlers } = useCardDrag({ container, cards, isEnabled: canDrag, onDrop });
  const columns = CARD_STATUSES.map((status) => {
    const inColumn = cards.filter((card) => card.status === status);
    // ช่องเสร็จแสดงไม่ครบได้ จำนวนจึงมาจากเซิร์ฟเวอร์ ยกเว้นตอนกรองซึ่งนับเฉพาะใบที่ตรง
    const total = status === "done" && !isFiltered ? done.total : inColumn.length;
    return { status, name: STATUS_NAMES[status], cards: inColumn, total };
  });

  const jumpTo = (index: number) => {
    const [first, target] = [0, index].map((at) => container.current?.children[at]);
    if (!first || !target) return;
    const left = target.getBoundingClientRect().left - first.getBoundingClientRect().left;
    container.current?.scrollTo({ left });
  };

  return (
    <>
      <nav className="board-jumps" aria-label="ไปที่ช่อง">
        {columns.map((column, index) => (
          <button key={column.status} type="button" onClick={() => jumpTo(index)}>
            {column.name} <strong>{column.total}</strong>
          </button>
        ))}
      </nav>
      <section
        ref={container}
        className={`board-columns ${drag ? "board-dragging" : ""}`}
        aria-label="ช่องของบอร์ด"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: บนมือถือส่วนนี้เลื่อนแนวนอน คีย์บอร์ดต้องเลื่อนได้
        tabIndex={0}
        {...handlers}
      >
        {columns.map((column) => {
          const target = drag?.target?.status === column.status ? drag.target : undefined;
          return (
            <section
              key={column.status}
              className={`board-column ${target ? "board-drop" : ""}`}
              data-status={column.status}
              aria-labelledby={`column-${column.status}`}
            >
              <h2 id={`column-${column.status}`} tabIndex={-1}>
                {column.name} <span>{column.total}</span>
              </h2>
              {column.cards.length === 0 ? (
                <p>{isFiltered ? "ไม่มีการ์ดที่ตรง" : "ยังไม่มีการ์ด"}</p>
              ) : (
                <ul>
                  {column.cards.map((card) => (
                    <li
                      key={card.number}
                      data-card={card.number}
                      className={[
                        "board-card",
                        drag?.card.number === card.number && "board-card-lifted",
                        target?.before === card.number && "board-card-before",
                        target?.before === null &&
                          card === column.cards.at(-1) &&
                          "board-card-after",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <span className="code">
                        {projectKey}-{card.number}
                      </span>{" "}
                      <span className={`board-type board-type-${card.type}`}>
                        {TYPE_NAMES[card.type]}
                      </span>
                      {selected ? (
                        <label className="board-pick">
                          <input
                            type="checkbox"
                            checked={selected.has(card.number)}
                            disabled={!onToggle}
                            onChange={() => onToggle?.(card.number)}
                          />
                          <bdi>{card.title}</bdi>
                        </label>
                      ) : (
                        <p>
                          <Link
                            id={`card-${card.number}`}
                            href={cardHref(card.number)}
                            onClick={onOpen}
                            draggable={false}
                          >
                            <bdi>{card.title}</bdi>
                          </Link>
                        </p>
                      )}
                      <CardMeta card={card} labels={labels} />
                    </li>
                  ))}
                </ul>
              )}
              {column.status === "done" && done.next_cursor && (
                <MoreDone
                  text={
                    isFiltered
                      ? `ยังไม่ได้ค้นอีก ${done.total - loadedDoneCount} ใบที่เสร็จก่อนหน้านี้`
                      : `แสดง ${loadedDoneCount} จาก ${done.total} ใบ`
                  }
                  showMore={showMoreDone}
                />
              )}
            </section>
          );
        })}
      </section>
      {drag && (
        <div className="board-card board-ghost" aria-hidden="true" ref={drag.ghost}>
          <span className="code">
            {projectKey}-{drag.card.number}
          </span>
          <p>
            <bdi>{drag.card.title}</bdi>
          </p>
        </div>
      )}
    </>
  );
}

function CardMeta({ card, labels }: { card: Card; labels: Map<string, string> }) {
  const { assignee_id, subtasks } = card;
  if (!assignee_id && subtasks.total === 0) return null;
  return (
    <p className="board-card-meta">
      {assignee_id && (
        <span>
          ผู้รับผิดชอบ <bdi>{labels.get(assignee_id) ?? "สมาชิก"}</bdi>
        </span>
      )}
      {subtasks.total > 0 && (
        <span>
          งานย่อย {subtasks.done}/{subtasks.total}
        </span>
      )}
    </p>
  );
}

type MoreDoneProps = { text: string; showMore: () => Promise<void> };

function MoreDone({ text, showMore }: MoreDoneProps) {
  const [isLoading, setIsLoading] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const lastShown = useRef<HTMLElement>(undefined);

  useLayoutEffect(() => {
    const shownButton = button.current;
    return () => {
      // แสดงครบแล้วปุ่มหายไป ส่ง focus ให้การ์ดก่อนใบใหม่ เพื่ออ่านต่อจากเดิมได้
      if (document.activeElement === shownButton) lastShown.current?.focus({ preventScroll: true });
    };
  }, []);

  const load = async () => {
    if (isLoading) return;
    const column = button.current?.closest("section");
    const items = column?.querySelectorAll<HTMLElement>("li a, li input");
    // กรองอยู่แล้วช่องอาจไม่มีใบไหนเลย
    lastShown.current =
      items?.[items.length - 1] ?? column?.querySelector<HTMLElement>("h2") ?? undefined;
    setIsLoading(true);
    await showMore();
    setIsLoading(false);
  };

  return (
    <>
      <p>{text}</p>
      <button
        ref={button}
        type="button"
        className="button board-more"
        aria-disabled={isLoading}
        onClick={() => void load()}
      >
        {isLoading ? "กำลังโหลด" : "ดูเพิ่ม"}
      </button>
    </>
  );
}
