-- คำเชิญและการเอาสมาชิกออก (accounts/002)
-- ย้อนกลับ: ลบตาราง invites แล้วจึงลบฟังก์ชันในไฟล์นี้ เพราะ CHECK ของตารางใช้ normalize_email
-- คำเชิญที่ค้างจะหาย แต่สมาชิกยังอยู่

-- ใช้กับทั้งสองฝั่งทุกครั้งที่เทียบอีเมล เพราะ users.email เก็บตามที่ Google ส่งมา
CREATE FUNCTION public.normalize_email(p_email text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $$
  SELECT lower(btrim(p_email));
$$;

CREATE TABLE public.invites (
  org_id uuid NOT NULL REFERENCES public.organizations (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email = public.normalize_email(email)),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
  used_at timestamptz,
  used_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  PRIMARY KEY (org_id, id)
);
CREATE UNIQUE INDEX invites_one_pending_per_email ON public.invites (org_id, email)
  WHERE used_at IS NULL;

-- แอปไม่ได้สิทธิ์ตรงบนตารางนี้เลย RLS จึงเป็นอีกชั้นเผื่อมีการให้สิทธิ์ในอนาคต
ALTER TABLE public.invites ENABLE ROW LEVEL SECURITY;
CREATE POLICY invites_same_org ON public.invites
  USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- ทุกฟังก์ชันด้านล่างคืนหนึ่งแถวที่มี result เสมอ
-- ผลร่วม: signed_out (session ใช้ไม่ได้), not_found และ forbidden (ไม่ใช่เจ้าของ)
-- ฟังก์ชันที่แก้ข้อมูลต้องเป็น VOLATILE ล็อกแถวขององค์กรก่อน แล้วจึงอ่านในคำสั่งถัดไป
-- เพื่อให้การเปลี่ยนสมาชิกและคำเชิญขององค์กรเดียวกันเข้าทีละคำขอ และเห็นผลของคำขอก่อนหน้า

-- ตัวช่วยภายใน แอปเรียกตรงไม่ได้ denied เป็นค่าว่างเมื่อเป็นสมาชิก
CREATE FUNCTION public.org_access(
  p_hash bytea, p_org_id uuid, OUT user_id uuid, OUT role text, OUT denied text
)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT s.user_id INTO user_id FROM public.sessions s
  WHERE s.token_hash = p_hash AND s.expires_at > now();
  IF user_id IS NULL THEN denied := 'signed_out'; RETURN; END IF;
  SELECT m.role INTO role FROM public.memberships m
  WHERE m.org_id = p_org_id AND m.user_id = org_access.user_id;
  IF role IS NULL THEN denied := 'not_found'; END IF;
END;
$$;

CREATE FUNCTION public.list_members(
  p_hash bytea, p_org_id uuid, OUT result text, OUT members jsonb
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.denied INTO result FROM public.org_access(p_hash, p_org_id) a;
  IF result IS NOT NULL THEN RETURN; END IF;
  result := 'ok';
  SELECT jsonb_agg(
    jsonb_build_object('id', u.id, 'name', u.name, 'email', u.email, 'role', m.role)
    ORDER BY m.role = 'owner' DESC, u.name, u.id
  ) INTO members
  FROM public.memberships m JOIN public.users u ON u.id = m.user_id
  WHERE m.org_id = p_org_id;
END;
$$;

CREATE FUNCTION public.list_invites(
  p_hash bytea, p_org_id uuid, OUT result text, OUT invites jsonb
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_access record;
BEGIN
  SELECT * INTO v_access FROM public.org_access(p_hash, p_org_id);
  IF v_access.denied IS NOT NULL THEN result := v_access.denied; RETURN; END IF;
  IF v_access.role <> 'owner' THEN result := 'forbidden'; RETURN; END IF;
  result := 'ok';
  SELECT coalesce(jsonb_agg(
    jsonb_build_object('id', i.id, 'email', i.email, 'expires_at', i.expires_at)
    ORDER BY i.created_at DESC, i.id
  ), '[]') INTO invites
  FROM public.invites i
  WHERE i.org_id = p_org_id AND i.used_at IS NULL AND i.expires_at > now();
END;
$$;

-- ผล: created, already_member หรือ limit
CREATE FUNCTION public.create_invite(
  p_hash bytea, p_org_id uuid, p_email text, p_token_hash bytea, p_limit integer,
  OUT result text, OUT invite_id uuid, OUT invite_email text, OUT invite_expires_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_access record;
  v_email text := public.normalize_email(p_email);
  v_replaces_pending boolean;
  v_pending_count integer;
BEGIN
  PERFORM 1 FROM public.organizations o WHERE o.id = p_org_id FOR NO KEY UPDATE;
  SELECT * INTO v_access FROM public.org_access(p_hash, p_org_id);
  IF v_access.denied IS NOT NULL THEN result := v_access.denied; RETURN; END IF;
  IF v_access.role <> 'owner' THEN result := 'forbidden'; RETURN; END IF;

  IF EXISTS (
    SELECT 1 FROM public.memberships m JOIN public.users u ON u.id = m.user_id
    WHERE m.org_id = p_org_id AND public.normalize_email(u.email) = v_email
  ) THEN
    result := 'already_member';
    RETURN;
  END IF;

  -- คำเชิญที่หมดอายุแล้วนับเป็นคำเชิญใหม่ จึงต่ออายุของเก่าให้เกินเพดานไม่ได้
  SELECT count(*), coalesce(bool_or(i.email = v_email), false)
  INTO v_pending_count, v_replaces_pending
  FROM public.invites i
  WHERE i.org_id = p_org_id AND i.used_at IS NULL AND i.expires_at > now();
  IF v_pending_count >= p_limit AND NOT v_replaces_pending THEN result := 'limit'; RETURN; END IF;

  DELETE FROM public.invites i
  WHERE i.org_id = p_org_id AND i.email = v_email AND i.used_at IS NULL;
  INSERT INTO public.invites AS i (org_id, email, token_hash, created_by)
  VALUES (p_org_id, v_email, p_token_hash, v_access.user_id)
  RETURNING i.id, i.email, i.expires_at INTO invite_id, invite_email, invite_expires_at;
  result := 'created';
END;
$$;

CREATE FUNCTION public.cancel_invite(
  p_hash bytea, p_org_id uuid, p_invite_id uuid, OUT result text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_access record;
BEGIN
  PERFORM 1 FROM public.organizations o WHERE o.id = p_org_id FOR NO KEY UPDATE;
  SELECT * INTO v_access FROM public.org_access(p_hash, p_org_id);
  IF v_access.denied IS NOT NULL THEN result := v_access.denied; RETURN; END IF;
  IF v_access.role <> 'owner' THEN result := 'forbidden'; RETURN; END IF;
  DELETE FROM public.invites i
  WHERE i.org_id = p_org_id AND i.id = p_invite_id AND i.used_at IS NULL;
  result := CASE WHEN FOUND THEN 'cancelled' ELSE 'not_found' END;
END;
$$;

-- ผล: ok, joined (เข้าร่วมด้วยลิงก์นี้ไปแล้ว) หรือ wrong_email ซึ่งไม่คืนข้อมูลขององค์กร
CREATE FUNCTION public.read_invite(
  p_hash bytea, p_token_hash bytea,
  OUT result text, OUT org_id uuid, OUT org_name text, OUT invited_by text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_user public.users;
  v_invite public.invites;
BEGIN
  SELECT u.* INTO v_user FROM public.sessions s JOIN public.users u ON u.id = s.user_id
  WHERE s.token_hash = p_hash AND s.expires_at > now();
  IF NOT FOUND THEN result := 'signed_out'; RETURN; END IF;

  SELECT i.* INTO v_invite FROM public.invites i
  WHERE i.token_hash = p_token_hash AND i.expires_at > now();
  IF NOT FOUND THEN result := 'not_found'; RETURN; END IF;

  IF v_invite.used_at IS NOT NULL THEN
    IF v_invite.used_by IS DISTINCT FROM v_user.id OR NOT EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.org_id = v_invite.org_id AND m.user_id = v_user.id
    ) THEN
      result := 'not_found';
      RETURN;
    END IF;
    result := 'joined';
  ELSIF v_invite.email <> public.normalize_email(v_user.email) THEN
    result := 'wrong_email';
    RETURN;
  ELSE
    result := 'ok';
  END IF;

  SELECT o.id, o.name, inviter.name INTO org_id, org_name, invited_by
  FROM public.organizations o LEFT JOIN public.users inviter ON inviter.id = v_invite.created_by
  WHERE o.id = v_invite.org_id;
END;
$$;

-- ผล: joined หรือ wrong_email
CREATE FUNCTION public.accept_invite(
  p_hash bytea, p_token_hash bytea, OUT result text, OUT org_id uuid, OUT org_name text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_user_id uuid;
BEGIN
  PERFORM 1 FROM public.organizations o
  WHERE o.id = (SELECT i.org_id FROM public.invites i WHERE i.token_hash = p_token_hash)
  FOR NO KEY UPDATE;

  SELECT r.result, r.org_id, r.org_name INTO result, org_id, org_name
  FROM public.read_invite(p_hash, p_token_hash) r;
  IF result <> 'ok' THEN RETURN; END IF;

  -- ล็อกไว้ เผื่อมีการออกจากระบบพร้อมกันหลังจากที่ read_invite ตรวจแล้ว
  SELECT s.user_id INTO v_user_id FROM public.sessions s WHERE s.token_hash = p_hash FOR SHARE;
  IF NOT FOUND THEN
    SELECT 'signed_out', NULL, NULL INTO result, org_id, org_name;
    RETURN;
  END IF;
  UPDATE public.invites i SET used_at = now(), used_by = v_user_id
  WHERE i.token_hash = p_token_hash;
  -- คนที่เป็นสมาชิกหรือเจ้าของอยู่แล้วคงบทบาทเดิม
  INSERT INTO public.memberships (org_id, user_id, role) VALUES (org_id, v_user_id, 'member')
  ON CONFLICT DO NOTHING;
  result := 'joined';
END;
$$;

-- เจ้าของเอาสมาชิกออก หรือสมาชิกออกเอง ผล: removed หรือ is_owner
CREATE FUNCTION public.remove_member(
  p_hash bytea, p_org_id uuid, p_user_id uuid, OUT result text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_access record;
  v_target_role text;
BEGIN
  PERFORM 1 FROM public.organizations o WHERE o.id = p_org_id FOR NO KEY UPDATE;
  SELECT * INTO v_access FROM public.org_access(p_hash, p_org_id);
  IF v_access.denied IS NOT NULL THEN result := v_access.denied; RETURN; END IF;
  IF v_access.role <> 'owner' AND v_access.user_id IS DISTINCT FROM p_user_id THEN
    result := 'forbidden';
    RETURN;
  END IF;

  SELECT m.role INTO v_target_role FROM public.memberships m
  WHERE m.org_id = p_org_id AND m.user_id = p_user_id;
  IF NOT FOUND THEN result := 'not_found'; RETURN; END IF;
  IF v_target_role = 'owner' THEN result := 'is_owner'; RETURN; END IF;

  DELETE FROM public.memberships m WHERE m.org_id = p_org_id AND m.user_id = p_user_id;
  -- ลิงก์ที่ออกให้คนนี้ก่อนหน้า ต้องพากลับเข้ามาไม่ได้
  DELETE FROM public.invites i
  WHERE i.org_id = p_org_id AND (
    i.used_by = p_user_id
    OR (i.used_at IS NULL AND i.email = (
      SELECT public.normalize_email(u.email) FROM public.users u WHERE u.id = p_user_id
    ))
  );
  result := 'removed';
END;
$$;

CREATE FUNCTION public.clean_up_invites() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  -- ข้ามแถวที่คำขออื่นถืออยู่ เพื่อไม่ให้ติดกันไปมา รอบหน้าจึงลบ
  DELETE FROM public.invites WHERE token_hash IN (
    SELECT i.token_hash FROM public.invites i WHERE i.expires_at <= now() FOR UPDATE SKIP LOCKED
  );
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  public.list_members(bytea, uuid),
  public.list_invites(bytea, uuid),
  public.create_invite(bytea, uuid, text, bytea, integer),
  public.cancel_invite(bytea, uuid, uuid),
  public.read_invite(bytea, bytea),
  public.accept_invite(bytea, bytea),
  public.remove_member(bytea, uuid, uuid),
  public.clean_up_invites()
TO shiproom_app;
