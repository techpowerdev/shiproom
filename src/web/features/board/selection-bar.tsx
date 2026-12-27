import type { Ref } from "react";
import { CARD_STATUSES, type CardStatus, MAX_CARDS_PER_COMMAND } from "../../../domain/cards.ts";
import { Menu } from "../../components/menu.tsx";
import { type SprintRef, STATUS_NAMES } from "./api.ts";

type SelectionBarProps = {
  ref: Ref<HTMLElement>;
  count: number;
  labels: Map<string, string>;
  /** สปรินต์ที่ย้ายไปได้ */
  places: SprintRef[];
  isBusy: boolean;
  onMove: (status: CardStatus) => void;
  onAssign: (user: string | null) => void;
  /** null คือ Backlog */
  onSchedule: (place: SprintRef | null) => void;
  onCancel: () => void;
};

/** แถบคำสั่งของโหมดเลือกหลายใบ อยู่ล่างจอเสมอ */
export function SelectionBar(props: SelectionBarProps) {
  const { ref, count, labels, places, isBusy, onMove, onAssign, onSchedule, onCancel } = props;
  const isTooMany = count > MAX_CARDS_PER_COMMAND;
  const canAct = count > 0 && !isTooMany && !isBusy;
  return (
    <section ref={ref} className="selection-bar" aria-label="คำสั่งกับการ์ดที่เลือก" tabIndex={-1}>
      <p aria-live="polite">
        {isBusy
          ? "กำลังทำ"
          : isTooMany
            ? `เลือก ${count} ใบ สั่งได้ครั้งละไม่เกิน ${MAX_CARDS_PER_COMMAND} ใบ`
            : `เลือก ${count} ใบ`}
      </p>
      {canAct && (
        <>
          <Menu name="ย้ายไป การ์ดที่เลือก" label="ย้ายไป" className="move-menu" hasActions>
            <ul>
              {CARD_STATUSES.map((status) => (
                <li key={status}>
                  <button type="button" onClick={() => onMove(status)}>
                    {STATUS_NAMES[status]}
                  </button>
                </li>
              ))}
            </ul>
          </Menu>
          <Menu name="มอบหมาย การ์ดที่เลือก" label="มอบหมาย" className="move-menu" hasActions>
            <ul>
              <li>
                <button type="button" onClick={() => onAssign(null)}>
                  ไม่มีผู้รับผิดชอบ
                </button>
              </li>
              {[...labels].map(([id, label]) => (
                <li key={id}>
                  <button type="button" onClick={() => onAssign(id)}>
                    <bdi>{label}</bdi>
                  </button>
                </li>
              ))}
            </ul>
          </Menu>
          <Menu name="ย้ายไปที่ การ์ดที่เลือก" label="ย้ายไปที่" className="move-menu" hasActions>
            <ul>
              {places.map((place) => (
                <li key={place.id}>
                  <button type="button" onClick={() => onSchedule(place)}>
                    <bdi>{place.name}</bdi>
                  </button>
                </li>
              ))}
              <li>
                <button type="button" onClick={() => onSchedule(null)}>
                  Backlog
                </button>
              </li>
            </ul>
          </Menu>
        </>
      )}
      <button type="button" className="button" disabled={isBusy} onClick={onCancel}>
        เลิกเลือก
      </button>
    </section>
  );
}
