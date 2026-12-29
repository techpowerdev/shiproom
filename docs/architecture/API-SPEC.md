# API Spec

> **ข้อเสนอ รอเจ้าของโปรเจกต์ยืนยัน** input และ output ของแต่ละตัวอยู่ใน `design.md` ของสเปก

หน้าเว็บและ agent ใช้กติกาชุดเดียวกันในโค้ด จึงไม่มีฝั่งใดหลวมกว่าอีกฝั่ง v1 ยังไม่เปิด API ให้บุคคลภายนอก

## 1. มาตรฐาน

- **ที่อยู่หลัก:** `/api/v1` บนโดเมนเดียวกับหน้าเว็บ
- **รูปแบบข้อมูล:** JSON, UTF-8, เวลาเป็น ISO 8601
- **ยืนยันตัวตน:** เว็บใช้คุกกี้ล็อกอิน, MCP ใช้ `Authorization: Bearer <agent token>`
- **แบ่งหน้า:** `?cursor=...` ตอบกลับพร้อม `next_cursor` ใช้กับประวัติ การ์ดที่เสร็จแล้ว และการ์ดที่ลบ จำนวนต่อหน้าคงที่และไม่รับ `limit` คือประวัติ 20 รายการ และการ์ด 50 ใบ
- **จำกัดความถี่:** 300 ครั้งต่อนาทีต่อผู้ใช้, 120 ครั้งต่อนาทีต่อ agent, 1,000 ครั้งต่อนาทีต่อองค์กร และ เส้นทางล็อกอินด้วย Google 20 ครั้งต่อนาทีต่อ IP คำขอที่ session ใช้ไม่ได้ 60 ครั้งต่อนาทีต่อ IP และคำขอ `/mcp` ที่ token ใช้ไม่ได้ 60 ครั้งต่อนาทีต่อ IP (เกินแล้วทุกคำขอ `/mcp` จาก IP นั้นต้องรอ) เกินแล้วตอบ `429` พร้อม `Retry-After`
- **กันคำสั่งซ้ำ:** คำสั่งที่สร้างข้อมูลรับ `Idempotency-Key` ผลเดิมเก็บไว้ 24 ชั่วโมง (การสร้างองค์กรและการ์ดจำไว้ตลอดอายุของสิ่งนั้น การเพิ่มงานย่อยจำไว้ตลอดอายุของการ์ด การสร้างสปรินต์จำไว้จนกว่าสปรินต์ถูกลบ ส่วนการสร้างโปรเจกต์ไม่ใช้คีย์ เพราะรหัสโปรเจกต์ไม่ซ้ำอยู่แล้ว และการเพิ่ม agent ไม่ใช้คีย์ เพราะคืน token ซ้ำไม่ได้) ส่วนการติ๊กระบุค่าปลายทาง (`done: true`) ส่งซ้ำได้โดยไม่เปลี่ยนผล เครื่องมือ MCP ที่สร้างข้อมูล (`add_subtasks`, `ask_question`, `fail_qa`, `plan_request`) รับ `request_key` แบบเดียวกัน และ `next_action` ที่ส่งซ้ำได้การ์ดที่ทำค้างใบเดิม (BR-14)
- **เปลี่ยนเวอร์ชัน:** หน้าเว็บมากับเซิร์ฟเวอร์ จึงเปลี่ยนพร้อมกันได้ ส่วนเครื่องมือ MCP เพิ่มได้ แต่ห้ามเปลี่ยนชื่อหรือลบโดยไม่แจ้งผู้ใช้ล่วงหน้า 30 วัน

## 2. ข้อผิดพลาด

```json
{
  "error": {
    "code": "RULE_REJECTED",
    "message": "CAFE-7 ยังเสร็จไม่ได้ ต้องให้การ์ด QA CAFE-8 ผ่านก่อน",
    "details": [{ "reason": "qa_not_passed", "rule": "BR-03", "card": "CAFE-7", "qa_card": "CAFE-8" }],
    "request_id": "req_123"
  }
}
```

