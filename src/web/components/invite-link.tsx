import type { CreatedInvite } from "../api.ts";
import { CopyField } from "./copy-field.tsx";

type InviteLinkProps = {
  created: CreatedInvite;
  expiresAt: string;
  /** มีลิงก์เก่าของอีเมลนี้ที่เพิ่งใช้ไม่ได้ */
  replacesOld: boolean;
};

/** ลิงก์ที่แสดงได้ครั้งเดียว ใช้ key เป็นลิงก์ เพื่อเริ่มใหม่เมื่อเปลี่ยนใบ */
export function InviteLink({ created, expiresAt, replacesOld }: InviteLinkProps) {
  return (
    <section className="notice" aria-label="ลิงก์เชิญที่เพิ่งสร้าง">
      <CopyField
        label={`ลิงก์เชิญของ ${created.invite.email}`}
        value={created.url}
        action="คัดลอกลิงก์"
        isFirst
      />
      <p>
        ส่งให้ {created.invite.email} ใช้ได้ถึง {expiresAt} ลิงก์นี้แสดงครั้งเดียว
        {replacesOld && " ลิงก์เก่าใช้ไม่ได้แล้ว"}
      </p>
    </section>
  );
}
