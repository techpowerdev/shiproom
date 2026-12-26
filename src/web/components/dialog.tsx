import { type ReactNode, useId, useLayoutEffect, useRef } from "react";

type DialogProps = {
  title: ReactNode;
  /** ระหว่างทำจะปิดไม่ได้ เพื่อให้เห็นผล */
  isBusy: boolean;
  onClose: () => void;
  /** ผู้ใช้พยายามปิดระหว่างที่ปิดไม่ได้ */
  onBlockedClose?: () => void;
  /** แถวเหนือชื่อ */
  lead?: ReactNode;
  className?: string;
  children: ReactNode;
};

/** กล่องโต้ตอบ เปิดแล้ว focus อยู่ข้างใน ปิดแล้วกลับไปที่ปุ่มเดิม */
export function Dialog(props: DialogProps) {
  const { title, isBusy, onClose, onBlockedClose, lead, className, children } = props;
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
      className={className}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // เหตุการณ์ของกล่องที่ซ้อนอยู่ข้างในก็มาถึงที่นี่
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (isBusy) onBlockedClose?.();
        else onClose();
      }}
      onClose={(event) => {
        const dialog = event.currentTarget;
        if (dialog.open || !dialog.isConnected) return;
        // เบราว์เซอร์ปิดเองเมื่อกด Escape ซ้ำ แต่ระหว่างทำต้องเปิดไว้ให้เห็นผล
        if (isBusy) {
          dialog.showModal();
          onBlockedClose?.();
        } else onClose();
      }}
    >
      {lead}
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}
