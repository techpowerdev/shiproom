import { type ReactNode, useState } from "react";
import { describeError } from "../api.ts";
import { Dialog } from "./dialog.tsx";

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
    <Dialog title={title} isBusy={isBusy} onClose={onClose}>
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
    </Dialog>
  );
}
