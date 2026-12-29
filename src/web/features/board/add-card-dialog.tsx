import { type FormEvent, useRef, useState } from "react";
import {
  CREATABLE_CARD_TYPES,
  type CreatableCardType,
  MAX_OPEN_CARDS,
  parseCardTitle,
} from "../../../domain/cards.ts";
import { isBlank } from "../../../domain/text.ts";
import { describeError, isStillSignedInAs, type Project } from "../../api.ts";
import { Dialog } from "../../components/dialog.tsx";
import { TextField } from "../../components/text-field.tsx";
import {
  type Card,
  createCard,
  readDenied,
  readFailure,
  type SprintRef,
  TYPE_NAMES,
} from "./api.ts";
import { PlaceSelect } from "./place-select.tsx";

const LIMIT_ERROR = `มีการ์ดที่ยังไม่เสร็จครบ ${MAX_OPEN_CARDS.toLocaleString("en")} ใบแล้ว ทำการ์ดเดิมให้เสร็จก่อน`;

const describeTitle = (title: string) =>
  isBlank(title) ? "ใส่ชื่อการ์ด" : "ชื่อต้องไม่เกิน 200 ตัวอักษร และไม่มีอักขระพิเศษ";

type AddCardDialogProps = {
  orgId: string;
  userId: string;
  project: Project;
  /** สปรินต์ที่เลือกได้ */
  places: SprintRef[];
  /** ที่ที่เลือกไว้ให้ตอนเปิด ไม่ใส่คือ Backlog */
  initialPlace?: SprintRef | null;
  /** สปรินต์ที่เลือกไว้ถูกลบไปแล้ว */
  onPlaceGone: () => void;
  onAdded: (card: Card, place: SprintRef | null) => void;
  /** ปิดโดยไม่ได้เพิ่ม หรือไม่รู้ผล */
  onClose: (isUnsure: boolean) => void;
  /** เซิร์ฟเวอร์ไม่ให้เข้าถึงแล้ว */
  onDenied: (status: number) => void;
};

export function AddCardDialog(props: AddCardDialogProps) {
  const { orgId, userId, project, places, onPlaceGone, onAdded, onClose, onDenied } = props;
  // คีย์คงเดิมตลอดการเปิดกล่องครั้งนี้ กดซ้ำหลังเน็ตหลุดจึงไม่ได้การ์ดซ้ำ
  const createKey = useRef(crypto.randomUUID());
  const [title, setTitle] = useState("");
  const [type, setType] = useState<CreatableCardType>("build");
  const [place, setPlace] = useState<SprintRef | null>(props.initialPlace ?? null);
  const [titleError, setTitleError] = useState<string>();
  const [error, setError] = useState<string>();
  const [addedBefore, setAddedBefore] = useState<Pick<Card, "number" | "title">>();
  const [isSaving, setIsSaving] = useState(false);
  const [isUnsure, setIsUnsure] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const rejectTitle = () => {
    setTitleError(describeTitle(title));
    input.current?.focus();
  };

  const save = async () => {
    if (isSaving) return;
    setError(undefined);
    const validTitle = parseCardTitle(title);
    if (!validTitle) return rejectTitle();
    setTitleError(undefined);
    setAddedBefore(undefined);
    setIsSaving(true);
    try {
      if (!(await isStillSignedInAs(userId))) return location.reload();
      const fields = { title: validTitle, type, sprint: place?.id ?? null };
      const card = await createCard(orgId, project.id, fields, createKey.current);
      // คนอื่นอาจเพิ่งเปลี่ยนชื่อสปรินต์
      onAdded(card, places.find(({ id }) => id === place?.id) ?? place);
    } catch (failure) {
      setIsSaving(false);
      const { field, reason, card } = readFailure(failure);
      if (reason === "card_not_found") {
        createKey.current = crypto.randomUUID();
        return setError("การ์ดที่เพิ่มครั้งก่อนถูกลบไปแล้ว กดเพิ่มอีกครั้งเพื่อสร้างใบใหม่");
      }
      if (reason === "sprint_not_found") {
        setPlace(null);
        onPlaceGone();
        return setError("สปรินต์ที่เลือกถูกลบไปแล้ว จึงเปลี่ยนเป็น Backlog เลือกใหม่ได้ก่อนกดเพิ่ม");
      }
      const denied = readDenied(failure);
      if (denied) return onDenied(denied);
      if (field === "title") return rejectTitle();
      if (reason === "limit") return setError(LIMIT_ERROR);
      setIsUnsure(true);
      if (reason === "idempotency_mismatch" && card) return setAddedBefore(card);
      setError(describeError(failure));
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save();
  };

  return (
    <Dialog title="เพิ่มการ์ด" isBusy={isSaving} onClose={() => onClose(isUnsure)}>
      <form onSubmit={submit} noValidate>
        <TextField
          ref={input}
          id="card-title"
          label="ชื่อการ์ด"
          value={title}
          error={titleError}
          readOnly={isSaving}
          onChange={(event) => setTitle(event.target.value)}
        />
        <fieldset className="board-types" disabled={isSaving}>
          <legend>ประเภท</legend>
          {CREATABLE_CARD_TYPES.map((option) => (
            <label key={option}>
              <input
                type="radio"
                name="card-type"
                checked={type === option}
                onChange={() => setType(option)}
              />
              {TYPE_NAMES[option]}
            </label>
          ))}
        </fieldset>
        <PlaceSelect
          id="card-place-new"
          label="เพิ่มเข้า"
          value={place}
          places={places}
          isDisabled={isSaving}
          onChange={setPlace}
        />
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {addedBefore && (
          <div role="alert" className="notice">
            <p>
              {project.key}-{addedBefore.number} <bdi>{addedBefore.title}</bdi> เพิ่มไปแล้ว
            </p>
            <button
              type="button"
              className="button"
              onClick={() => {
                createKey.current = crypto.randomUUID();
                void save();
              }}
            >
              เพิ่มอีกใบ
            </button>
          </div>
        )}
        <div className="actions">
          <button
            type="button"
            className="button"
            disabled={isSaving}
            onClick={() => onClose(isUnsure)}
          >
            {addedBefore ? "ปิด" : "ยกเลิก"}
          </button>
          {!addedBefore && (
            <button type="submit" className="button primary" disabled={isSaving}>
              {isSaving ? "กำลังเพิ่มการ์ด" : "เพิ่มการ์ด"}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
