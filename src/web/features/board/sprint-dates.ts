import {
  countDays,
  isSprintPeriod,
  MAX_SPRINT_DAYS,
  parseSprintDate,
} from "../../../domain/sprints.ts";

// วันที่เป็นข้อความ จึงอ่านและแสดงด้วย UTC ทั้งคู่ เขตเวลาของเครื่องจะได้ไม่เลื่อนวัน
const options = { day: "numeric", month: "short", timeZone: "UTC" } as const;
const dayFormat = new Intl.DateTimeFormat("th-TH", options);
const yearFormat = new Intl.DateTimeFormat("th-TH", { ...options, year: "numeric" });

const formatWith = (format: Intl.DateTimeFormat, day: string) =>
  format.format(new Date(`${day}T00:00:00Z`));

/** เช่น 20 ธ.ค. – 2 ม.ค. ใส่ปีเมื่อไม่ได้เริ่มในปีนี้ */
export function formatPeriod(startsOn: string, endsOn: string, today: string): string {
  const isThisYear = startsOn.slice(0, 4) === today.slice(0, 4);
  const format = isThisYear ? dayFormat : yearFormat;
  return [startsOn, endsOn].map((day) => formatWith(format, day)).join(" – ");
}

/** เช่น 20 ธ.ค. */
export const formatDay = (day: string): string => formatWith(dayFormat, day);

type Period = { starts_on: string; ends_on: string };

/** ช่วงวันที่ใช้ได้ ระหว่างพิมพ์ค่าอาจยังไม่ใช่วันที่ */
export const isKnownPeriod = ({ starts_on, ends_on }: Period): boolean =>
  Boolean(parseSprintDate(starts_on) && parseSprintDate(ends_on)) &&
  isSprintPeriod(starts_on, ends_on);

export const describeLength = (period: Period): string =>
  isKnownPeriod(period)
    ? `รวม ${countDays(period.starts_on, period.ends_on)} วัน นับทั้งวันเริ่มและวันจบ`
    : `ยาวได้ 1–${MAX_SPRINT_DAYS} วัน นับทั้งวันเริ่มและวันจบ`;

/** วิธีแก้ของวันที่ใช้ไม่ได้ */
export function findPeriodErrors(period: Period): Partial<Period> {
  const { starts_on, ends_on } = period;
  if (isKnownPeriod(period)) return {};
  const errors: Partial<Period> = {};
  if (!parseSprintDate(starts_on)) errors.starts_on = "ใส่วันเริ่มที่มีจริง";
  if (!parseSprintDate(ends_on)) errors.ends_on = "ใส่วันจบที่มีจริง";
  if (errors.starts_on || errors.ends_on) return errors;
  return {
    ends_on:
      ends_on < starts_on
        ? "วันจบต้องไม่ก่อนวันเริ่ม"
        : `สปรินต์ยาวได้ไม่เกิน ${MAX_SPRINT_DAYS} วัน เลือกวันจบให้เร็วขึ้น`,
  };
}
