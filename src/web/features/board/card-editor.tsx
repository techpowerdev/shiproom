import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { parseCardDetail, parseCardTitle } from "../../../domain/cards.ts";
import { isBlank } from "../../../domain/text.ts";
import { TextField } from "../../components/text-field.tsx";
import type { FullCard } from "./api.ts";
import { LinkedText } from "./linked-text.tsx";

export type CardDraft = Pick<FullCard, "version" | "title" | "detail">;

type CardEditorProps = {
  /** ค่าตอนเริ่มแก้ อ่านการ์ดใหม่ระหว่างพิมพ์แล้วต้องไม่เปลี่ยน */
  initial: FullCard;
  /** การ์ดถูกลบไปแล้ว เหลือไว้ให้คัดลอกข้อความ */
  isGone: boolean;
  onDirtyChange: (isDirty: boolean) => void;
  /** คืนค่าล่าสุดเมื่อคนอื่นแก้ไปก่อน */
  onSave: (draft: CardDraft) => Promise<FullCard | undefined>;
  onClose: () => void;
};

export function CardEditor({ initial, isGone, onDirtyChange, onSave, onClose }: CardEditorProps) {
  const [title, setTitle] = useState(initial.title);
  const [detail, setDetail] = useState(initial.detail);
  const [titleError, setTitleError] = useState<string>();
  const [detailError, setDetailError] = useState<string>();
  const [latest, setLatest] = useState<FullCard>();
  const [isSaving, setIsSaving] = useState(false);
  const titleInput = useRef<HTMLInputElement>(null);
  const detailInput = useRef<HTMLTextAreaElement>(null);
  const conflict = useRef<HTMLDivElement>(null);
  const isDirty = title !== initial.title || detail !== initial.detail;

  useEffect(() => titleInput.current?.focus(), []);
  // กล่องเทียบค่ามาแทนปุ่มบันทึกที่เพิ่งกด
  useEffect(() => {
    if (latest) conflict.current?.focus();
  }, [latest]);
  // บอกแผงก่อนวาดจอ กดปิดทันทีหลังพิมพ์จึงยังถามก่อนทิ้ง
  useLayoutEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  const save = async (version: number) => {
    if (isSaving || isGone) return;
    const validTitle = parseCardTitle(title);
    const validDetail = parseCardDetail(detail);
    setTitleError(
      validTitle
        ? undefined
        : isBlank(title)
          ? "ใส่ชื่อการ์ด"
          : "ชื่อต้องไม่เกิน 200 ตัวอักษร และไม่มีอักขระพิเศษ",
    );
    setDetailError(
      validDetail === null ? "รายละเอียดต้องไม่เกิน 10,000 ตัวอักษร และไม่มีอักขระพิเศษ" : undefined,
    );
    if (!validTitle) return titleInput.current?.focus();
    if (validDetail === null) return detailInput.current?.focus();
    setIsSaving(true);
    setLatest(await onSave({ version, title: validTitle, detail: validDetail }));
    setIsSaving(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!latest) void save(initial.version);
  };

  const isLocked = isSaving || isGone;
  return (
    <form className="card-editor" onSubmit={submit} noValidate>
      <TextField
        ref={titleInput}
        id="edit-title"
        label="ชื่อการ์ด"
        value={title}
        error={titleError}
        hintId={titleError ? undefined : "edit-title-hint"}
        readOnly={isLocked}
        onChange={(event) => setTitle(event.target.value)}
      />
      <p id="edit-title-hint">ชื่อเดิมจะยังอยู่ในประวัติ</p>
      <label htmlFor="edit-detail">รายละเอียด</label>
      <textarea
        ref={detailInput}
        id="edit-detail"
        rows={8}
        value={detail}
        readOnly={isLocked}
        aria-invalid={Boolean(detailError)}
        aria-describedby={detailError ? "edit-detail-error" : undefined}
        onChange={(event) => setDetail(event.target.value)}
      />
      {detailError && (
        <p id="edit-detail-error" role="alert" className="error">
          {detailError}
        </p>
      )}
      {latest && !isGone ? (
        <div role="alert" className="notice" ref={conflict} tabIndex={-1}>
          <p>มีคนแก้การ์ดนี้ไปก่อน ที่คุณพิมพ์ยังอยู่ด้านบน ค่าล่าสุดคือ</p>
          <h3>
            <bdi>{latest.title}</bdi>
          </h3>
          {latest.detail ? <LinkedText text={latest.detail} /> : <p>ไม่มีรายละเอียด</p>}
          <div className="actions">
            <button type="button" className="button" disabled={isSaving} onClick={onClose}>
              ใช้ของล่าสุด
            </button>
            <button
              type="button"
              className="button danger"
              disabled={isSaving}
              onClick={() => void save(latest.version)}
            >
              บันทึกทับ
            </button>
          </div>
        </div>
      ) : (
        !isGone && (
          <div className="actions">
            <button type="button" className="button" disabled={isSaving} onClick={onClose}>
              ยกเลิก
            </button>
            <button type="submit" className="button primary" disabled={isSaving}>
              {isSaving ? "กำลังบันทึก" : "บันทึก"}
            </button>
          </div>
        )
      )}
    </form>
  );
}
