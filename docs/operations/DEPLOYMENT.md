# Deployment

> **เขียนแล้วเฉพาะ staging** ส่วน production และ rollback จะเติมในช่วง M4 ก่อนเปิดใช้จริง

> คำแนะนำ: เขียนให้คนที่ไม่เคย deploy ทำตามได้ และระบุคำสั่งจริง

## สภาพแวดล้อม

| ชื่อ | URL | Deploy จาก | ใครอนุมัติ |
|---|---|---|---|
| Staging | https://shiproom-staging.onrender.com | `develop` | อัตโนมัติ |
| Production | [...] | `main` | [...] |

ค่าที่ต้องตั้งดูจาก `.env.example` และเก็บค่าจริงใน Environment ของ Render เท่านั้น

## ตั้ง staging ครั้งแรก

ทำโดยเจ้าของโปรเจกต์ เพราะต้องใช้บัญชีและรหัสผ่าน ห้ามส่งรหัสหรือ connection string ในแชต

1. **Neon:** สร้างโปรเจกต์ใหม่ region Singapore เลือก Postgres 17 แล้วเปิด SQL Editor
2. คัดลอก [`setup-roles.sql`](../../src/db/setup-roles.sql) ไปวาง เปลี่ยน `CHANGE_ME_MIGRATE` และ `CHANGE_ME_APP` เป็นรหัสสุ่มคนละชุด ยาวอย่างน้อย 32 ตัว ใช้แค่ตัวอักษรอังกฤษกับตัวเลข เพราะอักขระพิเศษทำให้ที่อยู่ในข้อ 3 อ่านผิด แล้วกด Run
3. เตรียมที่อยู่ฐานข้อมูลสำหรับบัญชี `shiproom_migrate`
   - กดปุ่ม **Connect** ในหน้าโปรเจกต์ของ Neon แล้วปิด **Connection pooling** ที่อยู่ที่ได้ต้องไม่มีคำว่า `-pooler`
   - คัดลอกมา แล้วเปลี่ยนเฉพาะชื่อผู้ใช้กับรหัสที่อยู่ระหว่าง `//` กับ `@` ส่วนอื่นคงเดิม

   ```
   ที่ Neon ให้มา   postgresql://neondb_owner:abc123@ep-example-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   แก้แล้วเป็น     postgresql://shiproom_migrate:รหัสที่ใส่แทน_CHANGE_ME_MIGRATE@ep-example-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```