| HTTP | code | ความหมาย |
|---|---|---|
| 400 | `VALIDATION_FAILED` | ข้อมูลไม่ถูกต้อง |
| 401 | `UNAUTHENTICATED` | ยังไม่ได้ยืนยันตัวตน |
| 403 | `FORBIDDEN` | ยืนยันตัวตนแล้ว แต่ไม่มีสิทธิ์ทำสิ่งนี้ หรือคำขอมาจากเว็บอื่น (ข้อมูลขององค์กรอื่นใช้ `404`) |
| 404 | `NOT_FOUND` | ไม่พบ หรือเป็นขององค์กรอื่น ตอบเหมือนกันเสมอ ถ้าเข้าถึงโปรเจกต์ได้แต่ไม่พบสิ่งข้างใน `details` มี `reason` เป็น `card_not_found`, `subtask_not_found` หรือ `sprint_not_found` |
| 409 | `CONFLICT` | ข้อมูลถูกแก้ไปแล้ว `Idempotency-Key` เดิมมากับข้อมูลที่ต่างไป หรือสถานะตอนนี้ทำไม่ได้ (บอกเหตุผลใน `details`) |
| 422 | `RULE_REJECTED` | ผิดกติกา `details` มี `reason` และ `card` ของทุกใบที่ผิด (การปฏิเสธของสปรินต์ไม่มี `card`) และ `rule` เมื่อตรงกับ BR ส่วน `qa_card` มีเฉพาะ `qa_not_passed` |
| 429 | `RATE_LIMITED` | เรียกถี่เกินไป |
| 500 | `INTERNAL` | ระบบผิดพลาด |
| 503 | `BUSY` | รอคำสั่งอื่นนานเกินไป ไม่มีอะไรเปลี่ยน ส่งใหม่ได้ตาม `Retry-After` |

ใน MCP ข้อผิดพลาดเดียวกันคืนเป็นผลของเครื่องมือที่มี `isError` พร้อมข้อความเดียวกัน เพื่อให้ agent อ่านแล้วรู้ว่าต้องทำอะไรต่อ

## 3. รายการ endpoint

`:org` และ `:project` เป็น id

