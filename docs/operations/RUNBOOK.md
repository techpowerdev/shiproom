# Runbook

> **เขียนแล้วเฉพาะการยกเลิก session การปิดข้อความลับในประวัติ การตรวจคู่ QA หลังย้อนแอป และการสำรองกับกู้ข้อมูล** ส่วนอื่นเป็นโครงจากต้นแบบ จะเติมในช่วง M4 ก่อนเปิดใช้จริง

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

Token ของ agent และคำเชิญไม่ได้ผูกกับ session ถ้าคนนั้นเป็นเจ้าขององค์กร **หลังชุดลบ session รันสำเร็จแล้ว** ให้ล้างทั้งสองอย่างขององค์กรที่คนนั้นเป็นเจ้าของด้วยชุดนี้

```sql
BEGIN;
GRANT shiproom_migrate TO CURRENT_USER;
SET LOCAL ROLE shiproom_migrate;
DELETE FROM public.agent_tokens
WHERE org_id IN (
  SELECT m.org_id FROM public.memberships m JOIN public.users u ON u.id = m.user_id
  WHERE m.role = 'owner' AND lower(u.email) = lower('someone@example.com')
);
DELETE FROM public.invites
WHERE org_id IN (
  SELECT m.org_id FROM public.memberships m JOIN public.users u ON u.id = m.user_id
  WHERE m.role = 'owner' AND lower(u.email) = lower('someone@example.com')
);
RESET ROLE;
REVOKE shiproom_migrate FROM CURRENT_USER;
COMMIT;
```

