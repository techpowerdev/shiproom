import { useCallback, useEffect, useState } from "react";
import { describeError, getMe, type Me, RequestError } from "./api.ts";
import { ErrorPanel, Loading, NotFound } from "./components/status.tsx";
import { TopBar } from "./components/top-bar.tsx";
import { readDraft, readLastOrg } from "./local-state.ts";
import { OrgPage } from "./pages/org-page.tsx";
import { SignInPage } from "./pages/sign-in-page.tsx";
import { WelcomePage } from "./pages/welcome-page.tsx";
import { navigate, useLocation } from "./router.tsx";

/** me เป็น null เมื่อยังไม่ได้เข้าสู่ระบบ */
type Session = { status: "loading" | "error" | "ready"; me: Me | null; error?: unknown };

export function App() {
  const url = useLocation();
  const [session, setSession] = useState<Session>({ status: "loading", me: null });

  const load = useCallback(async () => {
    try {
      const me = await getMe();
      readDraft(me.user.id); // ลบร่างของบัญชีก่อนหน้าถ้ามี
      setSession({ status: "ready", me });
    } catch (error) {
      const isSignedOut = error instanceof RequestError && error.status === 401;
      setSession(
        isSignedOut ? { status: "ready", me: null } : { status: "error", me: null, error },
      );
    }
  }, []);
  const markSignedOut = useCallback(() => setSession({ status: "ready", me: null }), []);

  useEffect(() => {
    void load();
  }, [load]);

  if (session.status === "loading") {
    return (
      <main>
        <Loading />
      </main>
    );
  }
  if (session.status === "error") {
    return (
      <main>
        <ErrorPanel message={describeError(session.error)} onRetry={() => void load()} />
      </main>
    );
  }

  const { me } = session;
  const redirect = findRedirect(url, me);
  if (redirect) return <Redirect to={redirect} />;
  if (!me || url.pathname === "/sign-in") return <SignInPage url={url} me={me} />;
  if (url.pathname === "/welcome") {
    return <WelcomePage me={me} reload={load} onSignedOut={markSignedOut} />;
  }
  const orgId = url.pathname.match(/^\/o\/([^/]+)\/?$/)?.[1];
  if (orgId) return <OrgPage key={orgId} me={me} orgId={orgId} onSignedOut={markSignedOut} />;
  return (
    <>
      <TopBar me={me} />
      <main>
        <NotFound title="ไม่พบหน้านี้" />
      </main>
    </>
  );
}

/** หน้าที่คนนี้ควรอยู่แทน หรือ null ถ้าอยู่ถูกหน้าแล้ว */
function findRedirect(url: URL, me: Me | null): string | null {
  const isSignIn = url.pathname === "/sign-in";
  if (!me) {
    if (isSignIn) return null;
    const next = url.pathname + url.search + url.hash;
    return next === "/" ? "/sign-in" : `/sign-in?${new URLSearchParams({ next })}`;
  }
  // ถ้าการล็อกอินซ้ำไม่สำเร็จ ต้องได้เห็นเหตุผลก่อน แม้ session เดิมยังใช้ได้
  if (isSignIn) return url.searchParams.has("error") ? null : "/";
  if (me.orgs.length === 0) return url.pathname === "/welcome" ? null : "/welcome";
  if (url.pathname !== "/") return null;
  const lastOrgId = readLastOrg(me.user.id);
  const org = me.orgs.find(({ id }) => id === lastOrgId) ?? me.orgs[0];
  return org ? `/o/${org.id}` : null;
}

function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to]);
  return null;
}
