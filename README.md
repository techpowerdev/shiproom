<!-- TEMPLATE:START ลบตั้งแต่บรรทัดนี้ถึง TEMPLATE:END เมื่อเริ่มโปรเจกต์แล้ว -->
# Project Starter

ชุดเอกสารตั้งต้นสำหรับเริ่มโปรเจกต์ซอฟต์แวร์แบบเขียนสเปกก่อนเขียนโค้ด ใช้ได้กับทุก stack และออกแบบให้คนกับ AI อ่านชุดเดียวกัน

## เริ่มโปรเจกต์ใหม่

**ทาง GitHub:** กด **Use this template → Create a new repository** จะได้ repo ใหม่ที่ไม่มีประวัติของ template ติดไป

**ทางเครื่องตัวเอง:**

```bash
git clone https://github.com/techpowerdev/project-starter.git my-project
cd my-project
rm -rf .git
git init -b main
git add . && git commit -m "Start from project-starter"
```

จากนั้น

1. ค้นหา `[` ในทุกไฟล์ แล้วแทนที่ช่องว่าง เช่น `[PROJECT_NAME]` ด้วยข้อมูลจริง
2. ลบบรรทัด `> คำแนะนำ:` ในแต่ละไฟล์เมื่อเขียนเนื้อหาจริงแล้ว
3. ลบไฟล์ที่ไม่ใช้ ตามตาราง "เลือกไฟล์ตามขนาดโปรเจกต์"
4. ลบส่วนนี้ของ README ตั้งแต่ `TEMPLATE:START` ถึง `TEMPLATE:END`

## ลำดับการทำเอกสาร

| ขั้น | ไฟล์ | ผ่านเมื่อ |
|---|---|---|
| 1 | [PRD](docs/product/PRD.md) | รู้ว่าทำให้ใคร แก้ปัญหาอะไร และไม่ทำอะไร |
| 2 | [User Flows](docs/product/USER-FLOWS.md), [Functional Spec](docs/product/FUNCTIONAL-SPEC.md) | เส้นทางหลัก สถานะ และสิทธิ์ครบ |
| 3 | [Wireframes](docs/design/UI-WIREFRAMES.md) | ทุก flow มีหน้าจอรองรับ |
| 4 | [Architecture](docs/architecture/ARCHITECTURE.md), [ADR](docs/architecture/adr/), [Database](docs/architecture/DATABASE-SCHEMA.md), [API](docs/architecture/API-SPEC.md), [Security](docs/architecture/SECURITY.md) | เลือก stack แล้ว และมีเหตุผลบันทึกไว้ |
| 5 | [Design System](docs/design/DESIGN-SYSTEM.md) | มีสี ฟอนต์ ระยะห่าง และสถานะของ component |
| 6 | [Implementation Plan](docs/delivery/IMPLEMENTATION-PLAN.md), [Test Plan](docs/delivery/TEST-PLAN.md) | รู้ว่าทำอะไรก่อนหลัง และทดสอบอย่างไร |
| 7 | [AGENTS.md](AGENTS.md), [.env.example](.env.example) | คำสั่ง build, test, lint เป็นของจริง |
| 8 | [สเปกของฟีเจอร์แรก](docs/features/) | ตรวจ `spec.md` แล้ว จึงเริ่มเขียนโค้ด |

## เลือกไฟล์ตามขนาดโปรเจกต์

| โปรเจกต์ | เก็บไว้ |
|---|---|
| เล็ก | `README`, `AGENTS`, `CLAUDE`, `PRD`, `ARCHITECTURE`, `docs/features/` |
| ไม่มีหน้าจอ | ทั้งหมด ยกเว้น `docs/design/` |
| ไม่มีฐานข้อมูลหรือ API | ทั้งหมด ยกเว้นไฟล์ของส่วนที่ไม่มี |
| ยังไม่เปิดใช้จริง | ปล่อย `docs/operations/` ไว้ก่อน ค่อยเขียนตอนใกล้เปิด |

ลบไฟล์ไหนแล้ว ให้ลบลิงก์ใน [docs/README.md](docs/README.md) ด้วย

<!-- TEMPLATE:END -->

# [PROJECT_NAME]

[อธิบายหนึ่งถึงสองประโยค: ทำอะไร ให้ใคร]

## เริ่มใช้งาน

ต้องมี: [เช่น runtime และเวอร์ชัน, ฐานข้อมูล]

```bash
cp .env.example .env   # แล้วเติมค่าจริง
[INSTALL_COMMAND]
[DEV_COMMAND]
```

เปิดที่ [LOCAL_URL]

## คำสั่งที่ใช้บ่อย

| ทำอะไร | คำสั่ง |
|---|---|
| ทดสอบ | `[TEST_COMMAND]` |
| ตรวจรูปแบบโค้ด | `[LINT_COMMAND]` |
| Build | `[BUILD_COMMAND]` |

## เอกสาร

- [สารบัญเอกสารทั้งหมด](docs/README.md)
- [กติกาสำหรับ AI](AGENTS.md)
