-- ผู้ใช้ การล็อกอิน องค์กร และสมาชิก (accounts/001)
-- ย้อนกลับ: ลบฟังก์ชันทั้งหกตัว แล้วลบตาราง memberships, organizations, sessions, users ตามลำดับ

CREATE TABLE public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  google_sub text NOT NULL UNIQUE,
  email text NOT NULL,
  name text NOT NULL,
  last_sign_in_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.sessions (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_by_user ON public.sessions (user_id);

CREATE TABLE public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  time_zone text NOT NULL DEFAULT 'Asia/Bangkok',
  -- ห้ามใช้ CASCADE ผู้สร้างออกไปแล้วองค์กรต้องยังอยู่
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  create_key text NOT NULL CHECK (char_length(create_key) BETWEEN 1 AND 100),
  UNIQUE (created_by, create_key)
);

CREATE TABLE public.memberships (
  org_id uuid NOT NULL REFERENCES public.organizations (id),
  user_id uuid NOT NULL REFERENCES public.users (id),
  role text NOT NULL CHECK (role IN ('owner', 'member')),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX memberships_by_user ON public.memberships (user_id);

-- ไม่ใช้ FORCE เพราะฟังก์ชันด้านล่างต้องอ่านข้ามองค์กรแทนผู้ใช้
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY organizations_same_org ON public.organizations
  USING (id = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (id = nullif(current_setting('app.org_id', true), '')::uuid);

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY memberships_same_org ON public.memberships
  USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

GRANT SELECT ON public.organizations, public.memberships TO shiproom_app;

-- ทางเข้าก่อนรู้องค์กร รันด้วยสิทธิ์เจ้าของตาราง จึงต้องกำหนด search_path และใช้ชื่อเต็มเสมอ
-- pg_temp ต้องระบุไว้ท้ายสุด ถ้าไม่ระบุ Postgres จะค้นที่นั่นก่อน แล้วผู้เรียกแทรกชนิดข้อมูลปลอมได้

-- 30 วันนับจากใช้ล่าสุด แต่ไม่เกิน 90 วันนับจากล็อกอิน
CREATE FUNCTION public.session_expiry(session_created_at timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT least(now() + interval '30 days', session_created_at + interval '90 days');
$$;

CREATE FUNCTION public.sign_in_with_google(
  p_google_sub text, p_email text, p_name text, p_new_hash bytea, p_old_hash bytea
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_user_id uuid;
BEGIN
  INSERT INTO public.users AS u (google_sub, email, name)
  VALUES (p_google_sub, p_email, p_name)
  ON CONFLICT (google_sub) DO UPDATE
    SET email = excluded.email, name = excluded.name, last_sign_in_at = now()
  RETURNING u.id INTO v_user_id;

  DELETE FROM public.sessions WHERE token_hash = p_old_hash;
  INSERT INTO public.sessions (token_hash, user_id, expires_at)
  VALUES (p_new_hash, v_user_id, public.session_expiry(now()));
  RETURN v_user_id;
END;
$$;

CREATE FUNCTION public.use_session(p_hash bytea)
RETURNS TABLE (user_id uuid, email text, name text, created_org_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- เขียนเฉพาะเมื่อเลื่อนได้เกินหนึ่งวัน การอ่านส่วนใหญ่จึงไม่มีการเขียน
  UPDATE public.sessions s SET expires_at = public.session_expiry(s.created_at)
  WHERE s.token_hash = p_hash AND s.expires_at > now()
    AND s.expires_at < public.session_expiry(s.created_at) - interval '1 day';

  RETURN QUERY
  SELECT u.id, u.email, u.name,
    (SELECT count(*)::integer FROM public.organizations o WHERE o.created_by = u.id)
  FROM public.sessions s JOIN public.users u ON u.id = s.user_id
  WHERE s.token_hash = p_hash AND s.expires_at > now();
END;
$$;

CREATE FUNCTION public.end_session(p_hash bytea) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  DELETE FROM public.sessions WHERE token_hash = p_hash;
$$;

CREATE FUNCTION public.my_memberships(p_hash bytea)
RETURNS TABLE (org_id uuid, name text, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT o.id, o.name, m.role
  FROM public.sessions s
  JOIN public.memberships m ON m.user_id = s.user_id
  JOIN public.organizations o ON o.id = m.org_id
  WHERE s.token_hash = p_hash AND s.expires_at > now()
  ORDER BY o.name, o.id;
$$;

-- ผล: created, existing, name_conflict (คืนองค์กรที่คีย์นี้สร้างไว้) หรือ limit
-- ไม่คืนแถวเมื่อ session ใช้ไม่ได้
CREATE FUNCTION public.create_organization(
  p_hash bytea, p_create_key text, p_name text, p_limit integer
) RETURNS TABLE (result text, org_id uuid, org_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_user_id uuid;
  v_org public.organizations;
BEGIN
  SELECT s.user_id INTO v_user_id FROM public.sessions s
  WHERE s.token_hash = p_hash AND s.expires_at > now();
  IF NOT FOUND THEN RETURN; END IF;

  -- ให้คำขอของคนเดียวกันเข้าทีละคำขอ เพดานและคีย์จึงไม่ถูกแซงเมื่อส่งพร้อมกัน
  PERFORM 1 FROM public.users u WHERE u.id = v_user_id FOR NO KEY UPDATE;

  SELECT * INTO v_org FROM public.organizations o
  WHERE o.created_by = v_user_id AND o.create_key = p_create_key;
  IF FOUND THEN
    RETURN QUERY SELECT
      CASE WHEN v_org.name = p_name THEN 'existing' ELSE 'name_conflict' END, v_org.id, v_org.name;
    RETURN;
  END IF;

  IF (SELECT count(*) FROM public.organizations o WHERE o.created_by = v_user_id) >= p_limit THEN
    RETURN QUERY SELECT 'limit', NULL::uuid, NULL::text;
    RETURN;
  END IF;

  INSERT INTO public.organizations (name, created_by, create_key)
  VALUES (p_name, v_user_id, p_create_key) RETURNING * INTO v_org;
  INSERT INTO public.memberships (org_id, user_id, role) VALUES (v_org.id, v_user_id, 'owner');
  RETURN QUERY SELECT 'created', v_org.id, v_org.name;
END;
$$;

CREATE FUNCTION public.clean_up_accounts() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.sessions WHERE expires_at <= now();
  DELETE FROM public.users u
  WHERE u.last_sign_in_at < now() - interval '30 days'
    AND NOT EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM public.sessions s WHERE s.user_id = u.id);
END;
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  public.sign_in_with_google(text, text, text, bytea, bytea),
  public.use_session(bytea),
  public.end_session(bytea),
  public.my_memberships(bytea),
  public.create_organization(bytea, text, text, integer),
  public.clean_up_accounts()
TO shiproom_app;
