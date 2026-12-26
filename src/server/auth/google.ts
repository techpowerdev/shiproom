import * as oidc from "openid-client";
import type { GoogleIdentity } from "../../db/accounts.ts";
import type { GoogleConfig } from "../config.ts";

const TIMEOUT_SECONDS = 10;

export type SignInFailure =
  "cancelled" | "expired" | "email_unverified" | "google_unavailable" | "failed";

export class SignInError extends Error {
  readonly failure: SignInFailure;

  constructor(failure: SignInFailure, cause?: unknown) {
    super(failure, { cause });
    this.failure = failure;
  }
}

/** ค่าลับของการล็อกอินหนึ่งครั้ง เก็บในคุกกี้ชั่วคราวของเบราว์เซอร์ที่เริ่ม */
export type SignInChecks = { state: string; nonce: string; verifier: string };

export function newSignInChecks(): SignInChecks {
  return {
    state: oidc.randomState(),
    nonce: oidc.randomNonce(),
    verifier: oidc.randomPKCECodeVerifier(),
  };
}

export class Google {
  readonly #config: GoogleConfig;
  readonly #redirectUri: string;
  #discovered: Promise<oidc.Configuration> | undefined;

  constructor(config: GoogleConfig, redirectUri: string) {
    this.#config = config;
    this.#redirectUri = redirectUri;
  }

  async authorizationUrl({ state, nonce, verifier }: SignInChecks): Promise<URL> {
    return oidc.buildAuthorizationUrl(await this.#discover(), {
      redirect_uri: this.#redirectUri,
      scope: "openid email profile",
      state,
      nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      // ให้เลือกบัญชีเสมอ ไม่อย่างนั้นคนที่เข้าผิดบัญชีจะเปลี่ยนไม่ได้
      prompt: "select_account",
    });
  }

  /** แลก code แล้วตรวจ id_token: ลายเซ็น, iss, aud, exp, nonce และอีเมลที่ยืนยันแล้ว */
  async identify(query: string, checks: SignInChecks): Promise<GoogleIdentity> {
    const configuration = await this.#discover();
    const callbackUrl = new URL(this.#redirectUri);
    callbackUrl.search = query;
    const tokens = await oidc
      .authorizationCodeGrant(configuration, callbackUrl, {
        expectedState: checks.state,
        expectedNonce: checks.nonce,
        pkceCodeVerifier: checks.verifier,
        idTokenExpected: true,
      })
      .catch((error: unknown) => {
        throw new SignInError(classifyExchangeError(error), error);
      });

    const claims = tokens.claims();
    if (!claims || typeof claims.email !== "string") throw new SignInError("failed");
    if (claims.email_verified !== true) throw new SignInError("email_unverified");
    const name = typeof claims.name === "string" && claims.name ? claims.name : claims.email;
    return { sub: claims.sub, email: claims.email, name };
  }

  #discover(): Promise<oidc.Configuration> {
    this.#discovered ??= oidc
      .discovery(
        this.#config.issuer,
        this.#config.clientId,
        { id_token_signed_response_alg: "RS256" },
        oidc.ClientSecretPost(this.#config.clientSecret),
        {
          timeout: TIMEOUT_SECONDS,
          execute: [
            // ค่าเริ่มต้นของไลบรารีไม่ตรวจลายเซ็นเมื่อรับ token ตรงจากผู้ออก
            oidc.enableNonRepudiationChecks,
            ...(this.#config.issuer.protocol === "http:" ? [oidc.allowInsecureRequests] : []),
          ],
        },
      )
      .catch((error: unknown) => {
        this.#discovered = undefined;
        throw new SignInError("google_unavailable", error);
      });
    return this.#discovered;
  }
}

function classifyExchangeError(error: unknown): SignInFailure {
  if (error instanceof oidc.ResponseBodyError) {
    if (error.error === "invalid_grant") return "expired";
    return error.status >= 500 ? "google_unavailable" : "failed";
  }
  for (let cause: unknown = error; cause instanceof Error; cause = cause.cause) {
    if (cause.name === "TimeoutError" || cause.message === "fetch failed") {
      return "google_unavailable";
    }
    if (cause.cause instanceof Response && cause.cause.status >= 500) return "google_unavailable";
  }
  return "failed";
}
