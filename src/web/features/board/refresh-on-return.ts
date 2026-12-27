import { useEffect } from "react";
import type { Refresh } from "../../components/org-screen.tsx";

/** อ่านใหม่เมื่อผู้ใช้กลับมาที่แท็บนี้ */
export function useRefreshOnReturn(refresh: Refresh) {
  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => document.removeEventListener("visibilitychange", refreshIfVisible);
  }, [refresh]);
}
