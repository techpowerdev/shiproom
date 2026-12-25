# Design: เข้าสู่ระบบและมีองค์กรของตัวเอง

สเปก: [spec.md](spec.md)

## แนวทาง

ใช้ OAuth แบบ authorization code พร้อม PKCE กับ Google แล้วออก session ของ ShipRoom เอง ไม่เก็บ token ของ Google เพราะไม่ได้ใช้ต่อ

เก็บ session ในฐานข้อมูลแทน JWT เพื่อให้ออกจากระบบแล้วใช้ไม่ได้ทันที (AC-6)

```mermaid
sequenceDiagram
  participant B as เบราว์เซอร์
  participant S as ShipRoom
  participant G as Google
  participant D as Postgres
  B->>S: GET /auth/google?next=/o/...
  S-->>B: คุกกี้ชั่วคราว (state, nonce, verifier, next) แล้วไป Google
  B->>G: ยืนยันตัวตน
  G-->>B: กลับมาพร้อม code และ state
  B->>S: GET /auth/google/callback
  S->>S: เทียบ state แล้วลบคุกกี้ชั่วคราว
  S->>G: แลก code
  G-->>S: id_token
  S->>S: ตรวจลายเซ็น ผู้รับ nonce และ email_verified
  S->>D: หาหรือสร้างผู้ใช้จาก google_sub และสร้าง session
  S-->>B: คุกกี้ session แล้วไปหน้า next
```

`next` รับเฉพาะ path ในเว็บเดียวกัน ค่าอื่นเปลี่ยนเป็นหน้าแรก (AC-1)

## หน้าจอ

```
+----------------------------+    +----------------------------+
| ShipRoom                   |    | ตั้งชื่อองค์กร                 |
| บอร์ดสปรินต์ของคุณกับ agent    |    | ใช้แยกงานของคุณกับคนอื่น       |
|                            |    | [ชื่อองค์กร              ]    |
| [ เข้าสู่ระบบด้วย Google ]    |    | [ สร้างองค์กร ]               |
+----------------------------+    +----------------------------+
```

| สถานะ | แสดงอะไร |
|---|---|
| กำลังไป Google | ปุ่มขึ้น "กำลังไปที่ Google" และกดซ้ำไม่ได้ |
| ไม่ได้รับอนุญาต | "บัญชี [อีเมล] ยังไม่มีองค์กร ขอลิงก์เชิญจากเจ้าขององค์กร" และปุ่มออกจากระบบ |
| ชื่อองค์กรว่าง | "ใส่ชื่อองค์กร" ใต้ช่อง |
| ผิดพลาด | เหตุผลและปุ่มลองใหม่ ชื่อที่พิมพ์ไว้ไม่หาย |

## ข้อมูล

Migration แรก ย้อนกลับได้ด้วยการลบตาราง เพราะยังไม่มีข้อมูลจริง

- `users`, `sessions`: ไม่มี `org_id` บัญชี `shiproom_app` อ่านผ่านฟังก์ชันที่รับค่าแฮชของ session หรือ `google_sub` เท่านั้น ไม่มีสิทธิ์อ่านทั้งตาราง
- `organizations`, `memberships`: เปิด RLS ตาม [DATABASE-SCHEMA](../../../architecture/DATABASE-SCHEMA.md#3-การแยกข้อมูลลูกค้า)
- ฟังก์ชัน `my_memberships(session_hash)` คืนเฉพาะองค์กรของเจ้าของ session ใช้ก่อนที่จะรู้องค์กรปัจจุบัน
- การสร้างองค์กร: สุ่ม id ก่อน ตั้ง `app.org_id` เป็นค่านั้น แล้วเพิ่ม `organizations` และ `memberships` ใน transaction เดียว

ทุก query ของข้อมูลลูกค้าเรียกผ่านฟังก์ชันเดียว `withOrg(orgId, userId, fn)` ซึ่งตรวจสมาชิก เปิด transaction และตั้ง `app.org_id` ให้

## API

| Method | Path | Input | Output | สิทธิ์ |
|---|---|---|---|---|
| GET | `/api/v1/auth/google` | `next` | 302 ไป Google | ทุกคน |
| GET | `/api/v1/auth/google/callback` | `code`, `state` | 302 ไป `next` พร้อมคุกกี้ | ทุกคน |
| POST | `/api/v1/auth/sign-out` | – | 204 | ล็อกอินแล้ว |
| GET | `/api/v1/me` | – | `user`, `orgs[{id, name, role}]`, `can_create_org` | ล็อกอินแล้ว |
| POST | `/api/v1/orgs` | `name` (1–80 ตัวอักษร), `Idempotency-Key` | 201 `org` | อีเมลที่อนุญาต |

## ความปลอดภัยและความเสี่ยง

- เทียบอีเมลใน `ALLOWED_OWNER_EMAILS` โดยไม่สนตัวพิมพ์เล็กใหญ่ และตรวจที่เซิร์ฟเวอร์ทุกครั้งที่สร้าง
- จำกัด `/auth/*` ที่ 20 ครั้งต่อนาทีต่อ IP
- Log ไม่เก็บ `code`, `state`, คุกกี้ หรืออีเมล
- ตัวแทนของ Google ในเทสต์เปิดได้เฉพาะ `APP_ENV=test` เซิร์ฟเวอร์ไม่ยอมเริ่มถ้าเปิดในสภาพแวดล้อมอื่น

## การทดสอบ

| AC | ทดสอบอย่างไร | ระดับ |
|---|---|---|
| AC-1 | ล็อกอินจากลิงก์ลึก และลอง `next` เป็น `https://`, `//`, `/\` | integration, e2e |
| AC-2 | ล็อกอินครั้งแรกจนเห็นชื่อองค์กรบนแถบบน | e2e |
| AC-3 | เรียก `POST /orgs` ด้วยอีเมลที่ไม่อนุญาต | integration |
| AC-4 | บัญชี A เรียกทุก endpoint ที่มี `:org` ด้วยรหัสของ B และด้วยรหัสสุ่ม แล้วเทียบว่าตอบเหมือนกัน | integration |
| AC-5 | ใช้บัญชี `shiproom_app` อ่านและเขียนโดยไม่ตั้ง `app.org_id` และตรวจว่าทุกตารางที่มี `org_id` เปิด RLS | integration |
| AC-6 | ออกจากระบบแล้วเรียก `/me` ด้วยคุกกี้เดิม | integration |
| AC-7 | `state` ผิด หายไป และใช้ซ้ำ | integration |
| AC-8 | Playwright ที่ 360 px, axe และลองด้วยคีย์บอร์ด | e2e, ตรวจด้วยคน |
