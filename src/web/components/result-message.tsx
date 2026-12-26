import { useEffect, useRef } from "react";

/** ผลของสิ่งที่เพิ่งทำ รับ focus เพราะปุ่มที่กดอาจหายไปจากรายการแล้ว */
export function ResultMessage({ text, isError = false }: { text: string; isError?: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <p
      ref={ref}
      tabIndex={-1}
      role={isError ? "alert" : "status"}
      className={isError ? "error" : undefined}
    >
      {text}
    </p>
  );
}
