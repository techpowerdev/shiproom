import { INVITE_PATH } from "./invites.ts";

const MAX_LENGTH = 2000;
const HOME = "/";
// biome-ignore lint/suspicious/noControlCharactersInRegex: ตั้งใจหาอักขระควบคุม
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/** path ในเว็บนี้ที่จะพาไปหลังล็อกอิน ค่าที่อาจพาไปที่อื่นกลายเป็นหน้าแรก */
export function safeNextPath(raw: string | undefined, appUrl: URL): string {
  if (!raw?.startsWith("/") || CONTROL_CHARACTERS.test(raw)) return HOME;
  const url = parse(raw, appUrl);
  if (!url || url.origin !== appUrl.origin) return HOME;
  // ตรวจหลังแยก URL แล้ว เพราะ "/.//evil.example" กลายเป็น "//evil.example"
  if (url.pathname.startsWith("//") || isUnder("/api", url.pathname)) return HOME;
  // กันอีกชั้นไม่ให้ token ที่อยู่หลัง # ของลิงก์คำเชิญติดมาใน next
  if (isUnder(INVITE_PATH, url.pathname)) url.search = url.hash = "";
  // วัดหลังเข้ารหัสแล้ว เพราะภาษาไทยยาวขึ้น 9 เท่า และคุกกี้ที่เกิน 4 KB เบราว์เซอร์ไม่เก็บ
  // ส่วน "\\" ใน query ไม่ถูกเข้ารหัสให้ และยาวเป็นสองเท่าเมื่ออยู่ใน JSON ของคุกกี้
  const path = (url.pathname + url.search + url.hash).replaceAll("\\", "%5C");
  return path.length > MAX_LENGTH ? HOME : path;
}

// ใช้ในเบราว์เซอร์ด้วย จึงเลี่ยง URL.parse ที่ Safari รุ่นเก่ายังไม่มี
function parse(raw: string, base: URL): URL | null {
  try {
    return new URL(raw, base);
  } catch {
    return null;
  }
}

// ถือว่าใช่เมื่อถอดรหัสไม่ได้ เพื่อให้ผู้เรียกเลือกทางที่ปลอดภัยกว่า
function isUnder(parent: string, pathname: string): boolean {
  try {
    const path = decodeURIComponent(pathname).toLowerCase().replace(/^\/+/, "/");
    return path === parent || path.startsWith(`${parent}/`);
  } catch {
    return true;
  }
}
