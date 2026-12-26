export const MAX_PENDING_INVITES = 20;
export const INVITE_PATH = "/invite";

const MAX_EMAIL_LENGTH = 254;
// \p{C} รวมอักขระควบคุมและตัวที่มองไม่เห็น ซึ่งทำให้อีเมลไม่มีวันตรงกับของ Google
const EMAIL = /^[^\s@\p{C}]+@[^\s@\p{C}]+$/u;

/** อีเมลที่พร้อมเชิญ หรือ null ถ้าใช้ไม่ได้ ตัวตัดสินจริงคืออีเมลจาก Google จึงไม่ตรวจมากกว่านี้ */
export function parseInviteEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim();
  return email.length <= MAX_EMAIL_LENGTH && EMAIL.test(email) ? email : null;
}

/** token อยู่หลัง # เพราะเบราว์เซอร์ไม่ส่งส่วนนั้นมาที่เซิร์ฟเวอร์ จึงไม่ติด log */
export function inviteUrl(appUrl: URL, token: string): string {
  const url = new URL(INVITE_PATH, appUrl);
  // ให้ LINE เปิดเบราว์เซอร์ของเครื่อง เพราะ Google ไม่ให้ล็อกอินในเบราว์เซอร์ที่ฝังในแอป
  url.searchParams.set("openExternalBrowser", "1");
  url.hash = token;
  return url.href;
}

/** คนที่ยังไม่มีองค์กรเปิดได้แค่หน้าต้อนรับกับหน้าคำเชิญ */
export function pathWithoutOrg(path: string): string {
  return path === INVITE_PATH ? path : "/welcome";
}
