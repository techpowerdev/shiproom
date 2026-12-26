-- รายละเอียด ผู้รับผิดชอบ การลบ และงานย่อยของการ์ด (board/002)
-- ย้อนกลับ: ลบตาราง subtask_requests, subtasks แล้วลบคอลัมน์ที่เพิ่มใน cards ถอนสิทธิ์ UPDATE
-- และคืนค่าเริ่มต้นของ events.at เป็น now()
-- รายละเอียด งานย่อย และผู้รับผิดชอบจะหาย ก่อนลบ deleted_at ต้องตัดสินก่อนว่าจะทำอย่างไรกับการ์ดที่ลบ

ALTER TABLE public.cards
  ADD COLUMN detail text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 10000),
  ADD COLUMN assignee_user_id uuid,
  -- เพิ่มเมื่อแก้ชื่อหรือรายละเอียดเท่านั้น
  ADD COLUMN version integer NOT NULL DEFAULT 1,
  ADD COLUMN returned_count integer NOT NULL DEFAULT 0,
  ADD COLUMN done_at timestamptz,
  ADD COLUMN deleted_at timestamptz,
  -- มอบหมายคนนอกองค์กรไม่ได้ และคนที่ออกแล้วไม่เหลือการ์ดในมือ
  ADD FOREIGN KEY (org_id, assignee_user_id) REFERENCES public.memberships (org_id, user_id)
    ON DELETE SET NULL (assignee_user_id);

UPDATE public.cards SET done_at = created_at WHERE status = 'done';
-- การแบ่งหน้าของช่องเสร็จใช้ done_at ถ้าว่างการ์ดจะหายจากบอร์ด
ALTER TABLE public.cards ADD CHECK ((status = 'done') = (done_at IS NOT NULL));

CREATE INDEX cards_by_assignee ON public.cards (org_id, assignee_user_id)
  WHERE assignee_user_id IS NOT NULL;
CREATE INDEX cards_by_done_at ON public.cards (org_id, project_id, done_at, number)
  WHERE done_at IS NOT NULL;
-- การ์ดที่ลบยังอยู่ในตาราง จึงแยก index ไม่ให้การเปิดบอร์ดและนับเพดานช้าลงตามจำนวนที่ลบ
CREATE INDEX cards_open ON public.cards (org_id, project_id, position, number)
  WHERE status <> 'done' AND deleted_at IS NULL;
CREATE INDEX cards_by_deleted_at ON public.cards (org_id, project_id, deleted_at, number)
  WHERE deleted_at IS NOT NULL;

-- now() คือเวลาที่ transaction เริ่ม คำสั่งที่รอล็อกจึงได้เวลาก่อนคำสั่งที่ทำเสร็จไปแล้ว
-- และรายการของคำสั่งเดียวกันได้เวลาเท่ากัน ประวัติแก้ภายหลังไม่ได้ จึงต้องถูกตั้งแต่ตอนบันทึก
ALTER TABLE public.events ALTER COLUMN at SET DEFAULT clock_timestamp();

CREATE TABLE public.subtasks (
  org_id uuid NOT NULL,
  project_id uuid NOT NULL,
  card_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  position integer NOT NULL,
  -- ติ๊กแล้วหรือไม่ดูจาก done_at อย่างเดียว เพราะ done_by ว่างได้เมื่อบัญชีถูกลบ
  done_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  done_at timestamptz,
  PRIMARY KEY (org_id, project_id, card_id, id),
  FOREIGN KEY (org_id, project_id, card_id) REFERENCES public.cards (org_id, project_id, id),
  CHECK (done_by IS NULL OR done_at IS NOT NULL)
);
CREATE INDEX subtasks_by_done_by ON public.subtasks (done_by) WHERE done_by IS NOT NULL;

-- คีย์ของคำสั่งเพิ่มงานย่อย จำไว้ตามอายุการ์ดแม้งานย่อยถูกลบ
CREATE TABLE public.subtask_requests (
  org_id uuid NOT NULL,
  project_id uuid NOT NULL,
  card_id uuid NOT NULL,
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 100),
  -- แฮชของผู้ส่งและข้อความ ใช้บอกว่าส่งซ้ำด้วยข้อมูลเดิมหรือไม่
  hash bytea NOT NULL CHECK (octet_length(hash) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, project_id, card_id, key),
  FOREIGN KEY (org_id, project_id, card_id) REFERENCES public.cards (org_id, project_id, id)
);

ALTER TABLE public.subtasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY subtasks_same_org ON public.subtasks
  USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

ALTER TABLE public.subtask_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY subtask_requests_same_org ON public.subtask_requests
  USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

GRANT UPDATE (
  title, detail, assignee_user_id, version, status, position, returned_count, done_at, deleted_at
) ON public.cards TO shiproom_app;
GRANT SELECT, INSERT, DELETE, UPDATE (done_by, done_at) ON public.subtasks TO shiproom_app;
GRANT SELECT, INSERT ON public.subtask_requests TO shiproom_app;
