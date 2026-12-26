import { useCallback, useEffect, useRef, useState } from "react";
import { INVITE_PATH, pathWithoutOrg } from "../domain/invites.ts";
import { safeNextPath } from "../domain/next-path.ts";
import { describeError, getMe, type Me, RequestError } from "./api.ts";
import { ErrorPanel, Loading, NotFound } from "./components/status.tsx";
import { TopBar } from "./components/top-bar.tsx";
import { readDraft, readLastOrg } from "./local-state.ts";
import { InvitePage } from "./pages/invite-page.tsx";
import { SignInPage } from "./pages/sign-in-page.tsx";
import { WelcomePage } from "./pages/welcome-page.tsx";
import { navigate, useLocation } from "./router.tsx";
import { matchOrgRoute } from "./routes.ts";

/** me เป็น null เมื่อยังไม่ได้เข้าสู่ระบบ */
type Session = { status: "loading" | "error" | "ready"; me: Me | null; error?: unknown };

export function App() {
  const url = useLocation();
  const [session, setSession] = useState<Session>({ status: "loading", me: null });

  const latestRequest = useRef(0);
  const pendingLoads = useRef(0);
  const userId = useRef<string>(undefined);

  const load = useCallback(async ({ isBackground = false } = {}) => {
    // ไม่แซงการโหลดที่มีคนรอผลอยู่ ไม่อย่างนั้นถ้าตัวนี้ล้มเหลว ผลที่สำเร็จจะหายไปด้วย
    if (isBackground && pendingLoads.current > 0) return;
    const request = ++latestRequest.current;
    if (!isBackground) pendingLoads.current++;
    const loaded = await readSession();
    if (!isBackground) pendingLoads.current--;
    if (request !== latestRequest.current) return;
    if (loaded.status === "error" && isBackground) return;

    const previousId = userId.current;
    userId.current = loaded.me?.user.id;
    // เปลี่ยนบัญชีจากอีกแท็บ โหลดใหม่ทั้งหน้าเพื่อไม่ให้ข้อมูลของคนเดิมค้าง
    if (previousId && loaded.me && previousId !== userId.current) return location.reload();
    if (loaded.me) readDraft(loaded.me.user.id); // ลบร่างของบัญชีก่อนหน้าถ้ามี
    setSession(loaded);
  }, []);
  const retry = () => {
    setSession({ status: "loading", me: null });
    void load();
  };
  const markSignedOut = useCallback(() => setSession({ status: "ready", me: null }), []);

  useEffect(() => {
    void load();
    const refresh = () => {
      if (document.visibilityState === "visible") void load({ isBackground: true });
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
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
        <ErrorPanel message={describeError(session.error)} onRetry={retry} />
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
  if (url.pathname === INVITE_PATH) {
    return <InvitePage me={me} reload={load} onSignedOut={markSignedOut} />;
  }
  const route = matchOrgRoute(url.pathname);
  if (route) {
    const { Page, orgId, params } = route;
    // พารามิเตอร์ต่างกันคือคนละหน้า ข้อมูลเดิมจึงไม่ค้าง
    const key = JSON.stringify([orgId, params]);
    return (
      <Page
        key={key}
        me={me}
        orgId={orgId}
        params={params}
        reload={load}
        onSignedOut={markSignedOut}
      />
    );
  }
  return (
    <>
      <TopBar me={me} />
      <main>
        <NotFound title="ไม่พบหน้านี้" />
      </main>
    </>
  );
}

async function readSession(): Promise<Session> {
  try {
    return { status: "ready", me: await getMe() };
  } catch (error) {
    const isSignedOut = error instanceof RequestError && error.status === 401;
    return isSignedOut ? { status: "ready", me: null } : { status: "error", me: null, error };
  }
}

/** หน้าที่คนนี้ควรอยู่แทน หรือ null ถ้าอยู่ถูกหน้าแล้ว */
function findRedirect(url: URL, me: Me | null): string | null {
  const isSignIn = url.pathname === "/sign-in";
  if (!me) {
    if (isSignIn) return null;
    const next = safeNextPath(url.pathname + url.search + url.hash, url);
    return next === "/" ? "/sign-in" : `/sign-in?${new URLSearchParams({ next })}`;
  }
  // ถ้าการล็อกอินซ้ำไม่สำเร็จ ต้องได้เห็นเหตุผลก่อน แม้ session เดิมยังใช้ได้
  if (isSignIn && url.searchParams.has("error")) return null;
  if (isSignIn) {
    const next = safeNextPath(url.searchParams.get("next") ?? undefined, url);
    return next.startsWith("/sign-in") ? "/" : next;
  }
  if (me.orgs.length === 0) {
    const allowed = pathWithoutOrg(url.pathname);
    return url.pathname === allowed ? null : allowed;
  }
  if (url.pathname !== "/") return null;
  const lastOrgId = readLastOrg(me.user.id);
  const org = me.orgs.find(({ id }) => id === lastOrgId) ?? me.orgs[0];
  return org ? `/o/${org.id}` : null;
}

function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to]);
  return null;
}
