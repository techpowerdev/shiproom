import { ANYONE, type CardFilter, NOBODY } from "./card-filter.ts";

type FilterBarProps = {
  filter: CardFilter;
  labels: Map<string, string>;
  onChange: (filter: CardFilter) => void;
};

export function FilterBar({ filter, labels, onChange }: FilterBarProps) {
  return (
    <search className="board-filter">
      <input
        type="search"
        aria-label="ค้นหาการ์ด"
        placeholder="ค้นหารหัสหรือชื่อ"
        value={filter.text}
        onChange={(event) => onChange({ ...filter, text: event.target.value })}
      />
      <select
        aria-label="กรองตามผู้รับผิดชอบ"
        value={filter.assignee}
        onChange={(event) => onChange({ ...filter, assignee: event.target.value })}
      >
        <option value={ANYONE}>ทุกคน</option>
        <option value={NOBODY}>ไม่มีผู้รับผิดชอบ</option>
        {[...labels].map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
        {/* คนที่กรองอยู่เพิ่งออกจากองค์กร */}
        {filter.assignee !== ANYONE &&
          filter.assignee !== NOBODY &&
          !labels.has(filter.assignee) && <option value={filter.assignee}>คนที่ออกไปแล้ว</option>}
      </select>
    </search>
  );
}
