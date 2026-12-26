import { type FormEvent, useEffect, useRef, useState } from "react";
import { MAX_PENDING_INVITES, parseInviteEmail } from "../../domain/invites.ts";
import {
  type CreatedInvite,
  cancelInvite,
  createInvite,
  describeError,
  getInvites,
  getMembers,
  getOrg,
  type Invite,
  type Me,
  type Member,
  type Org,
  RequestError,
  ROLE_NAMES,
  removeMember,
} from "../api.ts";
import { ConfirmDialog } from "../components/confirm-dialog.tsx";
import { InviteLink } from "../components/invite-link.tsx";
import { type OrgPageProps, OrgScreen } from "../components/org-screen.tsx";
import { PageHeading } from "../components/page-heading.tsx";
import { Link, navigate } from "../router.tsx";

type Team = { org: Org; members: Member[]; invites: Invite[] };

async function openTeam(orgId: string): Promise<Team> {
  const org = await getOrg(orgId);
  const [members, invites] = await Promise.all([
    getMembers(orgId),
    org.role === "owner" ? getInvites(orgId) : [],
  ]);
  return { org, members, invites };
}

export function MembersPage(props: OrgPageProps) {
  return (
    <OrgScreen {...props} load={openTeam}>
      {(team, refresh) => <TeamView {...props} {...team} refresh={refresh} />}
    </OrgScreen>
  );
}

type ShownLink = {
  created: CreatedInvite;
  replacesOld: boolean;
  /** รายการที่อ่านไว้ก่อนสร้าง จึงยังไม่มีคำเชิญนี้ */
  invitesBefore: Invite[];
};
type TeamViewProps = OrgPageProps & Team & { refresh: () => Promise<void> };

const LIST_CHANGED = "รายการเปลี่ยนไปแล้ว";
const CREATE_ERRORS = new Map([
  ["already_member", "อีเมลนี้เป็นสมาชิกอยู่แล้ว"],
  ["limit", `มีคำเชิญที่รออยู่ครบ ${MAX_PENDING_INVITES} ใบแล้ว ยกเลิกใบที่ไม่ใช้ก่อน`],
]);

