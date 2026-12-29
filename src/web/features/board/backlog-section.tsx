import { useState } from "react";
import { Menu } from "../../components/menu.tsx";
import type { Card } from "./api.ts";
import { CardFace } from "./card-face.tsx";
import { MoreDone } from "./columns.tsx";
import type { SectionKey, Sprint } from "./sprint-api.ts";
import { formatPeriod } from "./sprint-dates.ts";

type BacklogSectionProps = {
  sectionKey: SectionKey;
  projectKey: string;
  today: string;
  /** ไม่มีค่าคือส่วนของ Backlog */
  sprint: Sprint | undefined;
  /** การ์ดที่ตรงตัวกรอง */
  openCards: Card[];
  doneCards: Card[];
  /** ใบที่เสร็จ loaded นับใบที่ถูกกรองออกด้วย และเป็น undefined เมื่อยังไม่เคยอ่าน */
  done: { total: number; loaded: number | undefined; hasMore: boolean };
  isFiltered: boolean;
  isDoneOpen: boolean;
  onToggleDone: () => Promise<void>;
  showMoreDone: () => Promise<void>;
  labels: Map<string, string>;
  selected: ReadonlySet<number> | undefined;
  onToggle: ((number: number) => void) | undefined;
  cardHref: (number: number) => string;
  onOpen: () => void;
  onStart: () => void;
  onEdit: () => void;
  onDelete: () => void;
};

/** สปรินต์หนึ่งอันหรือ Backlog พร้อมการ์ดข้างใน */
export function BacklogSection(props: BacklogSectionProps) {
  const { sectionKey, today, sprint, openCards, doneCards, done, isFiltered } = props;
  const { isDoneOpen, onToggleDone, showMoreDone, onStart, onEdit, onDelete } = props;
  const [isLoading, setIsLoading] = useState(false);
  const headingId = `section-${sectionKey}`;

  const toggleDone = async () => {
    if (isLoading) return;
    setIsLoading(true);
    await onToggleDone();
    setIsLoading(false);
  };
  const unsearched = done.total - (isDoneOpen ? (done.loaded ?? 0) : 0);

  return (
    <section className="backlog-section" aria-labelledby={headingId}>
      <div className="backlog-head">
        <h2 id={headingId} tabIndex={-1}>
          <bdi>{sprint?.name ?? "Backlog"}</bdi>
        </h2>
        {sprint?.status === "running" && <span className="backlog-running">กำลังรัน</span>}
        {sprint && <span>{formatPeriod(sprint.starts_on, sprint.ends_on, today)}</span>}
        {sprint?.status === "planned" && (
          <button
            type="button"
            className="button"
            aria-label={`เริ่ม ${sprint.name}`}
            onClick={onStart}
          >
            เริ่ม
          </button>
        )}
        {sprint && (
          <Menu name={`จัดการ ${sprint.name}`} label="จัดการ" className="move-menu" hasActions>
            <ul>
              <li>
                <button type="button" onClick={onEdit}>
                  แก้สปรินต์
                </button>
              </li>
              {sprint.status === "planned" && (
                <li>
                  <button type="button" onClick={onDelete}>
                    ลบสปรินต์
                  </button>
                </li>
              )}
            </ul>
          </Menu>
        )}
      </div>
      {sprint?.goal && (
        <p>
          <bdi>{sprint.goal}</bdi>
        </p>
      )}
      {openCards.length > 0 ? (
        <CardList {...props} cards={openCards} />
      ) : (
        <p>{describeEmpty(sprint, isFiltered, done.total)}</p>
      )}
      {done.total > 0 && (
        <button
          type="button"
          className="button backlog-done"
          aria-expanded={isDoneOpen}
          aria-disabled={isLoading}
          onClick={() => void toggleDone()}
        >
          {isLoading ? "กำลังโหลด" : `เสร็จแล้ว ${done.total} ใบ`}
        </button>
      )}
      {isDoneOpen && doneCards.length > 0 && <CardList {...props} cards={doneCards} />}
      {isDoneOpen && done.hasMore ? (
        <MoreDone
          text={
            isFiltered
              ? `ยังไม่ได้ค้นอีก ${unsearched} ใบที่เสร็จก่อนหน้านี้`
              : `แสดง ${done.loaded} จาก ${done.total} ใบ`
          }
          showMore={showMoreDone}
        />
      ) : (
        isFiltered &&
        (!isDoneOpen || done.loaded === undefined) &&
        unsearched > 0 && <p>ยังไม่ได้ค้นใบที่เสร็จ {unsearched} ใบ</p>
      )}
      {isDoneOpen && isFiltered && done.loaded !== undefined && doneCards.length === 0 && (
        <p>ไม่มีใบที่เสร็จที่ตรง</p>
      )}
    </section>
  );
}

function describeEmpty(sprint: Sprint | undefined, isFiltered: boolean, doneTotal: number): string {
  if (isFiltered) return "ไม่มีการ์ดที่ตรง";
  if (doneTotal > 0) return "ไม่มีการ์ดที่ยังไม่เสร็จ";
  return sprint ? 'ยังไม่มีการ์ด เปิดการ์ดแล้วเลือกสปรินต์นี้ที่ช่อง "อยู่ใน" หรือกดเลือกหลายใบแล้วย้ายมา' : "ยังไม่มีการ์ด";
}

function CardList(props: BacklogSectionProps & { cards: Card[] }) {
  const { cards, projectKey, labels, selected, onToggle, cardHref, onOpen } = props;
  return (
    <ul>
      {cards.map((card) => (
        <li key={card.number} data-card={card.number} className="board-card">
          <CardFace
            projectKey={projectKey}
            card={card}
            labels={labels}
            isSelected={selected?.has(card.number)}
            onToggle={onToggle}
            href={cardHref(card.number)}
            onOpen={onOpen}
            hasStatus
          />
        </li>
      ))}
    </ul>
  );
}
