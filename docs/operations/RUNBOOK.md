# Runbook

> **เขียนแล้วเฉพาะการยกเลิก session** ส่วนอื่นเป็นโครงจากต้นแบบ จะเติมในช่วง M4 ก่อนเปิดใช้จริง

## ติดต่อใครและดูที่ไหน

| เรื่อง | ที่ไหน / ใคร |
|---|---|
| Log | [...] |
| กราฟและการแจ้งเตือน | [...] |
| ผู้ดูแลหลัก | [...] |

## เมื่อระบบมีปัญหา

1. ดูว่ากระทบใครและเริ่มเมื่อไร
2. ถ้าเพิ่ง deploy ให้ย้อนก่อน ตาม [DEPLOYMENT](DEPLOYMENT.md)
3. แจ้งผู้ใช้ทาง [ช่องทาง]
4. แก้ไข ตรวจ แล้วบันทึกสาเหตุและวิธีป้องกัน

## อาการที่พบบ่อย

### [อาการ เช่น เปิดเว็บไม่ได้]

- **ตรวจ:** `[COMMAND]`
- **สาเหตุที่เป็นไปได้:** [...]
- **แก้:** [...]

## ยกเลิกทุก session ของผู้ใช้

ใช้เมื่อเครื่องหายหรือสงสัยว่าคุกกี้รั่ว คนนั้นต้องล็อกอินใหม่ทุกเครื่อง ข้อมูลอื่นไม่เปลี่ยน

เปิด SQL Editor ของ Neon ตรวจว่าเลือกฐานข้อมูลถูกตัว เปลี่ยนอีเมล แล้วรันทั้งชุด

```sql
BEGIN;
GRANT shiproom_migrate TO CURRENT_USER;
SET LOCAL ROLE shiproom_migrate;
DELETE FROM public.sessions
WHERE user_id IN (SELECT id FROM public.users WHERE lower(email) = lower('someone@example.com'));
RESET ROLE;
REVOKE shiproom_migrate FROM CURRENT_USER;
COMMIT;
```

ผลของ `DELETE` คือจำนวน session ที่ยกเลิก ถ้าได้ 0 แปลว่าอีเมลไม่ตรงหรือไม่มี session เหลือ

ถ้าต้องยกเลิกของทุกคน เช่น คุกกี้รั่วหลายคน ใช้ชุดนี้แทน

```sql
BEGIN;
GRANT shiproom_migrate TO CURRENT_USER;
SET LOCAL ROLE shiproom_migrate;
DELETE FROM public.sessions;
RESET ROLE;
REVOKE shiproom_migrate FROM CURRENT_USER;
COMMIT;
```

ถ้าสงสัยว่าบัญชี Google ถูกยึด การยกเลิก session ไม่พอ เพราะคนที่ยึดล็อกอินใหม่ได้ ต้องกู้บัญชี Google ก่อน

## กู้ข้อมูล

- ข้อมูลสำรองอยู่ที่: [...]
- ขั้นตอน: [...]
- ทดลองกู้ครั้งล่าสุด: [YYYY-MM-DD] ใช้เวลา [...]
