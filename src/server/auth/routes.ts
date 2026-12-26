import { timingSafeEqual } from "node:crypto";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type pg from "pg";
import { listMemberships, signInWithGoogle } from "../../db/accounts.ts";
import { pathWithoutOrg } from "../../domain/invites.ts";
import { safeNextPath } from "../../domain/next-path.ts";
import { newToken } from "../tokens.ts";
import type { AppEnv } from "../types.ts";
import {
  type Google,
  newSignInChecks,
  type SignInChecks,
  SignInError,
  type SignInFailure,
} from "./google.ts";
import { HOST_COOKIE, readSessionHash, setSessionCookie } from "./session.ts";

const PENDING_COOKIE = "__Host-sign-in";
const PENDING_SECONDS = 10 * 60;

type PendingSignIn = SignInChecks & { next: string; startedAt: number };

/** เส้นทางที่เปิดได้โดยไม่ต้องล็อกอิน */
export function googleRoutes({ pool, google, appUrl }: Dependencies) {
  const routes = new Hono<AppEnv>();
  // ใช้ URL เต็มเสมอ เพื่อให้ปลายทางเป็นเว็บนี้แน่นอน
  const goTo = (c: Context, path: string) => c.redirect(new URL(path, appUrl).href, 302);
  const goToSignIn = (c: Context, error: SignInFailure, next?: string) =>
    goTo(c, `/sign-in?${new URLSearchParams({ error, ...(next && { next }) })}`);

  routes.get("/", async (c) => {
    c.header("Cache-Control", "no-store");
    const next = safeNextPath(c.req.query("next"), appUrl);
    const checks = newSignInChecks();
    try {
      const url = await google.authorizationUrl(checks);
      const pending: PendingSignIn = { ...checks, next, startedAt: Date.now() };
      setCookie(c, PENDING_COOKIE, encodePending(pending), {
        ...HOST_COOKIE,
        maxAge: PENDING_SECONDS,
      });
      return c.redirect(url.href, 302);
    } catch (error) {
      return goToSignIn(c, failureOf(c, error), next);
    }
  });

  routes.get("/callback", async (c) => {
    c.header("Cache-Control", "no-store");
    const pending = decodePending(getCookie(c, PENDING_COOKIE));
    // ไม่ลบคุกกี้เมื่อ state ไม่ตรง เพื่อไม่ให้แท็บเก่าหรือเว็บอื่นล้มการล็อกอินที่ค้างอยู่
    if (!pending || !sameText(pending.state, c.req.query("state"))) return goToSignIn(c, "expired");
    deleteCookie(c, PENDING_COOKIE, HOST_COOKIE);

    const next = safeNextPath(pending.next, appUrl);
    const googleError = c.req.query("error");
    if (googleError) {
      return goToSignIn(c, googleError === "access_denied" ? "cancelled" : "failed", next);
    }
    try {
      const identity = await google.identify(new URL(c.req.url).search, pending);
      const { token, hash } = newToken();
      await signInWithGoogle(pool, identity, hash, readSessionHash(c));
      setSessionCookie(c, token);
      // ล็อกอินสำเร็จแล้ว ถ้าอ่านองค์กรไม่ได้ต้องไม่บอกว่าล้มเหลว ให้หน้าปลายทางอ่านใหม่เอง
      const memberships = await listMemberships(pool, hash).catch((error: unknown) => {
        logFailure(c, "memberships_unavailable", error);
        return null;
      });
      return goTo(c, memberships?.length === 0 ? pathWithoutOrg(next) : next);
    } catch (error) {
      return goToSignIn(c, failureOf(c, error), next);
    }
  });

  return routes;
}

type Dependencies = { pool: pg.Pool; google: Google; appUrl: URL };

function encodePending(pending: PendingSignIn): string {
  return Buffer.from(JSON.stringify(pending)).toString("base64url");
}

function decodePending(cookie: string | undefined): PendingSignIn | null {
  if (!cookie) return null;
  try {
    const value = JSON.parse(Buffer.from(cookie, "base64url").toString());
    const texts = [value.state, value.nonce, value.verifier, value.next];
    if (!texts.every((text) => typeof text === "string" && text)) return null;
    const ageMs = Date.now() - value.startedAt;
    return ageMs >= 0 && ageMs < PENDING_SECONDS * 1000 ? value : null;
  } catch {
    return null;
  }
}

function sameText(expected: string, actual: string | undefined): boolean {
  const [a, b] = [Buffer.from(expected), Buffer.from(actual ?? "")];
  return a.length === b.length && timingSafeEqual(a, b);
}

function failureOf(c: Context<AppEnv>, error: unknown): SignInFailure {
  const failure = error instanceof SignInError ? error.failure : "failed";
  logFailure(c, "sign_in_failed", error instanceof SignInError ? error.cause : error, failure);
  return failure;
}

// บันทึกแค่ชนิดของข้อผิดพลาด เพราะข้อความจากไลบรารีอาจมี code หรือ token ติดมา
function logFailure(c: Context<AppEnv>, event: string, cause: unknown, failure?: SignInFailure) {
  console.error(
    JSON.stringify({
      level: "warn",
      event,
      request_id: c.get("requestId"),
      failure,
      cause: cause instanceof Error ? cause.name : undefined,
      cause_code: cause instanceof Error && "code" in cause ? cause.code : undefined,
    }),
  );
}
