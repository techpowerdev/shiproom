import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";

const KEY_ID = "test-key";
const newKeys = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

export const FAKE_CLIENT = { clientId: "test-client", clientSecret: "test-secret" };

export const FAKE_CHOICE_COOKIE = "fake_google";

export type FakeAccount = { sub: string; email: string; name: string };

/** ผู้ให้บริการ OIDC บนเครื่อง แทน Google ในเทสต์เท่านั้น ห้าม import จาก src */
export async function startFakeGoogle(port = 0) {
  const keys = newKeys();
  const otherKeys = newKeys();
  const grants = new Map<string, { params: URLSearchParams; account: FakeAccount }>();

  const fake = {
    issuer: "",
    account: newAccount(),
    /** ข้อมูลที่ทับค่าปกติใน id_token เพื่อทำให้ผิดทีละข้อ */
    claims: {} as Record<string, unknown>,
    signature: "valid" as "valid" | "wrong_key" | "none",
    tokenStatus: 200,
    discoveryStatus: 200,
    reset() {
      Object.assign(fake, {
        account: newAccount(),
        claims: {},
        signature: "valid",
        tokenStatus: 200,
        discoveryStatus: 200,
      });
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };

  const idToken = (nonce: string | null, account: FakeAccount) => {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: fake.signature === "none" ? "none" : "RS256", kid: KEY_ID };
    const payload = {
      iss: fake.issuer,
      aud: FAKE_CLIENT.clientId,
      iat: now,
      exp: now + 300,
      nonce,
      email_verified: true,
      ...account,
      ...fake.claims,
    };
    const content = `${base64url(header)}.${base64url(payload)}`;
    if (fake.signature === "none") return `${content}.`;
    const { privateKey } = fake.signature === "valid" ? keys : otherKeys;
    return `${content}.${sign("sha256", Buffer.from(content), privateKey).toString("base64url")}`;
  };

  const app = new Hono();
  app.get("/.well-known/openid-configuration", (c) =>
    fake.discoveryStatus === 200
      ? c.json({
          issuer: fake.issuer,
          authorization_endpoint: `${fake.issuer}/authorize`,
          token_endpoint: `${fake.issuer}/token`,
          jwks_uri: `${fake.issuer}/jwks`,
          id_token_signing_alg_values_supported: ["RS256"],
        })
      : c.text("ใช้งานไม่ได้", 503),
  );
  app.get("/jwks", (c) =>
    c.json({
      keys: [
        { ...keys.publicKey.export({ format: "jwk" }), kid: KEY_ID, alg: "RS256", use: "sig" },
      ],
    }),
  );
  app.get("/authorize", (c) => {
    const params = new URL(c.req.url).searchParams;
    const code = randomUUID();
    // เทสต์ในเบราว์เซอร์จริงเลือกบัญชีหรือกดยกเลิกด้วยคุกกี้ เพราะแก้ตัวแปรของ process นี้ไม่ได้
    const choice = getCookie(c, FAKE_CHOICE_COOKIE);
    const account = choice && choice !== "cancel" ? JSON.parse(choice) : fake.account;
    grants.set(code, { params, account });
    const callback = new URL(params.get("redirect_uri") ?? "");
    callback.searchParams.set("state", params.get("state") ?? "");
    if (choice === "cancel") callback.searchParams.set("error", "access_denied");
    else callback.searchParams.set("code", code);
    return c.redirect(callback.href);
  });
  app.post("/token", async (c) => {
    if (fake.tokenStatus !== 200) return c.text("ใช้งานไม่ได้", 503);
    const body = new URLSearchParams(await c.req.text());
    const code = body.get("code") ?? "";
    const grant = grants.get(code);
    grants.delete(code); // code ใช้ได้ครั้งเดียวเหมือน Google จริง
    const challenge = createHash("sha256")
      .update(body.get("code_verifier") ?? "")
      .digest("base64url");
    const isValid =
      grant?.params.get("code_challenge") === challenge &&
      grant.params.get("redirect_uri") === body.get("redirect_uri") &&
      body.get("client_id") === FAKE_CLIENT.clientId &&
      body.get("client_secret") === FAKE_CLIENT.clientSecret;
    if (!isValid) return c.json({ error: "invalid_grant" }, 400);
    return c.json({
      access_token: "unused",
      token_type: "Bearer",
      id_token: idToken(grant.params.get("nonce"), grant.account),
    });
  });

  const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
  await new Promise((resolve) => server.once("listening", resolve));
  fake.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

export type FakeGoogle = Awaited<ReturnType<typeof startFakeGoogle>>;

function newAccount(): FakeAccount {
  return { sub: randomUUID(), email: "person@example.com", name: "คนทดสอบ" };
}
