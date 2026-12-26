import { useEffect, useRef, useState } from "react";
import type { CreatedInvite } from "../api.ts";

type InviteLinkProps = {
  created: CreatedInvite;
  expiresAt: string;
  /** มีลิงก์เก่าของอีเมลนี้ที่เพิ่งใช้ไม่ได้ */
  replacesOld: boolean;
};

/** ลิงก์ที่แสดงได้ครั้งเดียว ใช้ key เป็นลิงก์ เพื่อเริ่มใหม่เมื่อเปลี่ยนใบ */
export function InviteLink({ created, expiresAt, replacesOld }: InviteLinkProps) {
  const [copied, setCopied] = useState<"done" | "failed">();
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(created.url);
      setCopied("done");
    } catch {
      input.current?.focus();
      input.current?.select();
      setCopied("failed");
    }
  };

  return (
    <section className="notice" aria-label="ลิงก์เชิญที่เพิ่งสร้าง">
      <label htmlFor="invite-link">ลิงก์เชิญของ {created.invite.email}</label>
      <input
        ref={input}
        id="invite-link"
        readOnly
        value={created.url}
        onFocus={(event) => event.target.select()}
      />
      <p>
        ส่งให้ {created.invite.email} ใช้ได้ถึง {expiresAt} ลิงก์นี้แสดงครั้งเดียว
        {replacesOld && " ลิงก์เก่าใช้ไม่ได้แล้ว"}
      </p>
      <button ref={button} type="button" className="button" onClick={() => void copy()}>
        คัดลอกลิงก์
      </button>
      <p role="status">
        {copied === "done" && "คัดลอกแล้ว"}
        {copied === "failed" && "คัดลอกให้ไม่ได้ เลือกลิงก์ไว้ให้แล้ว คัดลอกเองได้เลย"}
      </p>
    </section>
  );
}
