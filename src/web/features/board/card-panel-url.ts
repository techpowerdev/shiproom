import { useEffect, useRef } from "react";
import { navigate } from "../../router.tsx";

/** เปิดและปิดแผงด้วย URL ปิดแล้ว focus กลับไปที่การ์ดเดิม หรือหัวข้อของหน้าถ้าการ์ดไม่อยู่แล้ว */
export function useCardPanelUrl(pageUrl: string, openCard: string | undefined) {
  const pathOfThisRender = location.pathname;
  const isOpenedHere = useRef(false);
  const isClosing = useRef(false);
  const isDeleted = useRef(false);
  const lastOpen = useRef(openCard);

  useEffect(() => {
    isClosing.current = false;
    const closed = lastOpen.current;
    lastOpen.current = openCard;
    if (openCard || !closed) return;
    // การ์ดที่เพิ่งลบยังอยู่บนจอจนกว่าหน้าจะอ่านใหม่เสร็จ
    const card = isDeleted.current ? null : document.getElementById(`card-${closed}`);
    isDeleted.current = false;
    // คงตำแหน่งเลื่อนเดิมไว้ แม้การ์ดย้ายไปที่อื่นแล้ว
    (card ?? document.querySelector("h1"))?.focus({ preventScroll: true });
  }, [openCard]);

  return {
    cardHref: (number: number) => `${pageUrl}/c/${number}`,
    markOpenedHere: () => {
      isOpenedHere.current = true;
    },
    close: (options?: { isDeleted: boolean }) => {
      // คำสั่งของแผงที่ปิดไปแล้วอาจเพิ่งเสร็จ และการย้อนกลับมีผลช้ากว่าคำสั่ง จึงต้องไม่ย้อนซ้ำ
      if (isClosing.current || location.pathname !== pathOfThisRender) return;
      isClosing.current = true;
      isDeleted.current = options?.isDeleted ?? false;
      // เปิดจากหน้านี้ ให้ย้อนกลับ ปุ่มย้อนของเบราว์เซอร์จึงไม่เปิดแผงเดิมอีก
      if (isOpenedHere.current) history.back();
      else navigate(pageUrl, { replace: true });
    },
  };
}
