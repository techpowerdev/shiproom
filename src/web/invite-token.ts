import { INVITE_PATH } from "../domain/invites.ts";
import { attempt } from "./local-state.ts";

const KEY = "invite-token";

// เก็บในหน่วยความจำด้วย เพื่อให้คนที่ล็อกอินอยู่แล้วเข้าร่วมได้แม้เบราว์เซอร์ปิดที่เก็บ
let current: string | null = null;
const otherTabs = new BroadcastChannel("forget-invite");
otherTabs.onmessage = forget;
const listeners = new Set<(token: string) => void>();

/**
 * ย้าย token จากแถบที่อยู่มาจำไว้ในแท็บนี้ ต้องเรียกก่อนส่งคำขอใดๆ
 * ไม่อย่างนั้น token จะติดไปกับ next ตอนพาไปล็อกอิน แล้วไปอยู่ใน log ของเซิร์ฟเวอร์
 */
export function captureInviteToken(): void {
  const token = location.hash.slice(1);
  if (location.pathname.replace(/\/$/, "") !== INVITE_PATH || !token) return;
  history.replaceState(null, "", INVITE_PATH);
  current = token;
  attempt(() => sessionStorage.setItem(KEY, token));
  for (const listener of listeners) listener(token);
}

export function readInviteToken(): string | null {
  return current ?? attempt(() => sessionStorage.getItem(KEY)) ?? null;
}

/** ลืมเฉพาะ token ที่ส่งมา เพราะระหว่างรอผล ผู้ใช้อาจวางลิงก์ใหม่ไปแล้ว */
export function forgetInviteToken(token: string): void {
  if (readInviteToken() === token) forget();
}

/** ลืมในทุกแท็บ ใช้เมื่อออกจากระบบ เพราะที่เก็บแยกกันทีละแท็บ */
export function forgetInviteEverywhere(): void {
  forget();
  otherTabs.postMessage(null);
}

function forget(): void {
  current = null;
  attempt(() => sessionStorage.removeItem(KEY));
}

/** เรียก listener เมื่อมีคนวางลิงก์ใหม่ในแท็บเดิม คืนฟังก์ชันสำหรับเลิกฟัง */
export function onInviteToken(listener: (token: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
