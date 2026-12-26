import { type ReactNode, useId, useLayoutEffect, useRef } from "react";

type DialogProps = {
  title: ReactNode;
  /** ระหว่างทำจะปิดไม่ได้ เพื่อให้เห็นผล */
  isBusy: boolean;
  onClose: () => void;
  children: ReactNode;
};

/** กล่องโต้ตอบ เปิดแล้ว focus อยู่ข้างใน ปิดแล้วกลับไปที่ปุ่มเดิม */
export function Dialog({ title, isBusy, onClose, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    // ปิดก่อนถูกถอดออกจากหน้า เบราว์เซอร์จึงคืน focus ให้ปุ่มที่เปิด
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!isBusy) onClose();
      }}
      onClose={(event) => {
        const dialog = event.currentTarget;
        if (dialog.open || !dialog.isConnected) return;
        // เบราว์เซอร์ปิดเองเมื่อกด Escape ซ้ำ แต่ระหว่างทำต้องเปิดไว้ให้เห็นผล
        if (isBusy) dialog.showModal();
        else onClose();
      }}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}
