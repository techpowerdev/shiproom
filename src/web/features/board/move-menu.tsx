import { CARD_STATUSES, type CardStatus } from "../../../domain/cards.ts";
import { Menu } from "../../components/menu.tsx";
import { type Card, STATUS_NAMES } from "./api.ts";

/** ตำแหน่งในช่องเดิม คำนวณเป็นจุดแทรกตอนส่งคำสั่ง เพราะลำดับอาจเปลี่ยนไปแล้วหลังกด */
export type Step = "up" | "top" | "down" | "end";
export type MoveTarget = { status: CardStatus } | { step: Step };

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
        {stepsFor(card, cards).map((step) => (
          <li key={step}>
            <button type="button" onClick={() => onMove({ step })}>
              {STEP_NAMES[step]}
            </button>
          </li>
        ))}
      </ul>
    </Menu>
  );
}

const STEP_NAMES: Record<Step, string> = {
  up: "เลื่อนขึ้น",
  top: "บนสุด",
  down: "เลื่อนลง",
  end: "ท้ายช่อง",
};

type Placed = Pick<Card, "number" | "status">;

const columnOf = (status: CardStatus, cards: Placed[]) =>
  cards.filter((card) => card.status === status).map((card) => card.number);

/** ช่องเสร็จเรียงตามเวลา จึงจัดลำดับเองไม่ได้ */
function stepsFor({ number, status }: Placed, cards: Card[]): Step[] {
  if (status === "done") return [];
  const column = columnOf(status, cards);
  const index = column.indexOf(number);
  if (index === -1) return [];
  return [
    ...(index > 0 ? (["up", "top"] as const) : []),
    ...(index < column.length - 1 ? (["down", "end"] as const) : []),
  ];
}

/** การ์ดที่จะอยู่ถัดไป null คือท้ายช่อง และ undefined เมื่ออยู่ตรงนั้นแล้ว */
export function placeBefore(
  step: Step,
  { number, status }: Placed,
  cards: Placed[],
): number | null | undefined {
  const column = columnOf(status, cards);
  const index = column.indexOf(number);
  if (status === "done") return undefined;
  if (step === "up") return column[index - 1];
  if (step === "top") return index > 0 ? column[0] : undefined;
  if (index === column.length - 1) return undefined;
  return step === "down" ? (column[index + 2] ?? null) : null;
}
