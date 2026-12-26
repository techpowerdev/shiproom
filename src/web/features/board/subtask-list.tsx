import { type FormEvent, useRef, useState } from "react";
import { MAX_SUBTASKS_PER_COMMAND, parseSubtaskTitles } from "../../../domain/cards.ts";
import type { Subtask } from "./api.ts";

type SubtaskListProps = {
  subtasks: Subtask[];
  /** การ์ดเสร็จแล้ว แก้งานย่อยไม่ได้ */
  isLocked: boolean;
  onTick: (subtask: Subtask, done: boolean) => Promise<boolean>;
  onRemove: (subtask: Subtask) => Promise<boolean>;
  /** key เดิมเมื่อส่งข้อความเดิมซ้ำ */
  onAdd: (titles: string[], key: string) => Promise<boolean>;
};

export function SubtaskList({ subtasks, isLocked, onTick, onRemove, onAdd }: SubtaskListProps) {
  // แสดงผลที่กดทันที แล้วใช้ค่าจากเซิร์ฟเวอร์เมื่อได้คำตอบ
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const doneCount = subtasks.filter(({ done }) => done).length;

  const tick = async (subtask: Subtask, done: boolean) => {
    setPending((shown) => ({ ...shown, [subtask.id]: done }));
    await onTick(subtask, done);
    setPending(({ [subtask.id]: _, ...others }) => others);
  };
  const remove = async (subtask: Subtask) => {
    // ปุ่มที่กดหายไปพร้อมข้อนั้น
    if (await onRemove(subtask)) heading.current?.focus();
  };

  return (
    <section aria-labelledby="subtasks-heading">
      <h3 id="subtasks-heading" ref={heading} tabIndex={-1}>
        งานย่อย{subtasks.length > 0 && ` ${doneCount}/${subtasks.length}`}
      </h3>
      {subtasks.length > 0 && (
        <ul className="subtasks">
          {subtasks.map((subtask) => {
            const isPending = subtask.id in pending;
            return (
              <li key={subtask.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={pending[subtask.id] ?? subtask.done}
                    disabled={isLocked && !isPending}
                    onChange={(event) => {
                      if (!isPending) void tick(subtask, event.target.checked);
                    }}
                  />
                  <bdi>{subtask.title}</bdi>
                </label>
                {!isLocked && (
                  <button
                    type="button"
                    className="button subtask-remove"
                    aria-label={`ลบงานย่อย ${subtask.title}`}
                    onClick={() => void remove(subtask)}
                  >
                    ลบ
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {isLocked ? <p>การ์ดเสร็จแล้ว ย้ายกลับไปกำลังทำก่อนจึงแก้งานย่อยได้</p> : <AddSubtasks onAdd={onAdd} />}
    </section>
  );
}

function AddSubtasks({ onAdd }: Pick<SubtaskListProps, "onAdd">) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const [isAdding, setIsAdding] = useState(false);
  const sent = useRef({ text: "", key: "" });
  const input = useRef<HTMLTextAreaElement>(null);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (isAdding) return;
    const titles = parseSubtaskTitles(text.split("\n"));
    setError(
      titles ? undefined : `ใส่ 1–${MAX_SUBTASKS_PER_COMMAND} ข้อ บรรทัดละข้อ ข้อละไม่เกิน 200 ตัวอักษร`,
    );
    input.current?.focus();
    if (!titles) return;
    // กดซ้ำหลังเน็ตหลุดด้วยข้อความเดิมจึงไม่ได้ข้อซ้ำ
    if (sent.current.text !== text) sent.current = { text, key: crypto.randomUUID() };
    setIsAdding(true);
    if (await onAdd(titles, sent.current.key)) {
      sent.current = { text: "", key: "" };
      setText("");
    }
    setIsAdding(false);
  };

  return (
    <form onSubmit={(event) => void add(event)} noValidate>
      <label htmlFor="new-subtasks">เพิ่มงานย่อย บรรทัดละข้อ</label>
      <textarea
        ref={input}
        id="new-subtasks"
        rows={2}
        value={text}
        readOnly={isAdding}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? "new-subtasks-error" : undefined}
        onChange={(event) => setText(event.target.value)}
      />
      {error && (
        <p id="new-subtasks-error" role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" className="button" disabled={isAdding}>
        {isAdding ? "กำลังเพิ่มงานย่อย" : "เพิ่มงานย่อย"}
      </button>
    </form>
  );
}
