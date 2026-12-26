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
