import { type MouseEvent, useEffect, useId, useRef, useState } from "react";

const DONE_MS = 3000;

type CopyFieldProps = {
  label: string;
  value: string;
  /** ข้อความบนปุ่ม ถ้าไม่ใส่จะเป็น "คัดลอก" */
  action?: string;
  /** ข้อความยาวที่ต้องเห็นครบ แสดงหลายบรรทัดและมีปุ่มหลักอยู่ข้างล่าง */
  rows?: number;
  /** โฟกัสที่ปุ่มเมื่อเปิดขึ้นมา */
  isFirst?: boolean;
};

/** ค่าที่ผู้ใช้ต้องเอาไปใช้ที่อื่น กดปุ่มแล้วคัดลอกให้เลย ถ้าเบราว์เซอร์ไม่ยอมจะเลือกข้อความไว้ให้ */
export function CopyField({ label, value, action, rows, isFirst = false }: CopyFieldProps) {
  const id = useId();
  const [copied, setCopied] = useState<{ isDone: boolean }>();
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (isFirst) button.current?.focus();
  }, [isFirst]);

  // ถ้าค้างไว้ จะไม่รู้ว่าที่คัดลอกล่าสุดคือช่องไหน
  useEffect(() => {
    if (!copied?.isDone) return;
    const timer = setTimeout(() => setCopied(undefined), DONE_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied({ isDone: true });
    } catch {
      field.current?.focus();
      field.current?.select();
      setCopied({ isDone: false });
    }
  };

  const shared = {
    ref: field,
    id,
    value,
    readOnly: true,
    autoComplete: "off",
    spellCheck: false,
    onFocus: selectAll,
    // กดช่องที่ focus อยู่แล้ว เบราว์เซอร์จะยกเลิกข้อความที่เลือกไว้หลัง click
    onMouseDown: (event: MouseEvent<Field>) => {
      if (event.button === 0 && document.activeElement === event.currentTarget) {
        event.preventDefault();
      }
    },
    onClick: selectAll,
  };
  return (
    <div className="copy-field">
      <label htmlFor={id}>{label}</label>
      <div className={rows ? undefined : "copy-row"}>
        {rows ? <textarea {...shared} rows={rows} /> : <input {...shared} />}
        <button
          ref={button}
          type="button"
          className={rows ? "button primary" : "button"}
          aria-label={action ? undefined : `คัดลอก ${label}`}
          onClick={() => void copy()}
        >
          {action ?? "คัดลอก"}
        </button>
      </div>
      <p role="status">
        {copied?.isDone && "คัดลอกแล้ว"}
        {copied?.isDone === false && "คัดลอกให้ไม่ได้ แตะช่องนี้เพื่อเลือกข้อความ แล้วคัดลอกเอง"}
      </p>
    </div>
  );
}

type Field = HTMLInputElement | HTMLTextAreaElement;
const selectAll = (event: { currentTarget: Field }) => event.currentTarget.select();
