import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  addDays,
  countDays,
  DEFAULT_SPRINT_DAYS,
  isSprintPeriod,
  MAX_SPRINT_DAYS,
  parseSprintDate,
  parseSprintGoal,
  parseSprintName,
} from "../../../domain/sprints.ts";
import { isBlank } from "../../../domain/text.ts";
import { describeError, isStillSignedInAs } from "../../api.ts";
import { Dialog } from "../../components/dialog.tsx";
import { TextField } from "../../components/text-field.tsx";
import { readDenied, readFailure } from "./api.ts";
import { readFailedSprint, type Sprint, type SprintFields, sprintCommands } from "./sprint-api.ts";
import { formatPeriod } from "./sprint-dates.ts";

const FIELDS = ["name", "goal", "starts_on", "ends_on"] as const;
type Errors = Partial<Record<keyof SprintFields, string>>;

type SprintDialogProps = {
  orgId: string;
  userId: string;
  projectId: string;
  today: string;
  /** สปรินต์ที่แก้ ไม่ใส่คือสร้างใหม่ */
  sprint?: Sprint;
  /** ชื่อที่เติมให้ตอนสร้าง */
  suggestedName: string;
  onSaved: (sprint: Sprint) => void;
  /** ปิดโดยไม่ได้บันทึก หน้าอาจต้องอ่านใหม่เพราะไม่รู้ผลหรือมีคนแก้ไปก่อน */
  onClose: (isOutdated: boolean) => void;
  /** เซิร์ฟเวอร์ไม่ให้เข้าถึงแล้ว */
  onDenied: (status: number) => void;
};

/** ฟอร์มสร้างและแก้สปรินต์ */
export function SprintDialog(props: SprintDialogProps) {
  const { orgId, userId, projectId, today, sprint, suggestedName } = props;
  const { onSaved, onClose, onDenied } = props;
  // คีย์คงเดิมตลอดการเปิดกล่องครั้งนี้ กดซ้ำหลังเน็ตหลุดจึงไม่ได้สปรินต์ซ้ำ
  const createKey = useRef(crypto.randomUUID());
  // ค่าตอนเปิดกล่อง หน้าอ่านใหม่ระหว่างพิมพ์แล้วต้องไม่เปลี่ยน
  const [initial] = useState(sprint);
  const [fields, setFields] = useState<SprintFields>(() =>
    initial
      ? {
          name: initial.name,
          goal: initial.goal,
          starts_on: initial.starts_on,
          ends_on: initial.ends_on,
        }
      : {
          name: suggestedName,
          goal: "",
          starts_on: today,
          ends_on: addDays(today, DEFAULT_SPRINT_DAYS - 1),
        },
  );
  /** จำนวนวันล่าสุดที่ใช้ได้ */
  const days = useRef(DEFAULT_SPRINT_DAYS);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string>();
  const [latest, setLatest] = useState<Sprint>();
  const [createdBefore, setCreatedBefore] = useState<Sprint>();
  const [isSaving, setIsSaving] = useState(false);
  const [isOutdated, setIsOutdated] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const conflict = useRef<HTMLDivElement>(null);
  const label = initial ? "บันทึก" : "สร้างสปรินต์";

  // กล่องเทียบค่ามาแทนปุ่มบันทึกที่เพิ่งกด
  useEffect(() => {
    if (latest) conflict.current?.focus();
  }, [latest]);

  const reject = (found: Errors) => {
    setErrors(found);
    const first = FIELDS.find((field) => found[field]);
    form.current?.querySelector<HTMLElement>(`#sprint-${first}`)?.focus();
  };

  const save = async (version: number) => {
    if (isSaving) return;
    setError(undefined);
    const found = findErrors(fields);
    if (Object.keys(found).length > 0) return reject(found);
    setErrors({});
    setCreatedBefore(undefined);
    setIsSaving(true);
    const valid = {
      ...fields,
      name: parseSprintName(fields.name) ?? fields.name,
      goal: parseSprintGoal(fields.goal) ?? fields.goal,
    };
    try {
      if (!(await isStillSignedInAs(userId))) return location.reload();
      const commands = sprintCommands(orgId, projectId);
      onSaved(
        await (initial
          ? commands.update(initial.id, version, valid)
          : commands.create(valid, createKey.current)),
      );
    } catch (failure) {
      setIsSaving(false);
      const denied = readDenied(failure);
      if (denied) return onDenied(denied);
      setIsOutdated(true);
      const { reason } = readFailure(failure);
      const other = readFailedSprint(failure);
      if (reason === "stale" && other) return setLatest(other);
      if (reason === "idempotency_mismatch" && other) return setCreatedBefore(other);
      setError(
        reason === "sprint_not_found"
          ? "สปรินต์นี้ถูกลบไปแล้ว คัดลอกข้อความที่พิมพ์ไว้ได้ก่อนปิด"
          : describeError(failure),
      );
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!latest) void save(initial?.version ?? 0);
  };

  const change = (next: SprintFields) => {
    if (isKnownPeriod(next)) days.current = countDays(next.starts_on, next.ends_on);
    setFields(next);
  };
  const changeStart = (starts_on: string) => {
    // ตอนสร้าง เลื่อนวันจบตามโดยคงจำนวนวันไว้ จึงไม่ต้องแก้สองช่อง ระหว่างพิมพ์ปีวันที่ยังใช้ไม่ได้ จึงรอก่อน
    // ใส่วันจบไว้ก่อนแล้วจึงใส่วันเริ่ม วันจบที่ตั้งใจต้องไม่ถูกทับ
    const isEndChosen = !isKnownPeriod(fields) && isKnownPeriod({ ...fields, starts_on });
    const canShift = !initial && !isEndChosen && parseSprintDate(starts_on);
    const ends_on = canShift ? addDays(starts_on, days.current - 1) : fields.ends_on;
    setFields({ ...fields, starts_on, ends_on });
  };
  const fieldProps = (field: keyof SprintFields) => ({
    id: `sprint-${field}`,
    value: fields[field],
    error: errors[field],
    readOnly: isSaving,
  });
  const close = () => onClose(isOutdated);
  return (
    <Dialog title={initial ? "แก้สปรินต์" : "สร้างสปรินต์"} isBusy={isSaving} onClose={close}>
      <form ref={form} className="sprint-form" onSubmit={submit} noValidate>
        <TextField
          {...fieldProps("name")}
          label="ชื่อสปรินต์"
          onChange={(event) => setFields({ ...fields, name: event.target.value })}
        />
        <TextField
          {...fieldProps("goal")}
          label="เป้าหมาย (ไม่ใส่ก็ได้)"
          onChange={(event) => setFields({ ...fields, goal: event.target.value })}
        />
        <TextField
          {...fieldProps("starts_on")}
          type="date"
          label="วันเริ่ม"
          onChange={(event) => changeStart(event.target.value)}
        />
        <TextField
          {...fieldProps("ends_on")}
          type="date"
          label="วันจบ"
          onChange={(event) => change({ ...fields, ends_on: event.target.value })}
        />
        <p>{describeLength(fields)}</p>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {createdBefore && (
          <div role="alert" className="notice">
            <p>
              <bdi>{createdBefore.name}</bdi> สร้างไปแล้ว
            </p>
            <button
              type="button"
              className="button"
              onClick={() => {
                createKey.current = crypto.randomUUID();
                void save(0);
              }}
            >
              สร้างอีกสปรินต์
            </button>
          </div>
        )}
        {latest ? (
          <div role="alert" className="notice" ref={conflict} tabIndex={-1}>
            <p>
              มีคน{latest.status === "planned" ? "แก้" : "เริ่ม"}สปรินต์นี้ไปก่อน ที่คุณพิมพ์ยังอยู่ด้านบน ค่าล่าสุดคือ
            </p>
            <h3>
              <bdi>{latest.name}</bdi>
            </h3>
            <p>{formatPeriod(latest.starts_on, latest.ends_on, today)}</p>
            <p>{latest.goal ? <bdi>{latest.goal}</bdi> : "ไม่มีเป้าหมาย"}</p>
            <div className="actions">
              <button type="button" className="button" disabled={isSaving} onClick={close}>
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
          <div className="actions">
            <button type="button" className="button" disabled={isSaving} onClick={close}>
              {createdBefore ? "ปิด" : "ยกเลิก"}
            </button>
            {!createdBefore && (
              <button type="submit" className="button primary" disabled={isSaving}>
                {isSaving ? "กำลังบันทึก" : label}
              </button>
            )}
          </div>
        )}
      </form>
    </Dialog>
  );
}

