import { useRef, useState } from "react";

/** โหมดเลือกหลายใบ */
export function useSelection() {
  const [selected, setSelected] = useState<ReadonlySet<number>>();
  const bar = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const stop = () => {
    // ระหว่างรอผล ผู้ใช้อาจไปพิมพ์ค้นหาแล้ว
    const isFocusFree =
      document.activeElement === document.body || bar.current?.contains(document.activeElement);
    setSelected(undefined);
    if (isFocusFree) button.current?.focus();
  };
  return {
    /** ไม่มีค่าเมื่อไม่ได้อยู่ในโหมดเลือก */
    selected,
    bar,
    button,
    start: () => setSelected(new Set()),
    stop,
    toggle: (number: number) =>
      setSelected((shown) => {
        const next = new Set(shown);
        if (!next.delete(number)) next.add(number);
        return next;
      }),
    /** สำเร็จแล้วออกจากโหมดเลือก ไม่สำเร็จให้เลือกค้างไว้เพื่อแก้แล้วสั่งใหม่ */
    finish: (isDone: boolean) => {
      if (isDone) return stop();
      // เมนูที่กดหายไประหว่างรอผล
      if (document.activeElement === document.body) bar.current?.focus();
    },
  };
}

type SelectButtonProps = {
  selection: ReturnType<typeof useSelection>;
  isBusy: boolean;
  onPress: () => void;
};

export function SelectButton({ selection, isBusy, onPress }: SelectButtonProps) {
  const { selected, button, start, stop } = selection;
  return (
    <button
      ref={button}
      type="button"
      className="button"
      aria-pressed={selected !== undefined}
      aria-disabled={isBusy}
      onClick={() => {
        if (isBusy) return;
        onPress();
        if (selected) stop();
        else start();
      }}
    >
      เลือก
    </button>
  );
}
