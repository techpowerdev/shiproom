import type { CardChange, MoveCause } from "../../../domain/card-events.ts";
import { STATUS_NAMES } from "./api.ts";

/** ข้อความที่ผู้ใช้พิมพ์ แยกไว้เพื่อแสดงโดยไม่ให้ทิศทางการเขียนกระทบส่วนอื่น */
export type UserText = { text: string };
export type Line = (string | UserText)[];

const MOVED_BY_SYSTEM: Record<Exclude<MoveCause, "user">, string> = {
  subtask_ticked: "ติ๊กงานย่อย",
  subtask_unticked: "เอาติ๊กงานย่อยออก",
  subtasks_added: "เพิ่มงานย่อย",
};

const quote = (text: string): Line => ['"', { text }, '"'];

const placeName = (sprint: string | null) => (sprint === null ? "Backlog" : { text: sprint });

/** ข้อความของรายการหนึ่งในประวัติ บรรทัดละหนึ่งเรื่อง */
export function describeChange(change: CardChange | null): Line[] {
  if (!change) return [["มีการเปลี่ยนแปลงที่หน้านี้ยังแสดงไม่ได้"]];
  switch (change.action) {
    case "card_created":
      return [
        [
          "สร้างการ์ด ",
          ...quote(change.title),
          ...(change.sprint ? [" ใน ", { text: change.sprint }] : []),
        ],
      ];
    case "card_updated": {
      const { title, detail_changed } = change;
      return [
        ...(title ? [["เปลี่ยนชื่อจาก ", ...quote(title.from), " เป็น ", ...quote(title.to)]] : []),
        ...(detail_changed ? [["แก้รายละเอียด"]] : []),
      ];
    }
    case "card_moved": {
      const path = `ย้ายจาก${STATUS_NAMES[change.from]}ไป${STATUS_NAMES[change.to]}`;
      if (change.cause === "user") return [[path]];
      return [[`การ์ด${path}เอง เพราะ${MOVED_BY_SYSTEM[change.cause]}`]];
    }
    case "card_scheduled": {
      const to = placeName(change.to);
      if (change.cause === "sprint_deleted") {
        return [["ย้ายไป ", to, " เพราะ ", placeName(change.from), " ถูกลบ"]];
      }
      return [["ย้ายจาก ", placeName(change.from), " ไป ", to]];
    }
    case "card_assigned":
      return [["มอบหมายให้ ", { text: change.name }]];
    case "card_unassigned": {
      const reason = change.cause === "member_removed" ? " เพราะไม่ได้อยู่ในองค์กรแล้ว" : "";
      return [["เอา ", { text: change.name }, ` ออกจากผู้รับผิดชอบ${reason}`]];
    }
    case "card_deleted":
      return [["ลบการ์ด"]];
    case "card_restored":
      return [["กู้คืนการ์ด"]];
    case "subtasks_added":
      return [[`เพิ่มงานย่อย ${change.titles.length} ข้อ`]];
    case "subtask_ticked":
      return [["ติ๊กงานย่อย ", ...quote(change.title)]];
    case "subtask_unticked":
      return [["เอาติ๊กออกจากงานย่อย ", ...quote(change.title)]];
    case "subtask_removed":
      return [["ลบงานย่อย ", ...quote(change.title)]];
  }
}
