-- โปรเจกต์ การ์ด และประวัติ (board/001)
-- ย้อนกลับ: ลบตาราง events, cards, projects ตามลำดับ โปรเจกต์และการ์ดจะหายทั้งหมด

CREATE TABLE public.projects (
  org_id uuid NOT NULL REFERENCES public.organizations (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  key text NOT NULL CHECK (key ~ '^[A-Z][A-Z0-9]{1,7}$'),
  last_card_no integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  UNIQUE (org_id, key)
);

-- foreign key ของ Postgres ไม่ผ่าน RLS จึงต้องมี org_id ทุกชั้น
CREATE TABLE public.cards (
  org_id uuid NOT NULL,
  project_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  number integer NOT NULL,
  type text NOT NULL CHECK (type IN ('build', 'qa', 'general')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'todo'
    CHECK (status IN ('todo', 'in_progress', 'review', 'done')),
  position double precision NOT NULL,
  create_key text NOT NULL CHECK (char_length(create_key) BETWEEN 1 AND 100),
  -- แฮชของผู้สร้างและข้อมูลตอนสร้าง ใช้บอกว่าส่งซ้ำด้วยข้อมูลเดิมหรือไม่ แม้การ์ดถูกแก้ไปแล้ว
  create_hash bytea NOT NULL CHECK (octet_length(create_hash) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, project_id, id),
  UNIQUE (org_id, project_id, number),
  UNIQUE (org_id, project_id, create_key),
  FOREIGN KEY (org_id, project_id) REFERENCES public.projects (org_id, id),
  CHECK (type <> 'qa' OR status <> 'review')
);
CREATE INDEX cards_by_status ON public.cards (org_id, project_id, status, position);

CREATE TABLE public.events (
  org_id uuid NOT NULL,
  project_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  card_id uuid NOT NULL,
  actor_kind text NOT NULL CHECK (actor_kind IN ('user', 'agent')),
  -- ไม่มี foreign key เพราะประวัติต้องอยู่ต่อเมื่อบัญชีถูกลบ
  actor_id uuid NOT NULL,
  actor_name text NOT NULL CHECK (char_length(actor_name) BETWEEN 1 AND 200),
  action text NOT NULL,
  detail jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, project_id, id),
  FOREIGN KEY (org_id, project_id, card_id) REFERENCES public.cards (org_id, project_id, id)
);
CREATE INDEX events_by_card ON public.events (org_id, project_id, card_id, at);

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
CREATE POLICY projects_same_org ON public.projects
  USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

ALTER TABLE public.cards ENABLE ROW LEVEL SECURITY;
CREATE POLICY cards_same_org ON public.cards
  USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
CREATE POLICY events_same_org ON public.events
  USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE (name, last_card_no) ON public.projects TO shiproom_app;
GRANT SELECT, INSERT ON public.cards TO shiproom_app;
-- ประวัติเพิ่มได้อย่างเดียว และเวลามาจากฐานข้อมูลเสมอ (BR-08)
GRANT INSERT (org_id, project_id, card_id, actor_kind, actor_id, actor_name, action, detail)
  ON public.events TO shiproom_app;
