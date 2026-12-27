import { useEffect, useId, useRef, useState } from "react";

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
  const [copied, setCopied] = useState<"done" | "failed">();
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (isFirst) button.current?.focus();
  }, [isFirst]);

  // ถ้าค้างไว้ จะไม่รู้ว่าที่คัดลอกล่าสุดคือช่องไหน
  useEffect(() => {
    if (copied !== "done") return;
    const timer = setTimeout(() => setCopied(undefined), DONE_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied("done");
    } catch {
      field.current?.focus();
      field.current?.select();
      setCopied("failed");
    }
  };

  const shared = {
    ref: field,
    id,
    value,
    readOnly: true,
    autoComplete: "off",
    spellCheck: false,
    onFocus: (event: { target: HTMLInputElement | HTMLTextAreaElement }) => event.target.select(),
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
        {copied === "done" && "คัดลอกแล้ว"}
        {copied === "failed" && "คัดลอกให้ไม่ได้ เลือกข้อความไว้ให้แล้ว คัดลอกเองได้เลย"}
      </p>
    </div>
  );
}