/** วิธีแก้ของแต่ละช่องที่ใช้ไม่ได้ */
function findErrors({ name, goal, starts_on, ends_on }: SprintFields): Errors {
  const errors: Errors = {};
  if (!parseSprintName(name)) {
    errors.name = isBlank(name) ? "ใส่ชื่อสปรินต์" : "ชื่อต้องไม่เกิน 80 ตัวอักษร และไม่มีอักขระพิเศษ";
  }
  if (parseSprintGoal(goal) === null) {
    errors.goal = "เป้าหมายต้องไม่เกิน 200 ตัวอักษร และไม่มีอักขระพิเศษ";
  }
  if (!parseSprintDate(starts_on)) errors.starts_on = "ใส่วันเริ่มที่มีจริง";
  if (!parseSprintDate(ends_on)) errors.ends_on = "ใส่วันจบที่มีจริง";
  if (errors.starts_on || errors.ends_on || isSprintPeriod(starts_on, ends_on)) return errors;
  errors.ends_on =
    ends_on < starts_on
      ? "วันจบต้องไม่ก่อนวันเริ่ม"
      : `สปรินต์ยาวได้ไม่เกิน ${MAX_SPRINT_DAYS} วัน เลือกวันจบให้เร็วขึ้น`;
  return errors;
}

const isKnownPeriod = ({ starts_on, ends_on }: SprintFields) =>
  Boolean(parseSprintDate(starts_on) && parseSprintDate(ends_on)) &&
  isSprintPeriod(starts_on, ends_on);

const describeLength = (fields: SprintFields) =>
  isKnownPeriod(fields)
    ? `รวม ${countDays(fields.starts_on, fields.ends_on)} วัน นับทั้งวันเริ่มและวันจบ`
    : `ยาวได้ 1–${MAX_SPRINT_DAYS} วัน นับทั้งวันเริ่มและวันจบ`;
