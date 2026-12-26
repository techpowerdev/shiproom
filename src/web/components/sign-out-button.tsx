import { useState } from "react";
import { describeError, RequestError, signOut } from "../api.ts";
import { clearDraft } from "../local-state.ts";

export function SignOutButton() {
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
    // โหลดใหม่ทั้งหน้า เพื่อไม่ให้ข้อมูลของคนเดิมค้างในหน่วยความจำ
    location.replace("/sign-in");
  };

  return (
    <>
      <button type="button" className="button" disabled={isBusy} onClick={leave}>
        {isBusy ? "กำลังออกจากระบบ" : "ออกจากระบบ"}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}
