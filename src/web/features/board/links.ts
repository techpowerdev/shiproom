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
    // ชื่อผู้ใช้หน้า @ ทำให้เข้าใจผิดว่าเป็นชื่อเว็บ จึงไม่ให้กด
    if (url?.protocol !== "https:" || url.username || url.password) continue;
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
