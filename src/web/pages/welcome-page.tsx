import { type FormEvent, useRef, useState } from "react";
import { MAX_CREATED_ORGS, parseOrgName } from "../../domain/organizations.ts";
import { createOrg, describeError, getMe, type Me, type OrgRef, RequestError } from "../api.ts";
import { PageHeading } from "../components/page-heading.tsx";
import { SignOutButton } from "../components/sign-out-button.tsx";
import { TopBar } from "../components/top-bar.tsx";
import { clearDraft, readDraft, saveDraft } from "../local-state.ts";
import { Link, navigate } from "../router.tsx";

type WelcomePageProps = {
  me: Me;
  /** อ่านข้อมูลตัวเองใหม่ หลังองค์กรหรือสิทธิ์เปลี่ยน */
  reload: () => Promise<void>;
  onSignedOut: () => void;
};

export function WelcomePage(props: WelcomePageProps) {
  const { me } = props;
  return (
    <>
      <TopBar me={me} />
      <main className="narrow">
        {me.create_org_blocked_by === null ? <CreateOrgForm {...props} /> : <Blocked me={me} />}
        {me.orgs.length > 0 && (
          <p>
            <Link href="/">กลับไปองค์กรของฉัน</Link>
          </p>
        )}
      </main>
    </>
  );
}

function Blocked({ me }: { me: Me }) {
  if (me.create_org_blocked_by === "limit") {
    return <PageHeading title={`สร้างองค์กรครบ ${MAX_CREATED_ORGS} องค์กรแล้ว`} />;
  }
  if (me.orgs.length > 0) {
    return (
      <>
        <PageHeading title="บัญชีนี้สร้างองค์กรไม่ได้" />
        <p>บัญชี {me.user.email} ใช้ได้เฉพาะองค์กรที่อยู่แล้ว</p>
      </>
    );
  }
  return (
    <>
      <PageHeading title="ยังไม่มีองค์กร" />
      <p>บัญชี {me.user.email} ยังไม่มีองค์กร ขอลิงก์เชิญจากเจ้าขององค์กร</p>
      <SignOutButton />
    </>
  );
}

function CreateOrgForm({ me, reload, onSignedOut }: WelcomePageProps) {
  const userId = me.user.id;
  // คีย์คงเดิมตลอดร่างฉบับนี้ กดซ้ำ รีเฟรช หรือล็อกอินกลับมาจึงไม่ได้องค์กรซ้ำ
  const [draft, setDraft] = useState(
    () => readDraft(userId) ?? { userId, name: "", createKey: newKey() },
  );
  const [isSaving, setIsSaving] = useState(false);
  const [nameError, setNameError] = useState<string>();
  const [error, setError] = useState<string>();
  const [created, setCreated] = useState<OrgRef>();
  const input = useRef<HTMLInputElement>(null);

  const update = (changes: Partial<typeof draft>) => {
    const changed = { ...draft, ...changes };
    saveDraft(changed);
    setDraft(changed);
    return changed;
  };

  const save = async ({ name, createKey } = draft) => {
    if (isSaving) return;
    const validName = parseOrgName(name);
    if (!validName) {
      setNameError(name.trim() ? "ชื่อต้องไม่เกิน 80 ตัวอักษร และไม่มีอักขระพิเศษ" : "ใส่ชื่อองค์กร");
      input.current?.focus();
      return;
    }
    setIsSaving(true);
    setNameError(undefined);
    setError(undefined);
    setCreated(undefined);
    try {
      // อาจเปลี่ยนบัญชีในอีกแท็บไปแล้ว ถ้าส่งต่อ องค์กรนี้จะไปเป็นของอีกคน
      if ((await getMe()).user.id !== userId) return location.reload();
      const { org } = await createOrg(validName, createKey);
      clearDraft();
      await reload();
      // ระหว่างรอ ผู้ใช้อาจไปหน้าอื่นเองแล้ว
      if (location.pathname === "/welcome") navigate(`/o/${org.id}`, { replace: true });
    } catch (failure) {
      setIsSaving(false);
      const status = failure instanceof RequestError ? failure.status : undefined;
      if (status === 401) return onSignedOut();
      if (status === 409) return setCreated(readConflict(failure as RequestError));
      setError(describeError(failure));
      // สิทธิ์อาจเปลี่ยนไประหว่างที่เปิดหน้านี้ค้างไว้
      if (status === 403) await reload();
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save();
  };

  return (
    <>
      <PageHeading title="ตั้งชื่อองค์กร" />
      <p>ใช้แยกงานของคุณกับคนอื่น</p>
      <form onSubmit={submit} noValidate>
        <label htmlFor="org-name">ชื่อองค์กร</label>
        <input
          ref={input}
          id="org-name"
          value={draft.name}
          autoComplete="off"
          readOnly={isSaving}
          aria-invalid={Boolean(nameError)}
          aria-describedby={nameError ? "org-name-error" : undefined}
          onChange={(event) => update({ name: event.target.value })}
        />
        {nameError && (
          <p id="org-name-error" role="alert" className="error">
            {nameError}
          </p>
        )}
        <button type="submit" className="button primary" disabled={isSaving}>
          {isSaving ? "กำลังสร้างองค์กร" : "สร้างองค์กร"}
        </button>
      </form>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {created && (
        <div role="alert" className="notice">
          <p>
            องค์กร {created.name} สร้างแล้ว{" "}
            <a href={`/o/${created.id}`} onClick={clearDraft}>
              เปิดองค์กร {created.name}
            </a>
          </p>
          <button
            type="button"
            className="button"
            onClick={() => void save(update({ createKey: newKey() }))}
          >
            สร้างอีกองค์กรชื่อ {draft.name.trim()}
          </button>
        </div>
      )}
    </>
  );
}

const newKey = () => crypto.randomUUID();

function readConflict({ details }: RequestError): OrgRef | undefined {
  return (details as { org: OrgRef }[])[0]?.org;
}
