# ShipRoom

บอร์ดสปรินต์ที่คนกับ AI agent ใช้ร่วมกัน agent ทำเฉพาะงานในสปรินต์ที่กำลังรัน และงานสร้างเสร็จได้เมื่อ QA ผ่าน

**สถานะ:** กำลังตั้งโครง (M0) เปิดได้แค่หน้าเปล่า

## เริ่มอ่านตรงไหน

1. [PRD](docs/product/PRD.md): ทำอะไร ให้ใคร และ[เรื่องที่ตัดสินใจแล้ว](docs/product/PRD.md#9-คำถามที่ตัดสินใจแล้ว)
2. [Functional Spec](docs/product/FUNCTIONAL-SPEC.md): สิทธิ์ สถานะ และกติกา 21 ข้อ
3. [UI Wireframes](docs/design/UI-WIREFRAMES.md): หน้าจอหลักพร้อมภาพ
4. [Implementation Plan](docs/delivery/IMPLEMENTATION-PLAN.md): ลำดับงาน 5 ช่วง
5. [สเปกแรกที่จะทำ](docs/features/accounts/001-sign-in-and-org/spec.md)

ทั้งหมดอยู่ใน[สารบัญเอกสาร](docs/README.md) ส่วนกติกาสำหรับ AI อยู่ใน [AGENTS.md](AGENTS.md)

## เริ่มใช้งาน

ต้องมี Node ตาม `.nvmrc` และ Postgres 16 ขึ้นไปในเครื่อง ถ้าใช้ Docker:

```bash
docker run -d --name shiproom-db -e POSTGRES_PASSWORD=test -p 5432:5432 postgres:17
```

แล้วรัน

```bash
npm ci
cp .env.example .env
npm run db:local   # สร้างฐานข้อมูล แล้วคัดลอกค่าที่แสดงไปใส่ใน .env
                   # เติม GOOGLE_CLIENT_ID และ GOOGLE_CLIENT_SECRET ใน .env ด้วย
npm run dev        # เปิด http://localhost:3000
```

ถ้าบัญชีผู้ดูแล Postgres ไม่ใช่ `postgres` กับรหัส `test` ให้แก้ `LOCAL_ADMIN_DATABASE_URL` ใน `.env` ก่อน ส่วน `npm test` และ `npm run test:e2e` ลบและสร้างฐานข้อมูลที่ชื่อขึ้นต้นด้วย `shiproom_test` ใหม่ทุกครั้ง

เทสต์ใน `tests/backup` ต้องมี Docker, [`age`](https://github.com/FiloSottile/age) และ `aws` CLI ถ้าไม่มีจะถูกข้ามในเครื่อง แต่ CI รันเสมอ

คำสั่งทั้งหมดอยู่ใน [AGENTS.md](AGENTS.md#คำสั่ง)
