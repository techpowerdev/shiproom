import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { describeError } from "../api.ts";

type ConfirmDialogProps = {
  title: ReactNode;
  children: ReactNode;
  confirmLabel: string;
  busyLabel: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
};

/** ถามก่อนทำสิ่งที่ย้อนเองไม่ได้ ปุ่มแรกคือยกเลิก จึงได้ focus ก่อน ถ้าทำไม่สำเร็จจะเปิดค้างพร้อมเหตุผล */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { title, children, confirmLabel, busyLabel, onConfirm, onClose } = props;
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string>();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    // ปิดก่อนถูกถอดออกจากหน้า เบราว์เซอร์จึงคืน focus ให้ปุ่มที่เปิด
    return () => dialog?.close();
  }, []);

  const confirm = async () => {
    setIsBusy(true);
    setError(undefined);
    try {
      await onConfirm();
    } catch (failure) {
      setError(describeError(failure));
      setIsBusy(false);
    }
  };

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
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="button" className="button" disabled={isBusy} onClick={onClose}>
          ยกเลิก
        </button>
        <button
          type="button"
          className="button danger"
          disabled={isBusy}
          onClick={() => void confirm()}
        >
          {isBusy ? busyLabel : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
