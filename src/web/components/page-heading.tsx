import { type ReactNode, useEffect, useRef } from "react";
import { shouldMoveFocus } from "../router.tsx";

/** หัวข้อของหน้า ตั้งชื่อแท็บ และรับ focus เมื่อเปลี่ยนหน้า เพื่อให้โปรแกรมอ่านหน้าจอรู้ว่าเปลี่ยนแล้ว */
export function PageHeading({ title, children }: { title: string; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = title === "ShipRoom" ? title : `${title} | ShipRoom`;
    if (shouldMoveFocus()) ref.current?.focus();
  }, [title]);
  return (
    <h1 ref={ref} tabIndex={-1}>
      {children ?? title}
    </h1>
  );
}
