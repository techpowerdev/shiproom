import { useCallback, useEffect, useRef, useState } from "react";
import { INVITE_PATH } from "../../domain/invites.ts";
import {
  acceptInvite,
  describeError,
  type Me,
  type OpenedInvite,
  RequestError,
  readInvite,
} from "../api.ts";
import { PageHeading } from "../components/page-heading.tsx";
import { SignOutButton } from "../components/sign-out-button.tsx";
import { ErrorPanel, Loading } from "../components/status.tsx";
import { TopBar } from "../components/top-bar.tsx";
import { forgetInviteToken, onInviteToken, readInviteToken } from "../invite-token.ts";
import { Link, navigate } from "../router.tsx";

type InvitePageProps = { me: Me; reload: () => Promise<void>; onSignedOut: () => void };

export function InvitePage(props: InvitePageProps) {
  // จำไว้ในหน้านี้ เพราะลิงก์ที่ใช้ไม่ได้ถูกลืมทันที แต่ต้องยังแสดงเหตุผลอยู่
  const [token, setToken] = useState(readInviteToken);
  useEffect(() => onInviteToken(setToken), []);
  return (
    <>
      <TopBar me={props.me} />
      <main className="narrow">
        {token ? (
          <Invitation key={token} {...props} token={token} />
        ) : (
          <>
            <PageHeading title="เปิดลิงก์คำเชิญเดิมอีกครั้ง" />
            <p>เบราว์เซอร์นี้จำคำเชิญไว้ไม่ได้ หรือคำเชิญถูกใช้ไปแล้ว</p>
            <HomeLink me={props.me} />
          </>
        )}
      </main>
    </>
  );
}

type State =
  | { status: "loading" }
  | { status: "wrong_email" }
  | { status: "not_found" }
  | { status: "error"; error: unknown }
  | { status: "ok"; invite: OpenedInvite; isJoining?: boolean; error?: unknown };

function Invitation({ me, reload, onSignedOut, token }: InvitePageProps & { token: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [hasPressedJoin, setHasPressedJoin] = useState(false);
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);

  const enter = useCallback(
    async (orgId: string) => {
      forgetInviteToken(token);
      await reload();
      // ระหว่างรอ ผู้ใช้อาจไปหน้าอื่นหรือเปิดคำเชิญอื่นแล้ว
      if (isShown.current) navigate(`/o/${orgId}`, { replace: true });
    },
    [token, reload],
  );

  /** คืน false ถ้าเป็นข้อผิดพลาดที่ลองใหม่ได้ */
  const refuse = useCallback(
    (failure: unknown): boolean => {
      const status = failure instanceof RequestError ? failure.status : undefined;
      if (status === 401) onSignedOut();
      else if (status === 404) {
        forgetInviteToken(token);
        setState({ status: "not_found" });
      } else if (status === 403) {
        setState({ status: "wrong_email" });
        // อาจเปลี่ยนบัญชีในอีกแท็บไปแล้ว
        void reload();
      } else return false;
      return true;
    },
    [token, reload, onSignedOut],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt มีไว้สั่งให้อ่านใหม่
  useEffect(() => {
    let isCurrent = true;
    setState({ status: "loading" });
    readInvite(token).then(
      (invite) => {
        if (!isCurrent) return;
        if (invite.status === "joined") void enter(invite.org.id);
        else setState({ status: "ok", invite });
      },
      (error: unknown) => {
        if (isCurrent && !refuse(error)) setState({ status: "error", error });
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [token, enter, refuse, attempt]);

  if (state.status === "loading") return <Loading />;
  if (state.status === "error") {
    return (
      <ErrorPanel message={describeError(state.error)} onRetry={() => setAttempt(attempt + 1)} />
    );
  }
  if (state.status === "not_found") {
    return (
      <>
        <PageHeading title="ลิงก์นี้ใช้ไม่ได้แล้ว" isResult={hasPressedJoin} />
        <p>ขอลิงก์ใหม่จากเจ้าขององค์กร</p>
        <HomeLink me={me} />
      </>
    );
  }
  if (state.status === "wrong_email") {
    return (
      <>
        <PageHeading title="คำเชิญนี้ออกให้อีเมลอื่น" isResult={hasPressedJoin} />
        <p>ตอนนี้คุณใช้ {me.user.email}</p>
        <SwitchAccount />
        <HomeLink me={me} />
      </>
    );
  }

  const { invite, isJoining = false, error } = state;
  const join = async () => {
    setHasPressedJoin(true);
    setState({ status: "ok", invite, isJoining: true });
    try {
      const { org } = await acceptInvite(token);
      await enter(org.id);
    } catch (failure) {
      if (!refuse(failure)) setState({ status: "ok", invite, error: failure });
    }
  };
  return (
    <>
      <PageHeading title={`เข้าร่วม ${invite.org.name}`} />
      <p>
        {invite.invited_by ? (
          <>
            <bdi>{invite.invited_by}</bdi> ชวนคุณเข้าร่วมองค์กรนี้
          </>
        ) : (
          "คุณได้รับเชิญให้เข้าร่วมองค์กรนี้"
        )}
      </p>
      <p>สมาชิกคนอื่นจะเห็นชื่อและอีเมลของคุณ</p>
      {error !== undefined && (
        <p role="alert" className="error">
          {describeError(error)}
        </p>
      )}
      <button
        type="button"
        className="button primary"
        disabled={isJoining}
        onClick={() => void join()}
      >
        {isJoining ? "กำลังเข้าร่วม" : "เข้าร่วม"}
      </button>
      <p>เข้าร่วมด้วย {me.user.email}</p>
      <SwitchAccount />
    </>
  );
}

const SwitchAccount = () => <SignOutButton label="ใช้บัญชีอื่น" next={INVITE_PATH} />;

const HomeLink = ({ me }: { me: Me }) =>
  me.orgs.length > 0 && (
    <p>
      <Link href="/">ไปองค์กรของฉัน</Link>
    </p>
  );
