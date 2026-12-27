-- สปรินต์ และที่อยู่ของการ์ด (sprints/001)
-- ย้อนกลับ: ลบคอลัมน์ cards.sprint_id แล้วลบตาราง sprints การวางแผนจะหาย การ์ดไม่หาย

CREATE TABLE public.sprints (
  org_id uuid NOT NULL,
  project_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  goal text NOT NULL CHECK (char_length(goal) <= 200),
  -- วันตามเขตเวลาขององค์กร
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'running', 'done')),
  -- เพิ่มเมื่อแก้และเมื่อเริ่ม
  version integer NOT NULL DEFAULT 1,
  create_key text NOT NULL CHECK (char_length(create_key) BETWEEN 1 AND 100),
  -- แฮชของผู้สร้างและข้อมูลตอนสร้าง ใช้บอกว่าส่งซ้ำด้วยข้อมูลเดิมหรือไม่ แม้สปรินต์ถูกแก้ไปแล้ว
  create_hash bytea NOT NULL CHECK (octet_length(create_hash) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  started_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  PRIMARY KEY (org_id, project_id, id),
  UNIQUE (org_id, project_id, create_key),
  FOREIGN KEY (org_id, project_id) REFERENCES public.projects (org_id, id),
  CHECK (ends_on - starts_on BETWEEN 0 AND 89),
  CHECK ((status = 'planned') = (started_at IS NULL)),
  CHECK (started_by IS NULL OR started_at IS NOT NULL)
);
-- BR-09: รันได้ทีละสปรินต์ต่อโปรเจกต์
CREATE UNIQUE INDEX one_running_sprint ON public.sprints (org_id, project_id)
  WHERE status = 'running';
CREATE INDEX sprints_by_started_by ON public.sprints (started_by) WHERE started_by IS NOT NULL;

-- ว่างคือ Backlog ไม่มี ON DELETE เพื่อให้ลบสปรินต์ที่ยังมีการ์ดไม่ได้
ALTER TABLE public.cards
  ADD COLUMN sprint_id uuid,
  ADD FOREIGN KEY (org_id, project_id, sprint_id)
    REFERENCES public.sprints (org_id, project_id, id);

CREATE INDEX cards_open_by_sprint ON public.cards (org_id, project_id, sprint_id, position, number)
  WHERE status <> 'done' AND deleted_at IS NULL;
CREATE INDEX cards_done_by_sprint ON public.cards (org_id, project_id, sprint_id, done_at, number)
  WHERE done_at IS NOT NULL;

ALTER TABLE public.sprints ENABLE ROW LEVEL SECURITY;
CREATE POLICY sprints_same_org ON public.sprints
  USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

GRANT SELECT, INSERT, DELETE,
  UPDATE (name, goal, starts_on, ends_on, status, version, started_at, started_by)
  ON public.sprints TO shiproom_app;
GRANT UPDATE (sprint_id) ON public.cards TO shiproom_app;
