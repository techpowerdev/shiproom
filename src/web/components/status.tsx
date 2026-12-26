import { Link } from "../router.tsx";
import { PageHeading } from "./page-heading.tsx";

export function Loading() {
  return <p role="status">กำลังโหลด</p>;
}

export function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <>
      <PageHeading title="เปิดหน้านี้ไม่สำเร็จ" />
      <p role="alert">{message}</p>
      <button type="button" className="button" onClick={onRetry}>
        ลองใหม่
      </button>
    </>
  );
}

type NotFoundProps = { title: string; href?: string; linkText?: string };

export function NotFound({ title, href = "/", linkText = "ไปองค์กรของฉัน" }: NotFoundProps) {
  return (
    <>
      <PageHeading title={title} />
      <p>
        ลิงก์อาจไม่ถูกต้อง หรือบัญชีนี้ไม่มีสิทธิ์เปิด <Link href={href}>{linkText}</Link>
      </p>
    </>
  );
}
