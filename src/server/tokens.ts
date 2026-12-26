import { createHash, randomBytes } from "node:crypto";

const TOKEN = /^[\w-]{43}$/;

const hashToken = (token: string) => createHash("sha256").update(token).digest();

/** ค่าลับสุ่ม 256 บิต ฐานข้อมูลเก็บเฉพาะแฮช */
export function newToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

/** แฮชของ token ที่ได้รับมา หรือ null ถ้าผิดรูปแบบ */
export function readTokenHash(raw: unknown): Buffer | null {
  return typeof raw === "string" && TOKEN.test(raw) ? hashToken(raw) : null;
}

// คำนำหน้าทำให้จำได้เมื่อหลุดไปที่อื่น และใช้สลับกับ session หรือคำเชิญไม่ได้
const AGENT_PREFIX = "shiproom_agent_";

export function newAgentToken(): { token: string; hash: Buffer } {
  const token = AGENT_PREFIX + randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

/** แฮชของ token ใน header Authorization หรือ null ถ้าไม่มีหรือผิดรูปแบบ */
export function readAgentTokenHash(authorization: string | undefined): Buffer | null {
  const token = authorization?.match(/^Bearer +(\S+)$/i)?.[1];
  if (!token?.startsWith(AGENT_PREFIX)) return null;
  return TOKEN.test(token.slice(AGENT_PREFIX.length)) ? hashToken(token) : null;
}
