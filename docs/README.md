# สารบัญเอกสาร

สถานะ: อนุมัติแล้วเฉพาะ `accounts/001`, `accounts/002`, `board/001`, `board/002`, `board/003`, `agent-mcp/001`, `sprints/001`, `qa/001` และช่วง M0 ส่วนอื่นเป็น Draft ข้อที่ยังไม่สรุปเขียนกำกับว่า **ข้อเสนอ รอเจ้าของโปรเจกต์ยืนยัน** ส่วนที่ตัดสินใจแล้วรวมไว้ใน [PRD ข้อ 9](product/PRD.md#9-คำถามที่ตัดสินใจแล้ว)

## Product
- [PRD](product/PRD.md): เป้าหมาย ขอบเขต และตารางฟีเจอร์
- [User Flows](product/USER-FLOWS.md): เส้นทางผู้ใช้และกรณีผิดพลาด
- [Functional Spec](product/FUNCTIONAL-SPEC.md): กติการ่วม สถานะ และสิทธิ์
- [Glossary](product/GLOSSARY.md): คำศัพท์และชื่อในโค้ด

## Architecture
- [Architecture](architecture/ARCHITECTURE.md): ภาพรวมระบบ
- [Database Schema](architecture/DATABASE-SCHEMA.md): ตารางและความสัมพันธ์
- [API Spec](architecture/API-SPEC.md): มาตรฐาน API
- [Security](architecture/SECURITY.md): ความเสี่ยงและการป้องกัน
- ADR: [0001 Tech stack](architecture/adr/0001-tech-stack.md), [0002 แยกข้อมูลองค์กร](architecture/adr/0002-tenant-isolation.md), [0003 ต่อ agent ของตัวเอง](architecture/adr/0003-bring-your-own-agent.md), [0004 ที่รันระบบ](architecture/adr/0004-hosting.md)

## Design
- [UI Wireframes](design/UI-WIREFRAMES.md): โครงหน้าจอ
- [Design System](design/DESIGN-SYSTEM.md): สี ฟอนต์ และ component

## Features
- [วิธีใช้และรายการฟีเจอร์](features/README.md)

## Delivery
- [Implementation Plan](delivery/IMPLEMENTATION-PLAN.md): ลำดับงาน
- [Test Plan](delivery/TEST-PLAN.md): แผนทดสอบ
- [Changelog](delivery/CHANGELOG.md): มีอะไรใหม่

## Operations (ยังไม่เขียน จะทำในช่วง M4)
- [Deployment](operations/DEPLOYMENT.md): deploy และ rollback
- [Runbook](operations/RUNBOOK.md): แก้ปัญหาและกู้ข้อมูล

## กติกาของเอกสาร

- **เรื่องหนึ่งอยู่ที่เดียว** ที่อื่นใช้ลิงก์ ไม่คัดลอก
- **ไฟล์กลางเก็บภาพรวมและกติการ่วม** รายละเอียดของฟีเจอร์อยู่ใน `features/`
- **เอกสารต้องตรงกับระบบปัจจุบัน** แก้ของเดิมได้เลย เพราะ Git เก็บประวัติให้แล้ว
- **เหตุผลของการตัดสินใจใหญ่** เก็บใน ADR
- **ไฟล์ยาวเกินราว 400 บรรทัด** ให้แยกตามฟีเจอร์

## รหัสอ้างอิง

| รหัส | คืออะไร | อยู่ที่ |
|---|---|---|
| `FR-01` | ฟีเจอร์หรือความต้องการหลัก | PRD |
| `NFR-01` | ข้อกำหนดด้านคุณภาพ | PRD |
| `BR-01` | กติกาธุรกิจที่ใช้ร่วมกัน | Functional Spec |
| `UF-01` | เส้นทางผู้ใช้ | User Flows |
| `AC-1` | เกณฑ์ยอมรับ นับใหม่ในแต่ละสเปก | `spec.md` |
| `ADR-0001` | การตัดสินใจ | `architecture/adr/` |

อ้าง AC จากไฟล์อื่นด้วยที่อยู่สเปก เช่น `board/001 AC-1` และห้ามนำรหัสที่ยกเลิกแล้วกลับมาใช้