| Method | Path | ทำอะไร | สิทธิ์ | สเปก |
|---|---|---|---|---|
| GET | `/api/v1/auth/google` | เริ่มล็อกอิน | ทุกคน | `accounts/001` |
| GET | `/api/v1/auth/google/callback` | รับผลล็อกอิน | ทุกคน | `accounts/001` |
| POST | `/api/v1/auth/sign-out` | ออกจากระบบ | ล็อกอินแล้ว | `accounts/001` |
| GET | `/api/v1/me` | ข้อมูลตัวเองและองค์กรที่อยู่ | ล็อกอินแล้ว | `accounts/001` |
| POST | `/api/v1/orgs` | สร้างองค์กร | อีเมลที่อนุญาต | `accounts/001` |
| GET | `/api/v1/orgs/:org` | ชื่อองค์กร บทบาทของตัวเอง และรายการโปรเจกต์ | สมาชิก | `accounts/001`, `board/001` |
| GET | `/api/v1/orgs/:org/members` | รายชื่อสมาชิก | สมาชิก | `accounts/002` |
| DELETE | `/api/v1/orgs/:org/members/:user` | เอาสมาชิกออก หรือออกเอง การ์ดที่ถืออยู่จะไม่มีผู้รับผิดชอบ | เจ้าของ หรือตัวเอง | `accounts/002`, `board/002` |
| GET | `/api/v1/orgs/:org/invites` | คำเชิญที่รออยู่ | เจ้าของ | `accounts/002` |
| POST | `/api/v1/orgs/:org/invites` | สร้างลิงก์เชิญ คืนลิงก์ครั้งเดียว | เจ้าของ | `accounts/002` |
| DELETE | `/api/v1/orgs/:org/invites/:invite` | ยกเลิกคำเชิญ | เจ้าของ | `accounts/002` |
| POST | `/api/v1/invites/read` | ดูคำเชิญก่อนเข้าร่วม | ล็อกอินแล้ว | `accounts/002` |
| POST | `/api/v1/invites/accept` | รับคำเชิญ | ล็อกอินแล้ว | `accounts/002` |
| POST | `/api/v1/orgs/:org/projects` | สร้างโปรเจกต์ | เจ้าของ | `board/001` |
| GET | `/api/v1/orgs/:org/projects/:project` | อ่านบอร์ด: วันนี้ตามเขตเวลาขององค์กร สปรินต์ที่กำลังรันพร้อมจำนวนการ์ดทั้งหมดและที่เสร็จ (`sprint` เป็น `null` ถ้าไม่มี) การ์ดของสปรินต์นั้นที่ยังไม่เสร็จทุกใบและที่เสร็จล่าสุด 50 ใบ ชื่อสมาชิก และสปรินต์ที่ยังไม่จบ | สมาชิก | `board/001`, `board/002`, `sprints/001`, `qa/001` |
| GET | `/api/v1/orgs/:org/projects/:project/cards` | การ์ดที่เสร็จ (`status=done`) หรือที่ลบและยังกู้คืนได้ (`deleted=true`) แบ่งหน้าด้วย `cursor` ใบที่เสร็จกรองด้วย `sprint` ได้ เป็นรหัสสปรินต์หรือ `none` คือ Backlog | สมาชิก | `board/002`, `sprints/001`, `qa/001` |
| GET | `/api/v1/orgs/:org/projects/:project/backlog` | สปรินต์ที่ยังไม่จบ การ์ดที่ยังไม่เสร็จทุกใบพร้อมที่อยู่ จำนวนที่เสร็จของแต่ละส่วน และวันนี้ตามเขตเวลาขององค์กร | สมาชิก | `sprints/001`, `qa/001` |
| GET | `/api/v1/orgs/:org/projects/:project/cards/:no` | การ์ดหนึ่งใบพร้อมรายละเอียด งานย่อย และสปรินต์ที่อยู่ | สมาชิก | `board/002`, `sprints/001`, `qa/001` |
| GET | `/api/v1/orgs/:org/projects/:project/cards/:no/events` | ประวัติของการ์ดที่ยังไม่ถูกลบ จากใหม่ไปเก่า แบ่งหน้าด้วย `cursor` | สมาชิก | `board/003` |
| POST | `/api/v1/orgs/:org/projects/:project/actions/:name` | ทำหนึ่งคำสั่ง แต่ละคำสั่งลงทะเบียนเป็น path ของตัวเอง | ตามคำสั่ง | ตามตารางล่าง |
| GET | `/api/v1/orgs/:org/projects/:project/live` | อัปเดตสด (SSE) | สมาชิก | `board/004` |
| GET | `/api/v1/orgs/:org/dashboard` | ภาพรวมทุกโปรเจกต์ | สมาชิก | `dashboard/001` |
| GET | `/api/v1/orgs/:org/projects/:project/agents` | agent ที่ใช้อยู่ พร้อมวันหมดอายุของ token และเวลาที่ใช้ล่าสุด | สมาชิก | `agent-mcp/001` |
| POST | `/api/v1/orgs/:org/projects/:project/agents` | เพิ่ม agent คืน token ครั้งเดียว | เจ้าของ | `agent-mcp/001` |
| POST | `/api/v1/orgs/:org/projects/:project/agents/:agent/token` | ออก token ใหม่แทนตัวเดิม คืนครั้งเดียว | เจ้าของ | `agent-mcp/001` |
| DELETE | `/api/v1/orgs/:org/projects/:project/agents/:agent` | เอา agent ออก | เจ้าของ | `agent-mcp/001` |
| POST | `/mcp` | เครื่องมือของ agent | token ของ agent | `agent-mcp/` |
| GET | `/healthz` | ตรวจว่าระบบทำงาน | ทุกคน | M0 |

