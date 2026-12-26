# Features

| ฟีเจอร์ | รหัส | ช่วง |
|---|---|---|
| [accounts](accounts/README.md) | FR-01 | M1 |
| [board](board/README.md) | FR-02 | M2 |
| [qa](qa/README.md) | FR-03 | M2 |
| [sprints](sprints/README.md) | FR-04 | M2 |
| [agent-mcp](agent-mcp/README.md) | FR-05 | M3 |
| [questions](questions/README.md) | FR-06 | M3 |
| [requests](requests/README.md) | FR-07 | M3 |
| [dashboard](dashboard/README.md) | FR-08 | M4 |
| [operations](operations/README.md) | NFR-06 | M3 |

สเปกย่อยเขียนก่อนเริ่มทำแต่ละตัว ไม่เขียนล่วงหน้าทั้งหมด เพราะสิ่งที่เรียนรู้จากช่วงก่อนจะเปลี่ยนช่วงถัดไป

โครงสร้างมีสองชั้น

```
features/
  <feature>/              ส่วนใหญ่ของระบบ เช่น board
    README.md             ภาพรวม กติการ่วม และรายการสเปก
    001-<spec>/           ความสามารถหนึ่งอย่าง ทำและทดสอบจบในตัว
      spec.md             ทำอะไร และเกณฑ์ว่าเสร็จ
      design.md           ทำอย่างไร (มีเมื่อจำเป็น)
      tasks.md            งานย่อย (มีเมื่อจำเป็น)
```

## เพิ่มฟีเจอร์ใหญ่

```bash
cp -R docs/features/_template docs/features/<feature>
mv docs/features/<feature>/spec-name docs/features/<feature>/001-<spec>
```

แล้วเพิ่มหนึ่งแถวในตารางฟีเจอร์ของ [PRD](../product/PRD.md)

## เพิ่มสเปกในฟีเจอร์เดิม

```bash
cp -R docs/features/_template/spec-name docs/features/board/002-<spec>
```

แล้วเพิ่มหนึ่งแถวใน `README.md` ของฟีเจอร์นั้น

## ลำดับงาน

1. เขียน `spec.md` แล้วเปิด PR ฉบับร่างให้เจ้าของโปรเจกต์ตรวจจนเป็น `Approved` ดู[ระดับความเสี่ยง](../../AGENTS.md#ระดับความเสี่ยง)
2. เขียน `design.md` และ `tasks.md` ถ้างานใหญ่พอ
3. เขียนโค้ดและเทสต์
4. อัปเดตไฟล์กลางเฉพาะส่วนที่กระทบทั้งระบบ
5. เปลี่ยนสถานะเป็น `Done`

สถานะ: `Draft` → `Approved` → `In Progress` → `Done`

## หลักที่ใช้

- งานเล็กมีแค่ `spec.md` ก็พอ
- เลขสเปกนับใหม่ในแต่ละฟีเจอร์ และไม่นำเลขเดิมกลับมาใช้
- ถ้าอยากซอยชั้นที่สาม ให้แยกเป็นฟีเจอร์ใหญ่อีกอัน
- สเปกที่เกี่ยวกับหลายฟีเจอร์อยู่กับฟีเจอร์หลัก แล้วลิงก์จากที่อื่น
- แก้ความสามารถเดิม ให้แก้ `spec.md` เดิมให้ตรงกับระบบปัจจุบัน
