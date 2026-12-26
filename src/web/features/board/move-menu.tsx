import { CARD_STATUSES, type CardStatus } from "../../../domain/cards.ts";
import { Menu } from "../../components/menu.tsx";
import { type Card, STATUS_NAMES } from "./api.ts";

export type MoveTarget = { status: CardStatus; before?: number | null };

type MoveMenuProps = {
  card: Pick<Card, "number" | "status">;
  /** การ์ดทุกใบบนบอร์ด ตามลำดับที่แสดง */
  cards: Card[];
  onMove: (target: MoveTarget) => void;
};

/** ทางเลือกแทนการลาก ช่องที่ผิดกติกายังกดได้ เพื่อให้ได้เหตุผลและทางที่ทำได้ */
export function MoveMenu({ card, cards, onMove }: MoveMenuProps) {
  return (
    <Menu name="ย้ายไป" label="ย้ายไป" className="move-menu" hasActions>
      <ul>
        {CARD_STATUSES.filter((status) => status !== card.status).map((status) => (
          <li key={status}>
            <button type="button" onClick={() => onMove({ status })}>
              {STATUS_NAMES[status]}
            </button>
          </li>
        ))}
        {positionsFor(card, cards).map(({ name, before }) => (
          <li key={name}>
            <button type="button" onClick={() => onMove({ status: card.status, before })}>
              {name}
            </button>
          </li>
        ))}
      </ul>
    </Menu>
  );
}

/** ตำแหน่งในช่องเดิมที่ย้ายไปได้ ช่องเสร็จเรียงตามเวลาจึงไม่มี */
function positionsFor({ number, status }: MoveMenuProps["card"], cards: Card[]) {
  if (status === "done") return [];
  const column = cards.filter((card) => card.status === status).map((card) => card.number);
  const index = column.indexOf(number);
  if (index === -1) return [];
  const up = [
    { name: "เลื่อนขึ้น", before: column[index - 1] },
    { name: "บนสุด", before: column[0] },
  ];
  const down = [
    { name: "เลื่อนลง", before: column[index + 2] ?? null },
    { name: "ท้ายช่อง", before: null },
  ];
  return [...(index > 0 ? up : []), ...(index < column.length - 1 ? down : [])];
}