ถ้ายกเลิก session ของทุกคน ให้รันชุดลบ session ข้างบนให้สำเร็จก่อน แล้วจึงรันชุดใน[ย้อนเวลาใน Neon](#ย้อนเวลาใน-neon) ซึ่งล้างของทุกองค์กร

จากนั้นให้เจ้าของล็อกอินใหม่ ตรวจรายชื่อสมาชิกและ agent เอาคนหรือ agent ที่ไม่รู้จักออก แล้วออก token ใหม่ให้ agent ที่เหลือ

ถ้าสงสัยว่าบัญชี Google ถูกยึด การยกเลิก session ไม่พอ เพราะคนที่ยึดล็อกอินใหม่ได้ ต้องกู้บัญชี Google ก่อน

## ปิดข้อความลับในประวัติการ์ด

ใช้เมื่อมีคนพิมพ์รหัสผ่าน token หรือข้อมูลส่วนตัวในชื่อการ์ด งานย่อย หรือชื่อสปรินต์ แล้วแก้หรือลบไปแล้ว แต่ยังเห็นได้ในประวัติ

1. **เปลี่ยนรหัสหรือยกเลิก token ที่หลุดก่อน** สมาชิกอาจเห็นไปแล้ว และสำเนาสำรองยังมีข้อความนั้นอีก 30 วัน
2. แก้ชื่อการ์ดหรือลบงานย่อยที่ยังมีข้อความนั้นในหน้าเว็บให้หมด รวมถึงหน้า "การ์ดที่ลบ" ซึ่งต้องกู้คืน แก้ชื่อ แล้วลบใหม่ และชื่อกับเป้าหมายของสปรินต์ เพราะข้อ 3 แก้เฉพาะประวัติ
   - ถ้าเป็นชื่องานสร้าง ระบบคัดลอกชื่อไปเป็นชื่อเริ่มต้นของการ์ด QA ด้วย ให้แก้ชื่อการ์ด QA ทุกใบของงานนั้น รวมถึงใบที่ลบ และเปิดประวัติของทุกใบตรวจหลังทำข้อ 3 ชื่อที่ยาวถูกตัดท้าย ถ้าเหลือข้อความลับแค่บางส่วน ให้รันข้อ 3 ซ้ำด้วยส่วนที่เหลือ
3. เปิด SQL Editor ของ Neon ตรวจว่าเลือกฐานข้อมูลถูกตัว ใส่ข้อความลับทั้งข้อความแทน `ข้อความลับ` ทั้งสองจุด แล้วรันทั้งชุด

```sql
BEGIN;
GRANT shiproom_migrate TO CURRENT_USER;
SET LOCAL ROLE shiproom_migrate;
UPDATE public.events
SET detail = replace(detail::text, 'ข้อความลับ', '[ปิดข้อความ]')::jsonb
WHERE strpos(detail::text, 'ข้อความลับ') > 0;
RESET ROLE;
REVOKE shiproom_migrate FROM CURRENT_USER;
COMMIT;
```

ผลของ `UPDATE` คือจำนวนรายการที่ปิด ใช้กับทุกองค์กร จึงห้ามใส่คำสั้นหรือคำทั่วไป ถ้าข้อความมี `"` หรือ `\` ให้แบ่งเป็นช่วงที่ไม่มีสองตัวนี้แล้วรันทีละช่วงจนครบ และถ้ามี `'` ให้พิมพ์เป็น `''` ผลเป็น 0 แปลว่ายังไม่ได้ปิดอะไร ทำเสร็จแล้วเปิดประวัติของการ์ดนั้นตรวจ และลบคำสั่งนี้ออกจากประวัติของ SQL Editor ถ้ามีเก็บไว้

## ตรวจคู่ QA หลังย้อนแอป

ใช้เมื่อย้อนแอปไปรุ่นก่อนมีคู่ QA แล้วกลับมารุ่นใหม่ รุ่นเก่าไม่รู้จักคู่ จึงอาจปล่อยให้งานสร้างเสร็จทั้งที่ QA ค้าง หรือไม่ล้างติ๊กเมื่องานสร้างออกจากรอตรวจ

1. รอให้รุ่นใหม่ใช้งานได้ แล้วเปิด SQL Editor ของ Neon ตรวจว่าเลือกฐานข้อมูลถูกตัว แล้วรันทั้งชุด คำสั่งนี้อ่านอย่างเดียวและค้นทุกองค์กร

```sql
BEGIN;
GRANT shiproom_migrate TO CURRENT_USER;
SET LOCAL ROLE shiproom_migrate;
SELECT o.name AS org, p.key || '-' || b.number AS build, p.key || '-' || qa.number AS qa,
  b.deleted_at IS NOT NULL AS build_deleted,
  CASE WHEN b.status = 'done' THEN 'เสร็จทั้งที่ QA ค้าง' ELSE 'QA ยังไม่เริ่มตรวจใหม่' END AS problem
FROM public.cards qa
JOIN public.cards b
  ON b.org_id = qa.org_id AND b.project_id = qa.project_id AND b.id = qa.checks_card_id
JOIN public.projects p ON p.org_id = qa.org_id AND p.id = qa.project_id
JOIN public.organizations o ON o.id = qa.org_id
WHERE qa.deleted_at IS NULL AND qa.status <> 'done' AND (
  b.status = 'done'
  OR (qa.status = 'in_progress' AND b.status <> 'review')
  OR EXISTS (
    SELECT 1 FROM public.subtasks s
    JOIN public.events e
      ON e.org_id = s.org_id AND e.project_id = s.project_id AND e.card_id = b.id
    WHERE s.org_id = qa.org_id AND s.project_id = qa.project_id AND s.card_id = qa.id
      AND e.action = 'card_moved' AND e.detail->>'from' = 'review' AND e.at > s.done_at
  )
)
ORDER BY 1, 2;
RESET ROLE;
REVOKE shiproom_migrate FROM CURRENT_USER;
COMMIT;
```

2. ทุกใบในช่อง `build` ให้สมาชิกขององค์กรนั้นทำในหน้าเว็บ: ถ้าเสร็จไปแล้วให้ย้ายกลับไปกำลังทำก่อน จากนั้นย้ายเข้ารอตรวจแล้วย้ายออกหนึ่งรอบ ระบบจะล้างติ๊กและส่งการ์ด QA กลับไปรอทำ ถ้า `build_deleted` เป็นจริงให้กู้คืนก่อน ถ้ากู้คืนไม่ได้แล้วให้ลบการ์ด QA แทน
3. รันคำสั่งเดิมอีกครั้ง ต้องไม่เหลือแถว

## กู้ข้อมูล

ไฟล์สำรองอยู่ใน bucket ของ Cloudflare R2 ใต้ `daily/` ชื่อเป็นเวลา UTC เก็บ 30 วัน คำสั่งนี้กู้ลงฐานข้อมูลเปล่าเท่านั้น ไม่ทับของที่ใช้อยู่

ถ้าเสียหายไม่เกิน 6 ชั่วโมง ให้ลอง[ย้อนเวลาใน Neon](#ย้อนเวลาใน-neon) ก่อน เพราะเร็วกว่าและข้อมูลหายน้อยกว่า

### ย้อนเวลาใน Neon

การย้อนเวลาคืนทั้งฐานข้อมูล รวม session คำเชิญ และ token ของ agent ตามเวลานั้น จึงต้องล้างก่อนเปิดให้ใช้

1. หยุดเว็บใน Render (Suspend) เพื่อไม่ให้มีใครใช้ระหว่างนี้
2. ย้อนเวลาในหน้า Neon
3. เปิด SQL Editor ตรวจว่าเลือกฐานข้อมูลถูกตัว แล้วรันทั้งชุด

   ```sql
   BEGIN;
   GRANT shiproom_migrate TO CURRENT_USER;
   SET LOCAL ROLE shiproom_migrate;
   DELETE FROM public.sessions;
   DELETE FROM public.invites;
   DELETE FROM public.agent_tokens;
   RESET ROLE;
   REVOKE shiproom_migrate FROM CURRENT_USER;
   COMMIT;
   ```

   ถ้าขึ้นว่าไม่มีตาราง `agent_tokens` แปลว่าย้อนไปก่อนมีตารางนี้ และยังไม่มีอะไรถูกล้าง ให้รัน `ROLLBACK;` ตัดบรรทัดนั้นออก แล้วรันใหม่ทั้งชุด ห้ามเปิดเว็บจนกว่าจะรันสำเร็จ

4. ตรวจรายชื่อสมาชิกและ agent แล้วลบซ้ำคนหรือ agent ที่เอาออกไปหลังเวลานั้น โดยเปิดเว็บใน Render อีกครั้ง (Resume) แล้วทำในหน้าเว็บทันที
5. ทุกคนต้องล็อกอินใหม่ คำเชิญที่ค้างอยู่ต้องส่งใหม่ และ agent ทุกตัวต้องออก token ใหม่แล้วต่อใหม่

### กู้จากไฟล์สำรอง

ต้องมีในเครื่อง: repo นี้ที่รัน `npm ci` แล้ว, Docker, [`age`](https://github.com/FiloSottile/age#installation) และไฟล์กุญแจถอดรหัส บน Windows ให้ทำใน WSL

1. เลือกรอบใน [Actions > backup](https://github.com/techpowerdev/shiproom/actions/workflows/backup.yml) ที่เป็นสีเขียว ใช้เฉพาะรอบที่เขียนว่า Scheduled หรือ Manually run บน `develop` ห้ามใช้รอบที่มาจาก pull request แล้วจดชื่อไฟล์และ SHA-256 จาก log และเทียบว่าบรรทัด "กุญแจ" ตรงกับกุญแจสาธารณะของคุณ
2. ดาวน์โหลดไฟล์ชื่อนั้นจาก R2 เบราว์เซอร์อาจบันทึกเป็นชื่อที่ขึ้นต้นด้วย `daily_` ให้ใช้ชื่อตามที่อยู่ในเครื่อง
3. สร้างโปรเจกต์ใหม่ใน Neon แล้วทำข้อ 1 ถึง 3 ของ [ตั้ง staging ครั้งแรก](DEPLOYMENT.md#ตั้ง-staging-ครั้งแรก) และรัน [`setup-backup-role.sql`](../../src/db/setup-backup-role.sql) ใช้รหัสใหม่ทั้งสามบัญชี
4. ใส่ที่อยู่ของ `shiproom_migrate` ใน `.env` ชื่อ `RESTORE_DATABASE_URL` แล้วรัน

   ```bash
   npm run backup:restore -- <ไฟล์ที่ดาวน์โหลด> <SHA-256> <ไฟล์กุญแจ>
   ```

   ต้องเห็น "จำนวนแถวตรงกับตอนสำรอง" ถ้าไม่เห็น ห้ามใช้ฐานข้อมูลนี้ ให้ลบแล้วเริ่มข้อ 3 ใหม่
5. **ก่อนเปิดให้คนใช้:** สิ่งที่ถูกลบหรือเอาออกหลังเวลาของสำเนาจะกลับมา ให้ตรวจรายชื่อสมาชิกและ agent แล้วลบซ้ำ session คำเชิญ และ token ของ agent ที่ออกไว้เดิมใช้ไม่ได้แล้ว ทุกคนต้องล็อกอินใหม่ และ agent ทุกตัวต้องออก token ใหม่
6. เปลี่ยน `DATABASE_URL` และ `MIGRATION_DATABASE_URL` ใน Render และ `BACKUP_DATABASE_URL` ใน GitHub เป็นฐานข้อมูลใหม่ แล้ว deploy ซึ่งจะรัน migration ที่ใหม่กว่าสำเนาให้เอง
7. ลบ `RESTORE_DATABASE_URL` จาก `.env` ถ้าเครื่องดับหรือโปรแกรมถูกบังคับปิดระหว่างกู้ ให้ลบโฟลเดอร์ `shiproom-backup-*` ในโฟลเดอร์ชั่วคราวของเครื่องด้วย เพราะมีข้อมูลที่ถอดรหัสแล้ว

### ซ้อมกู้

ทำข้อ 1 ถึง 4 แล้วแทนข้อ 5 ถึง 7 ด้วยขั้นนี้

1. เพิ่ม `http://localhost:3000/api/v1/auth/google/callback` ใน Authorized redirect URI ของ Google OAuth client
2. ใส่ที่อยู่ของ `shiproom_app` ใน `.env` ชื่อ `DATABASE_URL` พร้อมค่า Google จริง แล้วรัน `npm run dev` ล็อกอินต้องเห็นองค์กรเดิม
3. ลบโปรเจกต์ที่ซ้อมใน Neon ลบไฟล์ที่ดาวน์โหลด เอา redirect URI ของ localhost ออก และล้างค่าใน `.env`
4. บันทึกผลด้านล่าง

| วันที่ | สำเนาของวันที่ | ใช้เวลา | ผล |
|---|---|---|---|
| 2026-12-30 | 2026-12-30 03:32 (`2026-12-29T203241Z`) | คำสั่งกู้ 2 นาที 7 วินาที | ผ่าน จำนวนแถวตรง และล็อกอินเห็นองค์กรกับโปรเจกต์เดิม |

## งานสำรองล้มเหลว

เปิด [Actions > backup](https://github.com/techpowerdev/shiproom/actions/workflows/backup.yml) ดูบรรทัดสุดท้ายของขั้นที่แดง ข้อความบอกแค่ขั้นและรหัส เพราะ log เป็นสาธารณะ

| ข้อความ | ทำอะไร |
|---|---|
| ยังไม่ได้ตั้ง ... | ใส่ค่าใน environment `backup` ตาม [DEPLOYMENT](DEPLOYMENT.md#ตั้งงานสำรองข้อมูล) |
| สำรองข้อมูลไม่สำเร็จ (รหัส 28P01) | รหัสของ `shiproom_backup` ผิด |
| บัญชีสำรองอ่านไม่ครบทุกองค์กร | รัน `ALTER ROLE shiproom_backup BYPASSRLS` ใน SQL Editor ของ Neon |
| ฐานข้อมูลใหม่กว่าเครื่องมือสำรอง | อัปเดต `POSTGRES_IMAGE` และ `POSTGRES_MAJOR` ใน `src/backup/tools.ts` พร้อมรุ่นใน `ci.yml`, `README.md` และ `DEPLOYMENT.md` |
| ส่งไฟล์ขึ้นที่เก็บไม่สำเร็จ | ตรวจ endpoint ชื่อ bucket และรหัสของ R2 |
| ไม่มีรอบใหม่เลย | กด Enable workflow ถ้า GitHub ปิดไว้ แล้วกด Run workflow |

## รหัสของงานสำรองหลุด

- **ฐานข้อมูล:** ทำใน SQL Editor ของ Neon ตามลำดับ
  1. รัน `ALTER ROLE shiproom_backup NOLOGIN;` เพื่อไม่ให้ต่อใหม่ได้
  2. ตัดคนที่ต่อค้างอยู่ โดย restart compute ในหน้า Neon เพราะการเปลี่ยนรหัสไม่ตัดการเชื่อมต่อเดิม
  3. รัน `ALTER ROLE shiproom_backup LOGIN PASSWORD '...';` ด้วยรหัสสุ่มใหม่อย่างน้อย 32 ตัว แล้วแก้ `BACKUP_DATABASE_URL`
- **R2:** ลบ token เดิมในหน้า R2 สร้างใหม่ แล้วแก้ค่าใน environment `backup` ไฟล์ที่ไม่มีรอบใน Actions ตรงกันคือไฟล์แปลกปลอม ห้ามกู้
- **กุญแจถอดรหัส:** สร้างคู่ใหม่แล้วแก้ `BACKUP_AGE_RECIPIENT` คนที่ได้กุญแจเก่าและไฟล์เก่าอ่านข้อมูลได้ จึงต้องเปลี่ยนรหัสของ R2 ด้วย และเก็บกุญแจเก่าไว้อีก 32 วัน
