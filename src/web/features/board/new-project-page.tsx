import { type FormEvent, useRef, useState } from "react";
import {
  MAX_PROJECTS_PER_ORG,
  parseProjectKey,
  parseProjectName,
} from "../../../domain/projects.ts";
import { describeError, getOrg, isStillSignedInAs, type Org } from "../../api.ts";
import { type OrgPageProps, OrgScreen, type Refresh } from "../../components/org-screen.tsx";
import { PageHeading } from "../../components/page-heading.tsx";
import { TextField } from "../../components/text-field.tsx";
import { Link, navigate } from "../../router.tsx";
import { createProject, readFailure } from "./api.ts";
import { describeProjectName } from "./rename-dialog.tsx";

export function NewProjectPage(props: OrgPageProps) {
  return (
    <OrgScreen {...props} load={getOrg}>
      {(org, refresh) => (
        <div className="narrow">
          {org.role === "owner" ? (
            <NewProjectForm
              org={org}
              userId={props.me.user.id}
              refresh={refresh}
              onSignedOut={props.onSignedOut}
            />
          ) : (
            <PageHeading title="เฉพาะเจ้าขององค์กรสร้างโปรเจกต์ได้" />
          )}
          <p>
            <Link href={`/o/${org.id}`}>กลับไป {org.name}</Link>
          </p>
        </div>
      )}
    </OrgScreen>
  );
}

const KEY_ERROR = "ใช้อังกฤษหรือตัวเลข 2–8 ตัว และขึ้นต้นด้วยตัวอักษร เช่น CAFE";

type NewProjectFormProps = {
  org: Org;
  userId: string;
  refresh: Refresh;
  onSignedOut: () => void;
};
type Errors = { name?: string; key?: string; form?: string };

function NewProjectForm({ org, userId, refresh, onSignedOut }: NewProjectFormProps) {
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [isSaving, setIsSaving] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const validKey = parseProjectKey(key);

  const show = (problems: Errors) => {
    setErrors(problems);
    if (problems.name) nameInput.current?.focus();
    else if (problems.key) keyInput.current?.focus();
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (isSaving) return;
    const validName = parseProjectName(name);
    if (!validName || !validKey) {
      return show({
        name: validName ? undefined : describeProjectName(name),
        key: validKey ? undefined : KEY_ERROR,
      });
    }
    setIsSaving(true);
    setErrors({});
    const page = location.pathname;
    try {
      if (!(await isStillSignedInAs(userId))) return location.reload();
      const project = await createProject(org.id, { name: validName, key: validKey });
      // ระหว่างรอ ผู้ใช้อาจไปหน้าอื่นเองแล้ว
      if (location.pathname === page) {
        navigate(`/o/${org.id}/p/${project.key}`, { replace: true });
      }
    } catch (failure) {
      setIsSaving(false);
      const { status, field, reason, project } = readFailure(failure);
      if (status === 401) return onSignedOut();
      // สิทธิ์เปลี่ยนไประหว่างที่เปิดหน้านี้ค้างไว้
      if (status === 403 || status === 404) return refresh({ clear: status === 404 });
      if (reason === "key_taken" && project) {
        return show({ key: `รหัส ${project.key} ใช้กับโปรเจกต์ ${project.name} แล้ว ใช้รหัสอื่น` });
      }
      if (reason === "limit") {
        return show({ form: `มีโปรเจกต์ครบ ${MAX_PROJECTS_PER_ORG} โปรเจกต์แล้ว สร้างเพิ่มไม่ได้` });
      }
      if (field === "name") return show({ name: describeProjectName(name) });
      if (field === "key") return show({ key: KEY_ERROR });
      show({ form: describeError(failure) });
    }
  };

  return (
    <>
      <PageHeading title="สร้างโปรเจกต์" />
      <form onSubmit={(event) => void save(event)} noValidate>
        <TextField
          ref={nameInput}
          id="project-name"
          label="ชื่อโปรเจกต์"
          value={name}
          error={errors.name}
          readOnly={isSaving}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="board-key-field">
          <TextField
            ref={keyInput}
            id="project-key"
            label="รหัสโปรเจกต์"
            value={key}
            error={errors.key}
            hintId="project-key-hint"
            autoCapitalize="characters"
            spellCheck={false}
            readOnly={isSaving}
            onChange={(event) => setKey(event.target.value)}
          />
        </div>
        <p id="project-key-hint">
          อังกฤษหรือตัวเลข 2–8 ตัว การ์ดใบแรกจะเป็น{" "}
          <strong className="code">{validKey ?? "CAFE"}-1</strong> รหัสเปลี่ยนภายหลังไม่ได้
        </p>
        <button type="submit" className="button primary" disabled={isSaving}>
          {isSaving ? "กำลังสร้างโปรเจกต์" : "สร้างโปรเจกต์"}
        </button>
      </form>
      {errors.form && (
        <p role="alert" className="error">
          {errors.form}
        </p>
      )}
    </>
  );
}
