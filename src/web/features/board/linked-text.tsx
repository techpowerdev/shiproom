import { Fragment } from "react";
import { splitLinks } from "./links.ts";

/** ข้อความหลายบรรทัดจากผู้ใช้ แสดงเป็นข้อความล้วนที่กดลิงก์ได้ */
export function LinkedText({ text }: { text: string }) {
  return (
    <p className="card-detail" dir="auto">
      {splitLinks(text).map(({ text: shown, href }, index) =>
        href ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: ส่วนของข้อความเดียวกันไม่สลับที่
          <a key={index} href={href} target="_blank" rel="noopener noreferrer">
            {shown}
          </a>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: ส่วนของข้อความเดียวกันไม่สลับที่
          <Fragment key={index}>{shown}</Fragment>
        ),
      )}
    </p>
  );
}