ทุกที่ที่คืนการ์ดมี `pair` คืออีกใบของคู่ QA เป็น `{ number, title, status, deleted, restorable }` หรือ `null` งานสร้างได้เฉพาะการ์ด QA ที่ยังไม่ถูกลบ ส่วนการ์ด QA ได้งานสร้างแม้ถูกลบแล้ว เมื่อลบเกิน 30 วัน `title` และ `status` เป็น `null` ([qa/001](../features/qa/001-qa-pairs/design.md#api))

### คำสั่งของ `actions/:name`

| กลุ่ม | คำสั่ง | สิทธิ์ | กติกา | สเปก |
|---|---|---|---|---|
| การ์ด | `create_card`, `update_card`, `delete_card`, `restore_card`, `move_cards`, `assign_cards` | สมาชิก | BR-03, BR-04, BR-08, BR-11 | `board/001`, `board/002`, `qa/001` |
| งานย่อย | `add_subtasks`, `remove_subtask`, `tick_subtask` | สมาชิก | BR-01, BR-02 | `board/002` |
| QA | `add_qa_card`, `pass_qa`, `fail_qa` | สมาชิก | BR-03 ถึง BR-06 | `qa/001`, `qa/002` |
| สปรินต์ | `create_sprint`, `update_sprint`, `delete_sprint`, `start_sprint`, `schedule_cards`, `complete_sprint` | สมาชิก | BR-08 ถึง BR-11 | `sprints/001`, `sprints/002` |
| ลิสต์ | `create_list`, `delete_list` | สมาชิก | – | `sprints/003` |
| คำขอ | `create_request`, `delete_request`, `send_request_to_agent`, `plan_request` | สมาชิก | BR-12 | `requests/001` |
| คำถาม | `answer_question`, `approve_subtasks` | สมาชิก | BR-16, BR-17 | `questions/001`, `questions/002` |
| โปรเจกต์ | `update_project` | เจ้าของ | BR-17 | `board/001` (ชื่อ), `questions/002` (อนุมัติงานย่อยก่อน) |

- `create_card` รับ `with_qa` เป็น `true` เพื่อสร้างการ์ด QA คู่กับงานสร้าง และคืน `qa_card` ด้วยเสมอ (`null` เมื่อไม่มี)
- `add_qa_card` ได้ `201` พร้อมการ์ด QA ใบใหม่ หรือ `200` พร้อมใบเดิมเมื่อมีคู่อยู่แล้ว
- เหตุผลของ `422` เรื่องคู่ QA: `qa_not_passed`, `qa_not_ready`, `qa_has_no_review`, `qa_needs_result`, `not_a_build`, `build_done`, `build_has_qa`

## 4. เครื่องมือ MCP

`/mcp` รับเฉพาะ `POST` ครั้งละหนึ่งคำสั่ง ไม่เก็บสถานะและไม่เปิดการเชื่อมต่อค้าง รองรับ MCP รุ่น 2026-07-28 และรุ่นก่อนหน้า token ที่ใช้ไม่ได้ทุกแบบได้ `401` เหมือนกัน และคำขอที่มี `Origin` ของเว็บอื่นได้ `403` ตอนนี้ต่อได้แต่ยังไม่มีเครื่องมือ ([agent-mcp/001](../features/agent-mcp/001-agents-and-tokens/design.md#mcp))

Token ผูกกับโปรเจกต์เดียว จึงไม่มีเครื่องมือใดรับรหัสองค์กรหรือโปรเจกต์

| เครื่องมือ | ทำอะไร | กติกา | สเปก |
|---|---|---|---|
| `next_action` | รับงานถัดไป หรือบอกให้รอพร้อมเหตุผล | BR-07, BR-13, BR-14 | `agent-mcp/002` |
| `check_ready` | ถามว่าการ์ดนี้ทำได้หรือยัง | BR-15 | `agent-mcp/002` |
| `get_card`, `list_sprint` | อ่านการ์ดและสปรินต์ที่กำลังรัน | – | `agent-mcp/002` |
| `add_subtasks`, `tick_subtask`, `finish_card` | แตกงาน ติ๊ก และปิดงาน พร้อมรายงาน token | BR-01, BR-02, BR-17 | `agent-mcp/003` |
| `pass_qa`, `fail_qa` | ให้ผลการตรวจ | BR-05 ถึง BR-07 | `agent-mcp/003` |
| `ask_question` | ถามคนบนการ์ด | BR-16 | `questions/001` |
| `list_requests`, `plan_request` | รับคำขอและแตกเป็นการ์ด | BR-12 | `requests/001` |

ไม่มีเครื่องมือสำหรับลบ ย้าย มอบหมาย หรือเริ่มสปรินต์ เพราะ agent ไม่มีสิทธิ์เหล่านั้น
