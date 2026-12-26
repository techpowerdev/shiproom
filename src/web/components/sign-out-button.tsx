import { useState } from "react";
import { describeError, RequestError, signOut } from "../api.ts";
import { forgetInviteEverywhere } from "../invite-token.ts";
import { clearDraft } from "../local-state.ts";

type SignOutButtonProps = {
  label?: string;
  /** หน้าที่กลับมาหลังล็อกอินด้วยบัญชีใหม่ ถ้าไม่ใส่ ถือว่าเลิกใช้และลืมคำเชิญที่ค้างอยู่ */
  next?: string;
};

export function SignOutButton({ label = "ออกจากระบบ", next }: SignOutButtonProps) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string>();

  const leave = async () => {
    setIsBusy(true);
    setError(undefined);
    try {
      await signOut();
    } catch (failure) {
      // 401 แปลว่าออกจากระบบไปแล้ว นอกนั้นห้ามบอกว่าออกแล้ว เพราะ session ยังใช้ได้
      if (!(failure instanceof RequestError && failure.status === 401)) {
        setError(`ยังไม่ได้ออกจากระบบ ${describeError(failure)}`);
        setIsBusy(false);
        return;
      }
    }
    clearDraft();
    if (!next) forgetInviteEverywhere();
    // โหลดใหม่ทั้งหน้า เพื่อไม่ให้ข้อมูลของคนเดิมค้างในหน่วยความจำ
    location.replace(next ? `/sign-in?${new URLSearchParams({ next })}` : "/sign-in");
  };

  return (
    <>
      <button type="button" className="button" disabled={isBusy} onClick={leave}>
        {isBusy ? "กำลังออกจากระบบ" : label}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}
