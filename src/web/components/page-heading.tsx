import { type ReactNode, useEffect, useRef } from "react";
import { shouldMoveFocus } from "../router.tsx";

type PageHeadingProps = {
  title: string;
  children?: ReactNode;
  /** หัวข้อนี้เป็นผลของปุ่มที่เพิ่งกดและหายไปแล้ว */
  isResult?: boolean;
};

/** หัวข้อของหน้า ตั้งชื่อแท็บ และรับ focus เมื่อเปลี่ยนหน้า เพื่อให้โปรแกรมอ่านหน้าจอรู้ว่าเปลี่ยนแล้ว */
export function PageHeading({ title, children, isResult = false }: PageHeadingProps) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = title === "ShipRoom" ? title : `${title} | ShipRoom`;
    if (isResult || shouldMoveFocus()) ref.current?.focus();
  }, [title, isResult]);
  return (
    <h1 ref={ref} tabIndex={-1}>
      {children ?? title}
    </h1>
  );
}