function TeamView({ me, org, members, invites, refresh, reload, onSignedOut }: TeamViewProps) {
  const [link, setLink] = useState<ShownLink>();
  const [inviteError, setInviteError] = useState<string>();
  const [removing, setRemoving] = useState<Member>();
  const [message, setMessage] = useState<{ text: string; isError?: boolean }>();
  const [isBusy, setIsBusy] = useState(false);
  const isOwner = org.role === "owner";
  // อ่านรายการใหม่แล้วไม่มีคำเชิญนี้ แปลว่าถูกใช้หรือถูกยกเลิกแล้ว
  const isLinkUsable =
    link?.invitesBefore === invites || invites.some(({ id }) => id === link?.created.invite.id);

  /** ถูกปฏิเสธทั้งที่หน้านี้ให้ทำได้ แปลว่าสิทธิ์หรือบัญชีเปลี่ยนไปแล้ว */
  const checkAccess = (failure: unknown) => {
    const status = statusOf(failure);
    if (status === 403 || status === 404) void reload();
  };

  const formatTime = (iso: string) =>
    new Intl.DateTimeFormat("th-TH", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: org.time_zone,
    }).format(new Date(iso));

  /** คืนเหตุผลถ้าเชิญไม่ได้ */
  const invite = async (email: string): Promise<string | undefined> => {
    if (isBusy) return;
    setIsBusy(true);
    setMessage(undefined);
    try {
      const created = await createInvite(org.id, email);
      const replacesOld = invites.some((pending) => pending.email === created.invite.email);
      setLink({ created, replacesOld, invitesBefore: invites });
      await refresh();
    } catch (failure) {
      if (statusOf(failure) === 401) {
        onSignedOut();
        return;
      }
      checkAccess(failure);
      if (statusOf(failure) !== 409) return describeError(failure);
      await refresh();
      const [detail] = (failure as RequestError).details as { reason: string }[];
      return CREATE_ERRORS.get(detail?.reason ?? "") ?? describeError(failure);
    } finally {
      setIsBusy(false);
    }
  };

  const renew = async (email: string) => {
    const problem = await invite(email);
    if (problem) setMessage({ text: problem, isError: true });
  };

  const cancel = async ({ id, email }: Invite) => {
    if (isBusy) return;
    setIsBusy(true);
    setMessage(undefined);
    try {
      const isGone = await isAlreadyGone(cancelInvite(org.id, id));
      if (link?.created.invite.id === id) setLink(undefined);
      setInviteError(undefined);
      await refresh();
      setMessage({ text: isGone ? LIST_CHANGED : `ยกเลิกคำเชิญของ ${email} แล้ว` });
    } catch (failure) {
      if (statusOf(failure) === 401) return onSignedOut();
      checkAccess(failure);
      setMessage({ text: describeError(failure), isError: true });
    } finally {
      setIsBusy(false);
    }
  };

  const remove = async (member: Member) => {
    const isLeaving = member.id === me.user.id;
    try {
      const isGone = await isAlreadyGone(removeMember(org.id, member.id));
      if (isLeaving) {
        const path = location.pathname;
        await reload();
        if (location.pathname === path) navigate("/", { replace: true });
        return;
      }
      await refresh();
      setRemoving(undefined);
      setMessage({ text: isGone ? LIST_CHANGED : `เอา ${member.name} ออกแล้ว` });
    } catch (failure) {
      if (statusOf(failure) === 401) return onSignedOut();
      checkAccess(failure);
      throw failure;
    }
  };

  return (
    <>
      <PageHeading title="สมาชิก" />
      <p>
        <Link href={`/o/${org.id}`}>กลับไป {org.name}</Link>
      </p>
      {message && <Message key={message.text} {...message} />}
      {isOwner && (
        <InviteForm
          isBusy={isBusy}
          error={inviteError}
          setError={setInviteError}
          onInvite={invite}
        />
      )}
      {link && isLinkUsable && (
        <InviteLink
          key={link.created.url}
          created={link.created}
          replacesOld={link.replacesOld}
          expiresAt={formatTime(link.created.invite.expires_at)}
        />
      )}
      <ul className="rows" aria-label="รายชื่อสมาชิก">
        {members.map((member) => (
          <li key={member.id}>
            <div>
              <strong>
                <bdi>{member.name}</bdi>
                {member.id === me.user.id && " (คุณ)"}
              </strong>
              <p>
                {member.email} · {ROLE_NAMES[member.role]}
              </p>
            </div>
            {canRemove(member, me, isOwner) && (
              <button
                type="button"
                className="button"
                aria-label={
                  member.id === me.user.id ? undefined : `เอาออก ${member.name} ${member.email}`
                }
                onClick={() => {
                  setMessage(undefined);
                  setRemoving(member);
                }}
              >
                {member.id === me.user.id ? "ออกจากองค์กร" : "เอาออก"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {invites.length > 0 && (
        <>
          <h2>คำเชิญที่รออยู่</h2>
          <ul className="rows" aria-label="คำเชิญที่รออยู่">
            {invites.map((pending) => (
              <li key={pending.id}>
                <div>
                  <strong>{pending.email}</strong>
                  <p>หมดอายุ {formatTime(pending.expires_at)}</p>
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="button"
                    aria-label={`สร้างลิงก์ใหม่ ${pending.email}`}
                    disabled={isBusy}
                    onClick={() => void renew(pending.email)}
                  >
                    สร้างลิงก์ใหม่
                  </button>
                  <button
                    type="button"
                    className="button"
                    aria-label={`ยกเลิก ${pending.email}`}
                    disabled={isBusy}
                    onClick={() => void cancel(pending)}
                  >
                    ยกเลิก
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {removing && (
        <RemoveDialog
          member={removing}
          isLeaving={removing.id === me.user.id}
          orgName={org.name}
          invites={invites}
          onConfirm={() => remove(removing)}
          onClose={() => setRemoving(undefined)}
        />
      )}
    </>
  );
}

const statusOf = (failure: unknown) =>
  failure instanceof RequestError ? failure.status : undefined;

const canRemove = (member: Member, me: Me, isOwner: boolean) =>
  member.role !== "owner" && (isOwner || member.id === me.user.id);

/** true เมื่อสิ่งที่จะลบหายไปก่อนแล้ว ซึ่งได้ผลเดียวกับที่ตั้งใจ */
async function isAlreadyGone(request: Promise<unknown>): Promise<boolean> {
  try {
    await request;
    return false;
  } catch (failure) {
    if (statusOf(failure) === 404) return true;
    throw failure;
  }
}

/** ผลของสิ่งที่เพิ่งทำ รับ focus เพราะปุ่มที่กดอาจหายไปจากรายการแล้ว */
function Message({ text, isError = false }: { text: string; isError?: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <p
      ref={ref}
      tabIndex={-1}
      role={isError ? "alert" : "status"}
      className={isError ? "error" : undefined}
    >
      {text}
    </p>
  );
}

type InviteFormProps = {
  isBusy: boolean;
  error: string | undefined;
  setError: (error: string | undefined) => void;
  onInvite: (email: string) => Promise<string | undefined>;
};

function InviteForm({ isBusy, error, setError, onInvite }: InviteFormProps) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const email = parseInviteEmail(text);
    const problem = email ? await onInvite(email) : "ใส่อีเมลให้ถูกต้อง เช่น name@gmail.com";
    setError(problem);
    if (problem) input.current?.focus();
    else setText("");
  };

  return (
    <form className="inline-form" onSubmit={(event) => void submit(event)} noValidate>
      <label htmlFor="invite-email">เชิญด้วยอีเมลบัญชี Google</label>
      <div>
        <input
          ref={input}
          id="invite-email"
          type="email"
          value={text}
          autoComplete="off"
          readOnly={isBusy}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "invite-email-error" : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setError(undefined);
          }}
        />
        <button type="submit" className="button primary" disabled={isBusy}>
          เชิญ
        </button>
      </div>
      {error && (
        <p id="invite-email-error" role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}

type RemoveDialogProps = {
  member: Member;
  isLeaving: boolean;
  orgName: string;
  invites: Invite[];
  onConfirm: () => Promise<void>;
  onClose: () => void;
};

function RemoveDialog({ member, isLeaving, orgName, invites, ...actions }: RemoveDialogProps) {
  if (isLeaving) {
    return (
      <ConfirmDialog
        {...actions}
        title={`ออกจาก ${orgName} ใช่ไหม`}
        confirmLabel="ออกจากองค์กร"
        busyLabel="กำลังออก"
      >
        <p>จะกลับมาได้เมื่อเจ้าของเชิญใหม่ การ์ดที่คุณถืออยู่จะไม่มีผู้รับผิดชอบ</p>
      </ConfirmDialog>
    );
  }
  return (
    <ConfirmDialog
      {...actions}
      title={
        <>
          เอา <bdi>{member.name}</bdi> ({member.email}) ออกจาก {orgName} ใช่ไหม
        </>
      }
      confirmLabel="เอาออก"
      busyLabel="กำลังเอาออก"
    >
      <p>จะเปิดดูงานขององค์กรนี้ไม่ได้ทันที และการ์ดที่คนนี้ถืออยู่จะไม่มีผู้รับผิดชอบ</p>
      {invites.length > 0 && (
        <>
          <p>คำเชิญที่ยังรออยู่ ถ้าใบไหนเป็นของคนเดียวกัน ให้ยกเลิกด้วย</p>
          <ul>
            {invites.map(({ id, email }) => (
              <li key={id}>{email}</li>
            ))}
          </ul>
        </>
      )}
    </ConfirmDialog>
  );
}
