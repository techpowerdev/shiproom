import { useState } from "react";
import { INVITE_PATH } from "../../domain/invites.ts";
import { safeNextPath } from "../../domain/next-path.ts";
import type { Me } from "../api.ts";
import { PageHeading } from "../components/page-heading.tsx";
import { Link } from "../router.tsx";

// ถ้าผู้ใช้กดหยุดโหลด ปุ่มต้องกลับมากดได้
const LEAVING_MS = 10_000;

// แสดงเฉพาะข้อความที่เตรียมไว้ ไม่แสดงข้อความจาก URL เพราะใครก็แต่งลิงก์ได้
const FAILED = "เข้าสู่ระบบไม่สำเร็จ ลองใหม่อีกครั้ง";
const ERRORS = new Map([
  ["cancelled", "ยังไม่ได้เข้าสู่ระบบ ลองใหม่ได้"],
  ["expired", "การเข้าสู่ระบบครั้งนั้นใช้ไม่ได้แล้ว หรือเริ่มใหม่ในแท็บอื่น ลองใหม่อีกครั้ง"],
  ["google_unavailable", "เชื่อมต่อ Google ไม่ได้ รอสักครู่แล้วลองใหม่"],
  ["email_unverified", "อีเมลนี้ยังไม่ยืนยันกับ Google ยืนยันก่อนแล้วลองใหม่"],
]);

export function SignInPage({ url, me }: { url: URL; me: Me | null }) {
  const [isLeaving, setIsLeaving] = useState(false);
  const next = safeNextPath(url.searchParams.get("next") ?? undefined, url);
  const error = url.searchParams.get("error");

  return (
    <main className="narrow">
      <PageHeading title="ShipRoom" />
      {next === INVITE_PATH ? (
        <>
          <p>คุณได้รับคำเชิญ เข้าสู่ระบบด้วยบัญชี Google ที่ได้รับเชิญ</p>
          <p>ถ้า Google ไม่ยอมให้เข้า ให้เปิดลิงก์คำเชิญใน Safari หรือ Chrome</p>
        </>
      ) : (
        <p>บอร์ดสปรินต์ของคุณกับ agent</p>
      )}
      {error && (
        <p role="alert" className="error">
          {ERRORS.get(error) ?? FAILED}
        </p>
      )}
      <a
        className="button primary"
        href={`/api/v1/auth/google?${new URLSearchParams({ next })}`}
        aria-disabled={isLeaving}
        onClick={(event) => {
          if (isLeaving) event.preventDefault();
          // เปิดในแท็บใหม่ หน้านี้จึงไม่ได้ไปไหน
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          setIsLeaving(true);
          setTimeout(() => setIsLeaving(false), LEAVING_MS);
        }}
      >
        {isLeaving ? "กำลังไปที่ Google" : "เข้าสู่ระบบด้วย Google"}
      </a>
      {me && (
        <p>
          คุณยังเข้าสู่ระบบอยู่ในชื่อ {me.user.email} <Link href={next}>ใช้งานต่อ</Link>
        </p>
      )}
    </main>
  );
}
