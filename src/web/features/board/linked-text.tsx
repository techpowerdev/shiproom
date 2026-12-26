import { Fragment } from "react";

const LINK = /https:\/\/[^\s<>"'`]+/g;
const TRAILING = /[.,;:!?)\]}]+$/;

type Part = { text: string; href?: string };

/** แยกข้อความเป็นส่วนธรรมดากับลิงก์ รับเฉพาะ https */
export function splitLinks(text: string): Part[] {
  const parts: Part[] = [];
  let end = 0;
  for (const { 0: match, index } of text.matchAll(LINK)) {
    // จุดหรือวงเล็บปิดท้ายมักเป็นของประโยค ไม่ใช่ของลิงก์
    const raw = match.replace(TRAILING, "");
    const url = URL.canParse(raw) ? new URL(raw) : null;
    if (url?.protocol !== "https:") continue;
    // ชื่อโดเมนที่เห็นต้องตรงกับที่จะไปจริง เช่น ตัวอักษรที่หน้าตาคล้ายกันแสดงเป็นรหัส
    const isPlain = raw === url.origin || raw.startsWith(`${url.origin}/`);
    parts.push(
      { text: text.slice(end, index) },
      { text: isPlain ? raw : url.href, href: url.href },
    );
    end = index + raw.length;
  }
  parts.push({ text: text.slice(end) });
  return parts.filter((part) => part.text !== "");
}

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
