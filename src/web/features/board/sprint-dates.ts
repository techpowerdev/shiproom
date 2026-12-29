// วันที่เป็นข้อความ จึงอ่านและแสดงด้วย UTC ทั้งคู่ เขตเวลาของเครื่องจะได้ไม่เลื่อนวัน
const options = { day: "numeric", month: "short", timeZone: "UTC" } as const;
const dayFormat = new Intl.DateTimeFormat("th-TH", options);
const yearFormat = new Intl.DateTimeFormat("th-TH", { ...options, year: "numeric" });

/** เช่น 20 ธ.ค. – 2 ม.ค. ใส่ปีเมื่อไม่ได้เริ่มในปีนี้ */
export function formatPeriod(startsOn: string, endsOn: string, today: string): string {
  const isThisYear = startsOn.slice(0, 4) === today.slice(0, 4);
  const format = isThisYear ? dayFormat : yearFormat;
  return [startsOn, endsOn].map((day) => format.format(new Date(`${day}T00:00:00Z`))).join(" – ");
}
