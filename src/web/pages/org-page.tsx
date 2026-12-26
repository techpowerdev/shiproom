import { useEffect, useState } from "react";
import { describeError, getOrg, type Me, type Org, RequestError } from "../api.ts";
import { PageHeading } from "../components/page-heading.tsx";
import { ErrorPanel, Loading, NotFound } from "../components/status.tsx";
import { TopBar } from "../components/top-bar.tsx";
import { saveLastOrg } from "../local-state.ts";

const ROLES = { owner: "เจ้าของ", member: "สมาชิก" };

type OrgPageProps = { me: Me; orgId: string; onSignedOut: () => void };
type State = { org?: Org; error?: unknown };

/** ใช้ key={orgId} เสมอ เพื่อไม่ให้ข้อมูลขององค์กรก่อนหน้าค้างอยู่ตอนสลับ */
export function OrgPage({ me, orgId, onSignedOut }: OrgPageProps) {
  const [{ org, error }, setState] = useState<State>({});
  const [attempt, setAttempt] = useState(0);
  const userId = me.user.id;

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt มีไว้สั่งให้อ่านใหม่
  useEffect(() => {
    let isCurrent = true;
    setState({});
    getOrg(orgId).then(
      (found) => {
        if (!isCurrent) return;
        saveLastOrg(userId, found.id);
        setState({ org: found });
      },
      (failure: unknown) => {
        if (!isCurrent) return;
        if (failure instanceof RequestError && failure.status === 401) onSignedOut();
        else setState({ error: failure });
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [orgId, userId, onSignedOut, attempt]);

  return (
    <>
      <TopBar me={me} currentOrgId={orgId} />
      <main>
        {org ? (
          <>
            <PageHeading title={org.name} />
            <p>บทบาทของคุณ: {ROLES[org.role]}</p>
          </>
        ) : error instanceof RequestError && error.status === 404 ? (
          <NotFound title="ไม่พบองค์กรนี้" />
        ) : error ? (
          <ErrorPanel message={describeError(error)} onRetry={() => setAttempt(attempt + 1)} />
        ) : (
          <Loading />
        )}
      </main>
    </>
  );
}
