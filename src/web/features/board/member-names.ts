import { useEffect, useState } from "react";
import { toSafeLine } from "../../../domain/text.ts";
import { getMembers } from "../../api.ts";
import type { BoardMember } from "./api.ts";

const MAX_NAME_LENGTH = 200;

/** ชื่อมาจาก Google จึงตัดอักขระที่ทำให้แสดงผิด */
export const memberName = (member: BoardMember | undefined) =>
  toSafeLine(member?.name ?? "", MAX_NAME_LENGTH) || "สมาชิก";

/** ชื่อของแต่ละคน พร้อมอีเมลเมื่อมีคนชื่อเหมือนกัน เพื่อไม่ให้มอบหมายผิดคน */
export function useMemberLabels(orgId: string, members: BoardMember[]): Map<string, string> {
  const [emails, setEmails] = useState<Map<string, string>>(new Map());
  const names = members.map(memberName);
  const hasSameName = new Set(names).size < names.length;
  const memberIds = members.map(({ id }) => id).join();

  // biome-ignore lint/correctness/useExhaustiveDependencies: มีสมาชิกใหม่แล้วต้องอ่านอีเมลใหม่
  useEffect(() => {
    if (!hasSameName) return;
    let isShown = true;
    getMembers(orgId).then(
      (all) => isShown && setEmails(new Map(all.map(({ id, email }) => [id, email]))),
      // อ่านไม่ได้ก็ยังเลือกได้ แค่ไม่มีอีเมลช่วยแยก
      () => {},
    );
    return () => {
      isShown = false;
    };
  }, [orgId, hasSameName, memberIds]);

  return new Map(
    members.map(({ id }, index) => {
      const name = names[index] as string;
      const email = names.indexOf(name) !== names.lastIndexOf(name) && emails.get(id);
      return [id, email ? `${name} (${email})` : name];
    }),
  );
}
