import { Link } from "../../router.tsx";
import { type Card, STATUS_NAMES, TYPE_NAMES } from "./api.ts";

type CardFaceProps = {
  projectKey: string;
  card: Card;
  labels: Map<string, string>;
  /** ไม่มีค่าเมื่อไม่ได้อยู่ในโหมดเลือก */
  isSelected: boolean | undefined;
  /** ไม่มีค่าระหว่างที่คำสั่งก่อนหน้ายังไม่เสร็จ */
  onToggle: ((number: number) => void) | undefined;
  href: string;
  onOpen: () => void;
  /** บอกสถานะบนการ์ด ใช้เมื่อหน้าไม่ได้แยกช่องตามสถานะ */
  hasStatus?: boolean;
};

/** เนื้อในของการ์ดหนึ่งใบในรายการ */
export function CardFace(props: CardFaceProps) {
  const { projectKey, card, labels, isSelected, onToggle, href, onOpen, hasStatus } = props;
  return (
    <>
      <span className="code">
        {projectKey}-{card.number}
      </span>{" "}
      <span className={`board-type board-type-${card.type}`}>{TYPE_NAMES[card.type]}</span>
      {hasStatus && <span className="card-status">{STATUS_NAMES[card.status]}</span>}
      {isSelected !== undefined ? (
        <label className="board-pick">
          <input
            type="checkbox"
            checked={isSelected}
            disabled={!onToggle}
            onChange={() => onToggle?.(card.number)}
          />
          <bdi>{card.title}</bdi>
        </label>
      ) : (
        <p>
          <Link id={`card-${card.number}`} href={href} onClick={onOpen} draggable={false}>
            <bdi>{card.title}</bdi>
          </Link>
        </p>
      )}
      <CardMeta card={card} labels={labels} />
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
