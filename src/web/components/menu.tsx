import { type ReactNode, useEffect, useId, useRef, useState } from "react";

type MenuProps = {
  label: ReactNode;
  name: string;
  className?: string;
  /** ปุ่มข้างในคือรายการให้เลือก กดแล้วปิดแผง */
  hasActions?: boolean;
  children: ReactNode;
};

/** ปุ่มที่เปิดแผงเล็กใต้ปุ่ม ปิดเมื่อกด Esc กดข้างนอก เลือกรายการ หรือ focus ออกไป */
export function Menu({ label, name, className = "", hasActions, children }: MenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const openedAt = useRef("");
  const panelId = useId();

  useEffect(() => {
    if (!isOpen) return;
    const closeIfOutside = (event: Event) => {
      if (!container.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // เมนูในกล่องโต้ตอบ ปิดเฉพาะเมนู ไม่ปิดกล่อง
      event.preventDefault();
      setIsOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", closeIfOutside);
    document.addEventListener("focusin", closeIfOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeIfOutside);
      document.removeEventListener("focusin", closeIfOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  return (
    <div className={`menu ${className}`} ref={container}>
      <button
        ref={button}
        type="button"
        className="menu-button"
        aria-label={name}
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        onClick={() => {
          // Safari ไม่ย้าย focus มาที่ปุ่มเองเมื่อคลิก หัวข้อที่โหลดเสร็จทีหลังจึงแย่ง focus แล้วเมนูปิด
          button.current?.focus();
          openedAt.current = currentPage();
          setIsOpen(!isOpen);
        }}
      >
        {label}
      </button>
      {isOpen && (
        // biome-ignore lint/a11y: ตัวรับ click แค่ปิดแผงหลังเลือก ลิงก์และปุ่มข้างในใช้คีย์บอร์ดได้เอง
        <div
          id={panelId}
          className="menu-panel"
          onClick={(event) => {
            if (!(event.target as Element).closest(hasActions ? "a, button" : "a")) return;
            setIsOpen(false);
            // หน้าไม่เปลี่ยน จึงไม่มีหัวข้อใหม่มารับ focus
            if (currentPage() === openedAt.current) button.current?.focus();
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

// หน้าเดียวกันแม้ query, hash หรือ "/" ท้ายต่างกัน
const currentPage = () => location.pathname.replace(/\/$/, "");
