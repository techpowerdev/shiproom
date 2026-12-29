import { type FormEvent, useRef, useState } from "react";
import { addDays, checkSprintStart, countDays } from "../../../domain/sprints.ts";
import { describeError, isStillSignedInAs } from "../../api.ts";
import { Dialog } from "../../components/dialog.tsx";
import { TextField } from "../../components/text-field.tsx";
import { readDenied, readFailure, type Sprint, type SprintRef } from "./api.ts";
import { readFailedSprint, readNewDay, sprintCommands } from "./sprint-api.ts";
import { describeLength, findPeriodErrors, formatDay, formatPeriod } from "./sprint-dates.ts";

type StartSprintDialogProps = {
  orgId: string;
  userId: string;
  projectId: string;
  today: string;
  sprint: Sprint;
  /** จำนวนการ์ดในสปรินต์ รวมใบที่เสร็จ */
  cardCount: number;
  /** สปรินต์ที่กำลังรันอยู่ */
  running: SprintRef | undefined;
  onStarted: (sprint: Sprint) => void;
  /**
   * ปิดโดยไม่ได้เริ่ม หน้าอาจต้องอ่านใหม่เพราะไม่รู้ผลหรือมีคนแก้ไปก่อน
   * settled คือข้อความเมื่อมีคนเริ่มหรือลบไปแล้ว ปุ่มที่เปิดกล่องจะหายไป
   */
  onClose: (isOutdated: boolean, settled?: string) => void;
  /** เซิร์ฟเวอร์ไม่ให้เข้าถึงแล้ว */
  onDenied: (status: number) => void;
};

/** เริ่มวันนี้เสมอ วันจบคงจำนวนวันที่วางไว้ */
const planFrom = (today: string, sprint: Sprint) => ({
  sprint,
  starts_on: today,
  ends_on: addDays(today, countDays(sprint.starts_on, sprint.ends_on) - 1),
});

/** ให้เห็นวันเริ่มและวันจบจริงก่อนยืนยัน เพราะย้อนกลับไม่ได้ */
export function StartSprintDialog(props: StartSprintDialogProps) {
  const { orgId, userId, projectId, today, cardCount, running } = props;
  const { onStarted, onClose, onDenied } = props;
  // ค่าตอนเปิดกล่อง หน้าอ่านใหม่แล้วต้องไม่เปลี่ยน และกดซ้ำหลังเน็ตหลุดต้องส่งวันเดิม
  const [plan, setPlan] = useState(() => planFrom(today, props.sprint));
  const [blocked, setBlocked] = useState(
    () => checkSprintStart({ runningName: running?.name, hasCard: cardCount > 0 })?.message,
  );
  const [dateError, setDateError] = useState<string>();
  const [error, setError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const [settled, setSettled] = useState<string>();
  // เริ่มไม่ได้ตั้งแต่เปิด อาจเพราะข้อมูลบนหน้าเก่า ปิดแล้วจึงต้องอ่านใหม่
  const [isOutdated, setIsOutdated] = useState(blocked !== undefined);
  const endField = useRef<HTMLInputElement>(null);
  const { sprint, starts_on, ends_on } = plan;

  const rejectDate = (reason: string) => {
    setDateError(reason);
    endField.current?.focus();
  };

  const settle = (reason: string) => {
    setBlocked(reason);
    setSettled(reason);
  };

  const start = async () => {
    if (isSaving) return;
    setError(undefined);
    setDateError(undefined);
    const invalid = findPeriodErrors(plan).ends_on;
    if (invalid) return rejectDate(invalid);
    setIsSaving(true);
    try {
      if (!(await isStillSignedInAs(userId))) return location.reload();
      const period = { starts_on, ends_on };
      onStarted(await sprintCommands(orgId, projectId).start(sprint.id, sprint.version, period));
    } catch (failure) {
      setIsSaving(false);
      const denied = readDenied(failure);
      if (denied) return onDenied(denied);
      setIsOutdated(true);
      const newDay = readNewDay(failure);
      if (newDay) {
        const days = countDays(starts_on, ends_on);
        setPlan({ sprint, starts_on: newDay, ends_on: addDays(newDay, days - 1) });
        return setError(`วันนี้เป็น ${formatDay(newDay)} แล้ว วันจบเลื่อนตามให้ ตรวจแล้วกดเริ่มอีกครั้ง`);
      }
      const { reason, status } = readFailure(failure);
      const other = readFailedSprint(failure);
      if (reason === "stale" && other) {
        const latest = planFrom(starts_on, other);
        // วันจบที่เลือกเองต้องไม่หาย
        const isChosen = ends_on !== planFrom(starts_on, sprint).ends_on;
        setPlan(isChosen ? { ...latest, ends_on } : latest);
        const note = isChosen
          ? `วันจบยังเป็นวันที่คุณเลือก แผนล่าสุดจบ ${formatDay(latest.ends_on)}`
          : "ด้านบนเป็นค่าล่าสุด";
        return setError(`มีคนแก้สปรินต์นี้ไปก่อน ${note} ตรวจแล้วกดเริ่มอีกครั้ง`);
      }
      if (reason === "already_started" && other) {
        const period = formatPeriod(other.starts_on, other.ends_on, today);
        return settle(`มีคนเริ่มสปรินต์นี้ไปแล้ว วันที่ ${period}`);
      }
      if (reason === "sprint_not_found") return settle("สปรินต์นี้ถูกลบไปแล้ว");
      if (status === 422) return setBlocked(describeError(failure));
      setError(describeError(failure));
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!blocked) void start();
  };
  const close = () => onClose(isOutdated, settled);

  return (
    <Dialog
      title={
        <>
          เริ่ม <bdi>{sprint.name}</bdi>
        </>
      }
      isBusy={isSaving}
      onClose={close}
    >
      {blocked ? (
        <>
          <p role="alert">{blocked}</p>
          <div className="actions">
            <button type="button" className="button" onClick={close}>
              ปิด
            </button>
          </div>
        </>
      ) : (
        <form className="sprint-form" onSubmit={submit} noValidate>
          <p>
            เริ่มวันนี้ <strong>{formatDay(starts_on)}</strong> มีการ์ด {cardCount} ใบ
          </p>
          <TextField
            ref={endField}
            id="start-ends-on"
            type="date"
            label="วันจบ"
            value={ends_on}
            error={dateError}
            readOnly={isSaving}
            onChange={(event) => setPlan({ ...plan, ends_on: event.target.value })}
          />
          <p>{describeLength(plan)}</p>
          <p>เริ่มแล้วย้อนกลับไม่ได้ แต่ยังย้ายการ์ดเข้าออกและเลื่อนวันจบได้</p>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="button" className="button" disabled={isSaving} onClick={close}>
              ยกเลิก
            </button>
            <button type="submit" className="button primary" disabled={isSaving}>
              {isSaving ? "กำลังเริ่ม" : "เริ่มสปรินต์"}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