4. **Render:** New > Blueprint เลือก repo นี้และกิ่ง `develop` Render จะอ่าน [`render.yaml`](../../render.yaml)
5. ใส่ `MIGRATION_DATABASE_URL` เป็นที่อยู่ที่แก้แล้วจากข้อ 3, `DATABASE_URL` เป็นที่อยู่เดียวกันแต่ใช้ชื่อ `shiproom_app` กับรหัสที่ใส่แทน `CHANGE_ME_APP` และ `APP_URL` เป็นที่อยู่ `https://...onrender.com` ของบริการ ถ้าที่อยู่จริงต่างจากที่ใส่ ให้แก้ใน Environment แล้ว deploy ใหม่
6. **Google:** ทำตามหัวข้อ [ตั้งค่าล็อกอินด้วย Google](#ตั้งค่าล็อกอินด้วย-google) ก่อน เพราะเซิร์ฟเวอร์ไม่เริ่มถ้ายังไม่มีค่า
7. เปิด `<APP_URL>/healthz` ต้องเห็น `{"status":"ok"}`

เซิร์ฟเวอร์ไม่ยอมเริ่มถ้า `DATABASE_URL` เป็นบัญชีที่ข้าม RLS ได้หรือเป็นเจ้าของตาราง ถ้าบริการสร้างไว้ก่อนมีตัวแปรนี้ ต้องเพิ่มเองใน Environment เพราะ Render ไม่ถามซ้ำ

### ตั้งค่าล็อกอินด้วย Google

1. เปิด [Google Cloud Console](https://console.cloud.google.com/) สร้างโปรเจกต์ แล้วตั้งหน้าขอความยินยอม (Google Auth Platform) เป็นแบบ External ขอแค่ `openid`, `email` และ `profile` ระหว่างที่ยังเป็นสถานะ Testing ให้เพิ่มอีเมลที่จะใช้ลองเป็น test user
2. สร้าง OAuth client ชนิด Web application ใส่ Authorized redirect URI เป็น `<APP_URL>/api/v1/auth/google/callback` ให้ตรงทุกตัวอักษร
3. ใน Environment ของ Render ใส่ `GOOGLE_CLIENT_ID` และ `GOOGLE_CLIENT_SECRET` จากข้อ 2 และ `ALLOWED_OWNER_EMAILS` เป็นอีเมลที่สร้างองค์กรได้ คั่นด้วยจุลภาค

`CLIENT_IP_HEADER` มากับ `render.yaml` ห้ามเปลี่ยนเป็น `X-Forwarded-For` เพราะผู้เรียกใส่ค่าเองได้ ถ้าย้ายผู้ให้บริการหรือเปลี่ยน proxy ต้องหาค่าใหม่ ไม่อย่างนั้นการจำกัดความถี่จะถูกเลี่ยงได้

**Migration บน staging:** รันท้ายขั้น build ถ้าไม่ผ่าน Render จะไม่ deploy และรุ่นเดิมทำงานต่อ รุ่นเดิมจึงต้องใช้กับโครงใหม่ได้เสมอ ตามกติกาเพิ่มก่อนลบทีหลัง

## ตั้งงานสำรองข้อมูล

ทำโดยเจ้าของโปรเจกต์ ครั้งเดียวต่อฐานข้อมูล งานนี้รันทุกคืนราว 02:17 ตามเวลาไทย

**ก่อนรวม PR ที่เพิ่ม `backup.yml`**

1. **GitHub:** เปิด [Settings > Environments](https://github.com/techpowerdev/shiproom/settings/environments) สร้างชื่อ `backup` เลือก Deployment branches and tags เป็น **Selected branches and tags** แล้วเพิ่ม `develop` อย่างเดียว ไม่ตั้ง required reviewers เพราะงานจะค้างรอทุกคืน

**หลังรวมแล้ว**

2. **กุญแจ:** ติดตั้ง [`age`](https://github.com/FiloSottile/age#installation) ในเครื่องของคุณ แล้วรัน `age-keygen -o shiproom-backup.key` เก็บไฟล์นี้สองที่ เช่น ที่เก็บรหัสผ่านและสื่อที่แยกจากเครื่อง ถ้าหาย สำเนาทั้งหมดเปิดไม่ได้ ห้ามส่งในแชตหรือใส่ใน GitHub ส่วนบรรทัด `Public key: age1...` ใช้ในข้อ 5
3. **Neon:** เปิด SQL Editor ของฐานข้อมูลที่ใช้อยู่ รัน `SHOW server_version;` ถ้าได้รุ่นใหม่กว่า 17 ให้หยุดและอัปเดตเครื่องมือก่อน ตาม [RUNBOOK](RUNBOOK.md#งานสำรองล้มเหลว) แล้วคัดลอก [`setup-backup-role.sql`](../../src/db/setup-backup-role.sql) ไปวาง เปลี่ยน `CHANGE_ME_BACKUP` ในบรรทัด `v_password` เป็นรหัสสุ่มอย่างน้อย 32 ตัว ใช้แค่ตัวอักษรอังกฤษกับตัวเลข แล้วกด Run
4. **Cloudflare R2:** เปิดยืนยันตัวตนสองชั้นให้บัญชีก่อน แล้วสมัคร R2
   - สร้าง bucket ใหม่ที่ใช้กับงานนี้อย่างเดียว เลือก Location เป็น Asia-Pacific และไม่เปิด public access
   - ใน Settings ของ bucket เพิ่ม **Bucket lock rule** 30 วัน และ **Object lifecycle rule** ให้ลบเมื่อครบ 31 วัน ทั้งสองข้อไม่ใส่ prefix
   - สร้าง API token สิทธิ์ **Object Read & Write** เฉพาะ bucket นี้ ห้ามใช้ชนิด Admin
   - ตั้งการแจ้งเตือนการใช้งานของ R2
5. **GitHub:** ใน environment `backup` ใส่ค่าต่อไปนี้

   | ชนิด | ชื่อ | ค่า |
   |---|---|---|
   | Secret | `BACKUP_DATABASE_URL` | ที่อยู่แบบไม่มี `-pooler` ใช้ชื่อ `shiproom_backup` กับรหัสจากข้อ 3 |
   | Secret | `BACKUP_S3_ENDPOINT` | `https://<รหัสบัญชี>.r2.cloudflarestorage.com` |
   | Secret | `BACKUP_S3_ACCESS_KEY_ID` | จากข้อ 4 |
   | Secret | `BACKUP_S3_SECRET_ACCESS_KEY` | จากข้อ 4 |
   | Variable | `BACKUP_S3_BUCKET` | ชื่อ bucket |
   | Variable | `BACKUP_AGE_RECIPIENT` | กุญแจสาธารณะ `age1...` จากข้อ 2 |

   ช่อง Variable แสดงใน log สาธารณะ ห้ามใส่ค่าที่ขึ้นต้นด้วย `AGE-SECRET-KEY-` ถ้าใส่ผิดไปแล้ว ให้ถือว่ากุญแจหลุด ลบ log ของรอบนั้นและสร้างกุญแจคู่ใหม่ทันที
6. เปิด [Actions > backup](https://github.com/techpowerdev/shiproom/actions/workflows/backup.yml) กด Run workflow บน `develop` ต้องเป็นสีเขียวและมีไฟล์ใหม่ใน bucket
7. ซ้อมกู้ตาม [RUNBOOK](RUNBOOK.md#ซ้อมกู้)

ห้ามลดอายุ log ของ Actions ต่ำกว่า 32 วัน เพราะการกู้ต้องใช้ SHA-256 จาก log

GitHub ส่งอีเมลเมื่อรอบอัตโนมัติล้มเหลวถึงคนที่แก้เวลาใน `backup.yml` ล่าสุด ถ้าคนอื่นแก้บรรทัดนั้น อีเมลจะไปหาคนนั้นแทน

## กิ่งและรุ่น

- `develop` คือที่รวมงาน ทุกงานเข้าด้วย PR แบบ squash
- `main` คือรุ่นที่ปล่อยแล้ว รับเฉพาะ PR จาก `develop` และ `hotfix/*`
- ปล่อยรุ่น: รวม `develop` เข้า `main` ด้วย merge commit แล้วติดแท็กรุ่น ห้าม squash
- แก้ด่วน: แตก `hotfix/<ชื่อ>` จาก `main` แล้วนำกลับเข้า `develop` ทันที

## ก่อน deploy

- [ ] ผ่านเกณฑ์ปล่อยงานใน [TEST-PLAN](../delivery/TEST-PLAN.md)
- [ ] ตรวจ migration และสำรองข้อมูลแล้ว
- [ ] ตั้งค่าตัวแปรใหม่ครบ

## ขั้นตอน

```bash
[DEPLOY_COMMAND]
```

## หลัง deploy

- [ ] [ที่อยู่ตรวจสุขภาพระบบ] ตอบปกติ
- [ ] ลองเส้นทางหลักหนึ่งรอบ
- [ ] ดูอัตราข้อผิดพลาด [กี่นาที]

## Rollback

ย้อนเมื่อ: [เกณฑ์]

```bash
[ROLLBACK_COMMAND]
```

ถ้ามี migration: [วิธีจัดการ]
