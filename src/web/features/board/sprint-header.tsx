import { countDays, readSprintPace, type SprintPace } from "../../../domain/sprints.ts";
import type { RunningSprint } from "./api.ts";
import { formatPeriod } from "./sprint-dates.ts";

const STATE_NAMES: Record<SprintPace["state"], string> = {
  empty: "ยังไม่มีการ์ดในสปรินต์นี้",
  complete: "เสร็จครบ",
  overdue: "เลยกำหนด",
  behind: "ช้ากว่าแผน",
  on_track: "ตามแผน",
};

function describeDaysLeft(daysLeft: number): string {
  if (daysLeft === 0) return "วันสุดท้าย";
  return daysLeft > 0 ? `เหลือ ${daysLeft} วัน` : `เลยวันจบมา ${-daysLeft} วัน`;
}

/** ชื่อ เป้าหมาย และความคืบหน้าของสปรินต์ที่กำลังรัน */
export function SprintHeader({ sprint, today }: { sprint: RunningSprint; today: string }) {
  const { name, goal, starts_on, ends_on, total, done } = sprint;
  const { state, daysLeft } = readSprintPace({ total, done, starts_on, ends_on, today });
  // เส้นของวันนี้อยู่ตามจำนวนวันที่ผ่านไปครบแล้ว แบบเดียวกับที่ใช้คิดความช้า
  const elapsed = Math.min(
    1,
    Math.max(0, (countDays(starts_on, today) - 1) / countDays(starts_on, ends_on)),
  );
  return (
    <section className="sprint-header" aria-labelledby="sprint-name">
      <div className="sprint-title">
        <h2 id="sprint-name">
          <bdi>{name}</bdi>
        </h2>
        <span>{formatPeriod(starts_on, ends_on, today)}</span>
      </div>
      {goal && (
        <p>
          <bdi>{goal}</bdi>
        </p>
      )}
      <div className="pace-bar" aria-hidden="true">
        <span className="pace-done" style={{ width: toPercent(total > 0 ? done / total : 0) }} />
        <span className="pace-today" style={{ left: toPercent(elapsed) }} />
      </div>
      <ul className="pace-facts">
        {total > 0 && (
          <li>
            เสร็จ {done} จาก {total} ใบ
          </li>
        )}
        <li className={`pace-${state}`}>{STATE_NAMES[state]}</li>
        <li>{describeDaysLeft(daysLeft)}</li>
      </ul>
    </section>
  );
}

const toPercent = (ratio: number) => `${ratio * 100}%`;
