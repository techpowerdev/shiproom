# Database Schema

> คำแนะนำ: เมื่อมีโค้ดแล้ว migration คือของจริง ไฟล์นี้เก็บภาพรวมและเหตุผลที่อ่านจาก migration ไม่ได้

## 1. ความสัมพันธ์

```mermaid
erDiagram
  USERS ||--o{ PROJECTS : owns
  USERS {
    uuid id PK
    text email UK
    timestamp created_at
  }
  PROJECTS {
    uuid id PK
    uuid owner_id FK
    text name
    timestamp created_at
  }
```

## 2. ตาราง

### `projects`

[เก็บอะไร]

| คอลัมน์ | ชนิด | ว่างได้ | หมายเหตุ |
|---|---|---|---|
| `id` | uuid | ไม่ | primary key |
| `owner_id` | uuid | ไม่ | อ้างถึง `users.id` |
| `name` | text | ไม่ | [ความยาวสูงสุด] |

**Index:** `(owner_id, created_at)` ใช้แสดงรายการโปรเจกต์ของผู้ใช้

```sql
CREATE TABLE users (
  id UUID PRIMARY KEY,
  email VARCHAR(320) NOT NULL UNIQUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE projects (
  id UUID PRIMARY KEY,
  owner_id UUID NOT NULL REFERENCES users (id),
  name VARCHAR(200) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_projects_owner_created ON projects (owner_id, created_at);
```

## 3. ข้อตกลง

- **การตั้งชื่อ:** ตารางเป็นพหูพจน์ ใช้ `snake_case`
- **เวลา:** [เก็บเป็น UTC]
- **การแยกข้อมูลลูกค้า:** [เช่น ทุกตารางมี `workspace_id` และตรวจทุก query]

## 4. Migration

- ไฟล์ที่ใช้งานไปแล้วห้ามแก้ ให้สร้างใหม่
- เปลี่ยนแบบไม่กระทบของเดิม: เพิ่มของใหม่ ย้ายข้อมูล แล้วค่อยลบของเก่าในรอบถัดไป
- ทุก migration ต้องบอกวิธีย้อนกลับ หรือบอกว่าย้อนไม่ได้

## 5. การลบและการเก็บข้อมูล

| ข้อมูล | เก็บนานเท่าไร | ลบอย่างไร |
|---|---|---|
| [...] | [...] | [...] |
