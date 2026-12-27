# Database Schema

> **ข้อเสนอ รอเจ้าของโปรเจกต์ยืนยัน** ชื่อคอลัมน์เป็นแนวทาง เมื่อมีโค้ดแล้ว migration คือของจริง

## 1. ความสัมพันธ์

`org_id` อยู่ในทุกตารางยกเว้น `users` และ `sessions` แผนภาพละไว้เพื่อให้อ่านง่าย

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : has
  USERS ||--o{ MEMBERSHIPS : joins
  ORGANIZATIONS ||--o{ MEMBERSHIPS : has
  ORGANIZATIONS ||--o{ INVITES : sends
  ORGANIZATIONS ||--o{ PROJECTS : owns
  PROJECTS ||--o{ AGENTS : connects
  AGENTS ||--o| AGENT_TOKENS : uses
  PROJECTS ||--o{ REQUESTS : receives
  PROJECTS ||--o{ SPRINTS : runs
  PROJECTS ||--o{ LISTS : parks
  PROJECTS ||--o{ CARDS : contains
  REQUESTS |o--o{ CARDS : becomes
  SPRINTS |o--o{ CARDS : schedules
  LISTS |o--o{ CARDS : holds
  CARDS |o--o| CARDS : checks
  CARDS ||--o{ SUBTASKS : has
  CARDS ||--o{ QUESTIONS : asks
  CARDS ||--o{ EVENTS : records
```

## 2. ตาราง

| ตาราง | เก็บอะไร | คอลัมน์หลัก | กติกาที่ฐานข้อมูลบังคับ |
|---|---|---|---|
| `users` | คนที่ล็อกอิน | `email`, `name`, `google_sub`, `last_sign_in_at` | `google_sub` ไม่ซ้ำ |
| `sessions` | การล็อกอินที่ยังใช้ได้ | `token_hash`, `user_id`, `created_at`, `expires_at` | เก็บเฉพาะค่าแฮช |
| `organizations` | เจ้าของข้อมูล | `name`, `time_zone`, `created_by`, `create_key` | `create_key` ไม่ซ้ำต่อผู้สร้าง |
| `memberships` | ใครอยู่องค์กรไหน | `user_id`, `role` | หนึ่งแถวต่อคนต่อองค์กร |
| `invites` | ลิงก์เชิญ | `email`, `token_hash`, `expires_at`, `used_at` | เก็บเฉพาะค่าแฮช รออยู่ได้ใบเดียวต่ออีเมลต่อองค์กร แอปอ่านและเขียนผ่านฟังก์ชันเท่านั้น |
| `projects` | บอร์ด | `name`, `key`, `last_card_no`, `created_by`, `approve_subtasks_first` (ยังไม่สร้าง) | `key` ไม่ซ้ำในองค์กร และแอปแก้ไม่ได้ |
| `agents` | AI ที่ต่อเข้ามา | `project_id`, `name`, `created_by`, `removed_at` | หนึ่ง agent ต่อหนึ่งโปรเจกต์ ชื่อไม่ซ้ำกับตัวที่ใช้อยู่ แอปอ่านและเขียนผ่านฟังก์ชันเท่านั้น |
| `agent_tokens` | token ที่ใช้อยู่ของ agent | `agent_id`, `token_hash`, `created_at`, `expires_at`, `last_used_at` | เก็บเฉพาะค่าแฮช หนึ่ง token ต่อ agent แยกตารางเพื่อไม่ให้อยู่ในสำเนาสำรอง แอปใช้ผ่านฟังก์ชันเท่านั้น |
| `requests` | คำขอ | `title`, `detail`, `status` | – |
| `sprints` | รอบงาน | `name`, `goal`, `starts_on`, `ends_on`, `status`, `version`, `create_key`, `create_hash`, `started_at`, `started_by` | รันได้ทีละหนึ่ง (BR-09) ยาว 1–90 วัน `create_key` ไม่ซ้ำในโปรเจกต์ แอปแก้คีย์ แฮช และเวลาที่สร้างไม่ได้ |
| `lists` | ที่พักงาน | `name` | – |
| `cards` | งาน | ดูด้านล่าง | อยู่ในสปรินต์หรือลิสต์ได้อย่างเดียว |
| `subtasks` | งานย่อย | `title`, `position`, `done_by`, `done_at`, `approved_at` (ยังไม่สร้าง) | ติ๊กแล้วหรือไม่ดูจาก `done_at` แอปแก้ได้เฉพาะ `done_by` และ `done_at` |
| `subtask_requests` | คีย์ของคำสั่งเพิ่มงานย่อย | `card_id`, `key`, `hash` | คีย์ไม่ซ้ำต่อการ์ด แอปแก้หรือลบไม่ได้ |
| `questions` | คำถามและคำตอบ | `text`, `answer`, `answered_by` | – |
| `events` | ประวัติ | `actor_kind`, `actor_id`, `actor_name`, `action`, `detail`, `at` | แอปเพิ่มและอ่านได้ แต่แก้หรือลบไม่ได้ (BR-08) และอ่าน `actor_id` ไม่ได้ `detail` ยังมี `user_id` ของผู้รับผิดชอบ จึงต้องส่งออกผ่าน `readCardChange` เท่านั้น |

`sessions`, `invites` และ `agent_tokens` เพิ่มจากแผนฉบับแรกที่มี 12 ตาราง เพราะการล็อกอิน ลิงก์เชิญ และการต่อ agent ต้องใช้

### ตารางที่มีกติกามากที่สุด

ตัดมาเฉพาะคอลัมน์ที่เกี่ยวกับกติกา ส่วนที่สร้างแล้วอยู่ใน design ของ [board/001](../features/board/001-projects-and-board/design.md#ข้อมูล) [board/002](../features/board/002-cards-and-subtasks/design.md#ข้อมูล) [sprints/001](../features/sprints/001-plan-and-start/design.md#ข้อมูล) กับ [qa/001](../features/qa/001-qa-pairs/design.md#ข้อมูล) และ migration ที่เหลือเป็นแนวทางของสเปกถัดไป

```sql
CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL
);

CREATE TABLE projects (
  org_id uuid NOT NULL REFERENCES organizations (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  key text NOT NULL,
  last_card_no integer NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, id),
  UNIQUE (org_id, key)
);

CREATE TABLE sprints (
  org_id uuid NOT NULL,
  project_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'running', 'done')),
  PRIMARY KEY (org_id, project_id, id),
  FOREIGN KEY (org_id, project_id) REFERENCES projects (org_id, id)
);
-- BR-09: รันได้ทีละสปรินต์ต่อโปรเจกต์
CREATE UNIQUE INDEX one_running_sprint
  ON sprints (org_id, project_id) WHERE status = 'running';

CREATE TABLE lists (
  org_id uuid NOT NULL,
  project_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  PRIMARY KEY (org_id, project_id, id),
  FOREIGN KEY (org_id, project_id) REFERENCES projects (org_id, id)
);

CREATE TABLE cards (
  org_id uuid NOT NULL,
  project_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  number integer NOT NULL,
  type text NOT NULL CHECK (type IN ('build', 'qa', 'general')),
  status text NOT NULL DEFAULT 'todo'
    CHECK (status IN ('todo', 'in_progress', 'review', 'done')),
  sprint_id uuid,
  list_id uuid,
  -- งานสร้างที่การ์ด QA ใบนี้ตรวจ แอปแก้ไม่ได้ และการลบไม่ล้างค่านี้
  checks_card_id uuid,
  assignee_user_id uuid,
  position double precision NOT NULL,
  tokens_reported bigint NOT NULL DEFAULT 0,
  returned_count integer NOT NULL DEFAULT 0,
  done_at timestamptz,
  deleted_at timestamptz,
  PRIMARY KEY (org_id, project_id, id),
  UNIQUE (org_id, project_id, number),
  FOREIGN KEY (org_id, project_id) REFERENCES projects (org_id, id),
  FOREIGN KEY (org_id, project_id, sprint_id)
    REFERENCES sprints (org_id, project_id, id),
  FOREIGN KEY (org_id, project_id, list_id)
    REFERENCES lists (org_id, project_id, id),
  FOREIGN KEY (org_id, project_id, checks_card_id)
    REFERENCES cards (org_id, project_id, id),
  CHECK (sprint_id IS NULL OR list_id IS NULL),
  CHECK ((type = 'qa') = (checks_card_id IS NOT NULL)),
  CHECK (type <> 'qa' OR status <> 'review'),
  CHECK ((status = 'done') = (done_at IS NOT NULL)),
  -- มอบหมายคนนอกองค์กรไม่ได้ สเปกของ agent จะเพิ่ม assignee_agent_id และให้มีได้อย่างเดียว
  FOREIGN KEY (org_id, assignee_user_id) REFERENCES memberships (org_id, user_id)
    ON DELETE SET NULL (assignee_user_id)
);
-- งานสร้างหนึ่งใบมีการ์ด QA ที่ใช้อยู่ได้ใบเดียว
CREATE UNIQUE INDEX one_qa_per_build
  ON cards (org_id, project_id, checks_card_id) WHERE deleted_at IS NULL;
-- ใช้เปิดหน้า Backlog และบอร์ด และหางานถัดไป
CREATE INDEX cards_open_by_sprint
  ON cards (org_id, project_id, sprint_id, position, number)
  WHERE status <> 'done' AND deleted_at IS NULL;
CREATE INDEX cards_done_by_sprint
  ON cards (org_id, project_id, sprint_id, done_at, number)
  WHERE done_at IS NOT NULL;
-- ให้ตัววางแผนรู้ว่าโปรเจกต์หนึ่งอยู่ในองค์กรเดียว ไม่อย่างนั้นการหาการ์ดด้วยคีย์เต็มอาจไล่ทั้งโปรเจกต์
CREATE STATISTICS cards_project_org (dependencies)
  ON org_id, project_id FROM cards;
```

ทำไม key มี `org_id` และ `project_id` ทุกชั้น: การตรวจ foreign key ของ Postgres ไม่ผ่าน RLS ถ้าอ้างด้วย `id` อย่างเดียว การ์ดอาจชี้ไปสปรินต์ขององค์กรอื่นได้

## 3. การแยกข้อมูลลูกค้า

```sql
ALTER TABLE cards ENABLE ROW LEVEL SECURITY;
CREATE POLICY cards_same_org ON cards
  USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
```

- ทุกตารางที่มี `org_id` ใช้กฎแบบเดียวกัน (`organizations` เทียบกับ `id` ของตัวเอง) และทุกคำสั่งตั้ง `app.org_id` ภายใน transaction เท่านั้น ถ้าลืมตั้งจะได้ศูนย์แถว ไม่ใช่ข้อมูลของทุกคน
- แอปใช้บัญชี `shiproom_app` ซึ่งไม่ใช่เจ้าของตารางและไม่มี `BYPASSRLS` ส่วน migration ใช้ `shiproom_migrate`
- `shiproom_backup` ใช้กับงานสำรองเท่านั้น อ่านได้ทุกองค์กรเพราะมี `BYPASSRLS` แต่แก้อะไรไม่ได้ ห้ามใช้ในแอปและห้ามเพิ่มสิทธิ์เขียน ([operations/001](../features/operations/001-daily-backup/design.md#ข้อมูล))
- ตารางใหม่ที่เก็บ token ต้องกำหนดในสเปกว่าหลังกู้ข้อมูล token เก่าใช้ไม่ได้อย่างไร เทสต์ใน `tests/backup` บังคับไว้
- บน Neon ต้องสร้าง `shiproom_app` ด้วยคำสั่ง SQL เพราะบัญชีที่สร้างจากหน้าเว็บหรือ API ข้าม RLS ได้ ([Neon: roles](https://neon.com/docs/manage/roles)) แอปไม่ยอมเริ่มถ้าบัญชีที่ใช้เป็น superuser, มี `BYPASSRLS`, เป็นเจ้าของตาราง หรือเป็นสมาชิกของ role เจ้าของตาราง
- ตอนที่ยังไม่รู้องค์กร เข้าได้เฉพาะผ่านฟังก์ชัน `SECURITY DEFINER` ที่ระบุชื่อไว้: กลุ่มบัญชี session และการสร้างองค์กรอยู่ใน [design ของ accounts/001](../features/accounts/001-sign-in-and-org/design.md#ทางเข้าก่อนรู้องค์กร) ส่วนสมาชิกและคำเชิญอยู่ใน [design ของ accounts/002](../features/accounts/002-invite-members/design.md#ฟังก์ชันฐานข้อมูล) และการหา agent จากค่าแฮชของ token (`authenticate_agent`) อยู่ใน [design ของ agent-mcp/001](../features/agent-mcp/001-agents-and-tokens/design.md#ฟังก์ชันฐานข้อมูล)
- `users` และ `sessions` ไม่มี `org_id` จึงไม่ให้ `shiproom_app` มีสิทธิ์ตรงทั้งอ่านและเขียน
- มีเทสต์ตรวจว่าทุกตารางเปิด RLS ยกเว้นรายการที่ระบุชื่อและพิสูจน์แล้วว่า `shiproom_app` ไม่มีสิทธิ์ ตารางใหม่ที่ลืมจะทำให้ CI ไม่ผ่าน

## 4. ข้อตกลง

- **การตั้งชื่อ:** ตารางเป็นพหูพจน์ ใช้ `snake_case`
- **เวลา:** `timestamptz` เก็บเป็น UTC วันของสปรินต์เป็น `date` ตามเขตเวลาขององค์กร
- **รหัสการ์ด:** รวมจาก `projects.key` และ `cards.number` เพิ่ม `last_card_no` ใน transaction เดียวกับการสร้างการ์ด เลขที่ลบแล้วไม่นำกลับมาใช้

## 5. Migration

- เขียนเป็นไฟล์ SQL เรียงเลข เพื่อให้อ่านกฎ RLS ได้ตรงๆ
- ไฟล์ที่ใช้งานไปแล้วห้ามแก้ ให้สร้างใหม่
- เพิ่มของใหม่ ย้ายข้อมูล แล้วค่อยลบของเก่าในรอบถัดไป เพื่อให้ย้อนแอปได้โดยไม่ต้องย้อนฐานข้อมูล
- ทุก migration ต้องบอกวิธีย้อนกลับ หรือบอกว่าย้อนไม่ได้

## 6. การลบและการเก็บข้อมูล

ข้อเสนอ รอเจ้าของโปรเจกต์ยืนยัน

| ข้อมูล | เก็บนานเท่าไร | ลบอย่างไร |
|---|---|---|
| การ์ด คำขอ โปรเจกต์ที่ลบ | 30 วัน | ซ่อนทันที แล้วลบถาวรโดยงานทำความสะอาด ตอนนี้การ์ดยังไม่ถูกลบถาวร ครบ 30 วันแล้วกู้คืนไม่ได้แต่ข้อมูลยังอยู่ สเปกลบถาวรต้องเสร็จก่อนเปิดให้คนนอกทีมเจ้าของระบบใช้ |
| สปรินต์ | ตามอายุโปรเจกต์ | ที่ยังไม่เริ่มลบได้และหายทันที กู้คืนไม่ได้ การ์ดกลับไป Backlog และชื่อสปรินต์ยังอยู่ในประวัติของการ์ด ([sprints/001](../features/sprints/001-plan-and-start/spec.md)) |
| ประวัติ | ตามอายุโปรเจกต์ | ไปพร้อมโปรเจกต์ |
| Session | 30 วันนับจากใช้ล่าสุด ไม่เกิน 90 วันนับจากล็อกอิน | งานทำความสะอาด |
| บัญชีที่ไม่อยู่ในองค์กรใด | ล็อกอินล่าสุดเกิน 30 วันและไม่มี session ที่ใช้ได้ | งานทำความสะอาด |
| คำเชิญ | 7 วัน หรือจนกว่าจะยกเลิก | งานทำความสะอาด |
| Agent | ตามอายุโปรเจกต์ แม้เอาออกแล้ว เพราะประวัติต้องรู้ว่าใครทำ | ไปพร้อมโปรเจกต์ |
| Token ของ agent | ใช้ได้ 90 วันนับจากออก แฮชเก็บไว้จนกว่าจะออกใหม่หรือเอา agent ออก เพื่อบอกว่าหมดอายุ | ลบทันทีเมื่อออกใหม่หรือเอาออก |
| องค์กร | 30 วันหลังเจ้าของสั่งลบ | ลบทุกตารางที่มี `org_id` นั้น ส่วนสำเนารายวันหมดอายุเองภายในราว 32 วัน |

งานทำความสะอาดรันเมื่อเซิร์ฟเวอร์เริ่มทำงาน และอย่างมากวันละครั้งระหว่างที่ตื่นอยู่ ของที่ครบกำหนดจึงอาจถูกลบช้ากว่ากำหนดถ้าไม่มีใครใช้ระบบ แต่ถูกซ่อนตามเวลาเสมอ
