import { type FormEvent, useRef, useState } from "react";
import { parseProjectName } from "../../../domain/projects.ts";
import { isBlank } from "../../../domain/text.ts";
import { describeError, isStillSignedInAs, type Project } from "../../api.ts";
import { Dialog } from "../../components/dialog.tsx";
import { TextField } from "../../components/text-field.tsx";
import { readFailure, renameProject } from "./api.ts";

/** วิธีแก้ชื่อที่ใช้ไม่ได้ */
export const describeProjectName = (name: string) =>
  isBlank(name) ? "ใส่ชื่อโปรเจกต์" : "ชื่อต้องไม่เกิน 80 ตัวอักษร และไม่มีอักขระพิเศษ";

type RenameDialogProps = {
  orgId: string;
  userId: string;
  project: Project;
  onRenamed: (name: string) => void;
  /** ปิดโดยไม่ได้เปลี่ยน หรือไม่รู้ผล */
  onClose: (isUnsure: boolean) => void;
  /** เซิร์ฟเวอร์ไม่ให้เข้าถึงแล้ว */
  onDenied: (status: number) => void;
};

export function RenameDialog(props: RenameDialogProps) {
  const { orgId, userId, project, onRenamed, onClose, onDenied } = props;
  const [name, setName] = useState(project.name);
  const [nameError, setNameError] = useState<string>();
  const [error, setError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const [isUnsure, setIsUnsure] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const rejectName = () => {
    setNameError(describeProjectName(name));
    input.current?.focus();
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (isSaving) return;
    setError(undefined);
    const validName = parseProjectName(name);
    if (!validName) return rejectName();
    setNameError(undefined);
    setIsSaving(true);
    try {
      if (!(await isStillSignedInAs(userId))) return location.reload();
      await renameProject(orgId, project.id, validName);
      onRenamed(validName);
    } catch (failure) {
      setIsSaving(false);
      const { status, field } = readFailure(failure);
      if (status === 401 || status === 403 || status === 404) return onDenied(status);
      if (field === "name") return rejectName();
      setIsUnsure(true);
      setError(describeError(failure));
    }
  };

  return (
    <Dialog title="เปลี่ยนชื่อโปรเจกต์" isBusy={isSaving} onClose={() => onClose(isUnsure)}>
      <form onSubmit={(event) => void save(event)} noValidate>
        <TextField
          ref={input}
          id="rename-project"
          label="ชื่อโปรเจกต์"
          value={name}
          error={nameError}
          readOnly={isSaving}
          onChange={(event) => setName(event.target.value)}
        />
        <p>รหัส {project.key} ใช้เหมือนเดิม</p>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="button"
            disabled={isSaving}
            onClick={() => onClose(isUnsure)}
          >
            ยกเลิก
          </button>
          <button type="submit" className="button primary" disabled={isSaving}>
            {isSaving ? "กำลังเปลี่ยนชื่อ" : "เปลี่ยนชื่อ"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
