-- agent และ token (agent-mcp/001)
-- ย้อนกลับ: ลบฟังก์ชันในไฟล์นี้ แล้วลบตาราง agent_tokens และ agents ต้องเพิ่ม agent ใหม่ทั้งหมด

CREATE TABLE public.agents (
  org_id uuid NOT NULL,
  project_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- เก็บแถวไว้หลังเอาออก เพราะประวัติต้องรู้ว่าใครทำ
  removed_at timestamptz,
  PRIMARY KEY (org_id, project_id, id),
  FOREIGN KEY (org_id, project_id) REFERENCES public.projects (org_id, id)
);
CREATE UNIQUE INDEX agents_one_active_name ON public.agents (org_id, project_id, lower(name))
  WHERE removed_at IS NULL;
CREATE INDEX agents_by_created_by ON public.agents (created_by) WHERE created_by IS NOT NULL;

-- แยกจาก agents เพื่อให้งานสำรองข้ามเนื้อหาได้ทั้งตาราง token เก่าจึงไม่กลับมาหลังกู้
CREATE TABLE public.agent_tokens (
  org_id uuid NOT NULL,
  project_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '90 days',
  last_used_at timestamptz,
  -- หนึ่ง token ต่อ agent
  PRIMARY KEY (org_id, project_id, agent_id),
  FOREIGN KEY (org_id, project_id, agent_id) REFERENCES public.agents (org_id, project_id, id)
);

-- แอปไม่ได้สิทธิ์ตรงบนสองตารางนี้ RLS จึงเป็นอีกชั้นเผื่อมีการให้สิทธิ์ในอนาคต
ALTER TABLE public.agents ENABLE ROW LEVEL SECURITY;
CREATE POLICY agents_same_org ON public.agents
  USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

ALTER TABLE public.agent_tokens ENABLE ROW LEVEL SECURITY;
CREATE POLICY agent_tokens_same_org ON public.agent_tokens
  USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- ฟังก์ชันที่รับแฮช session คืน signed_out, not_found หรือ forbidden เมื่อทำไม่ได้ แบบเดียวกับคำเชิญ

-- ตัวช่วยภายใน แอปเรียกตรงไม่ได้ คืนเหตุผลที่ปฏิเสธ หรือค่าว่างเมื่อเป็นเจ้าของและได้ล็อกโปรเจกต์แล้ว
-- ต้องเป็น VOLATILE เพื่อให้คำสั่งหลังได้ล็อกเห็นผลของคำขอก่อนหน้า
-- ไม่ล็อกแถวขององค์กร เพราะการเอาสมาชิกออกล็อกโปรเจกต์ก่อนองค์กร
CREATE FUNCTION public.lock_project_as_owner(
  p_hash bytea, p_org_id uuid, p_project_id uuid, OUT user_id uuid, OUT denied text
)
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_access record;
BEGIN
  -- ตรวจก่อนล็อก คนไม่มีสิทธิ์จึงทำให้คำสั่งอื่นของโปรเจกต์รอไม่ได้
  SELECT * INTO v_access FROM public.org_access(p_hash, p_org_id);
  IF v_access.denied IS NOT NULL THEN denied := v_access.denied; RETURN; END IF;
  IF v_access.role <> 'owner' THEN denied := 'forbidden'; RETURN; END IF;

  PERFORM 1 FROM public.projects p
  WHERE p.org_id = p_org_id AND p.id = p_project_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN denied := 'not_found'; RETURN; END IF;

  -- ผู้สั่งอาจออกจากระบบระหว่างที่รอล็อก
  SELECT * INTO v_access FROM public.org_access(p_hash, p_org_id);
  IF v_access.denied IS NOT NULL THEN denied := v_access.denied; RETURN; END IF;
  IF v_access.role <> 'owner' THEN denied := 'forbidden'; RETURN; END IF;
  user_id := v_access.user_id;
END;
$$;

CREATE FUNCTION public.list_agents(
  p_hash bytea, p_org_id uuid, p_project_id uuid, OUT result text, OUT agents jsonb
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.denied INTO result FROM public.org_access(p_hash, p_org_id) a;
  IF result IS NOT NULL THEN RETURN; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.projects p WHERE p.org_id = p_org_id AND p.id = p_project_id
  ) THEN
    result := 'not_found';
    RETURN;
  END IF;
  result := 'ok';
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', a.id, 'name', a.name, 'token_created_at', t.created_at,
      'token_expires_at', t.expires_at, 'last_used_at', t.last_used_at
    ) ORDER BY a.created_at, a.id
  ), '[]') INTO agents
  FROM public.agents a
  LEFT JOIN public.agent_tokens t
    ON t.org_id = a.org_id AND t.project_id = a.project_id AND t.agent_id = a.id
  WHERE a.org_id = p_org_id AND a.project_id = p_project_id AND a.removed_at IS NULL;
END;
$$;

-- ผล: created, name_taken หรือ limit
CREATE FUNCTION public.create_agent(
  p_hash bytea, p_org_id uuid, p_project_id uuid, p_name text, p_token_hash bytea, p_limit integer,
  OUT result text, OUT agent_id uuid, OUT token_expires_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lock record;
  v_active_count integer;
  v_is_taken boolean;
BEGIN
  SELECT * INTO v_lock FROM public.lock_project_as_owner(p_hash, p_org_id, p_project_id);
  IF v_lock.denied IS NOT NULL THEN result := v_lock.denied; RETURN; END IF;

  SELECT count(*), coalesce(bool_or(lower(a.name) = lower(p_name)), false)
  INTO v_active_count, v_is_taken
  FROM public.agents a
  WHERE a.org_id = p_org_id AND a.project_id = p_project_id AND a.removed_at IS NULL;
  IF v_is_taken THEN result := 'name_taken'; RETURN; END IF;
  IF v_active_count >= p_limit THEN result := 'limit'; RETURN; END IF;

  INSERT INTO public.agents AS a (org_id, project_id, name, created_by)
  VALUES (p_org_id, p_project_id, p_name, v_lock.user_id)
  RETURNING a.id INTO agent_id;
  INSERT INTO public.agent_tokens AS t (org_id, project_id, agent_id, token_hash)
  VALUES (p_org_id, p_project_id, create_agent.agent_id, p_token_hash)
  RETURNING t.expires_at INTO token_expires_at;
  result := 'created';
END;
$$;

-- ผล: replaced
CREATE FUNCTION public.replace_agent_token(
  p_hash bytea, p_org_id uuid, p_project_id uuid, p_agent_id uuid, p_token_hash bytea,
  OUT result text, OUT agent_name text, OUT token_expires_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lock record;
BEGIN
  SELECT * INTO v_lock FROM public.lock_project_as_owner(p_hash, p_org_id, p_project_id);
  IF v_lock.denied IS NOT NULL THEN result := v_lock.denied; RETURN; END IF;

  SELECT a.name INTO agent_name FROM public.agents a
  WHERE a.org_id = p_org_id AND a.project_id = p_project_id AND a.id = p_agent_id
    AND a.removed_at IS NULL;
  IF NOT FOUND THEN result := 'not_found'; RETURN; END IF;

  DELETE FROM public.agent_tokens t
  WHERE t.org_id = p_org_id AND t.project_id = p_project_id AND t.agent_id = p_agent_id;
  INSERT INTO public.agent_tokens AS t (org_id, project_id, agent_id, token_hash)
  VALUES (p_org_id, p_project_id, p_agent_id, p_token_hash)
  RETURNING t.expires_at INTO token_expires_at;
  result := 'replaced';
END;
$$;

-- ผล: removed
CREATE FUNCTION public.remove_agent(
  p_hash bytea, p_org_id uuid, p_project_id uuid, p_agent_id uuid, OUT result text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_lock record;
BEGIN
  SELECT * INTO v_lock FROM public.lock_project_as_owner(p_hash, p_org_id, p_project_id);
  IF v_lock.denied IS NOT NULL THEN result := v_lock.denied; RETURN; END IF;

  UPDATE public.agents a SET removed_at = now()
  WHERE a.org_id = p_org_id AND a.project_id = p_project_id AND a.id = p_agent_id
    AND a.removed_at IS NULL;
  IF NOT FOUND THEN result := 'not_found'; RETURN; END IF;
  DELETE FROM public.agent_tokens t
  WHERE t.org_id = p_org_id AND t.project_id = p_project_id AND t.agent_id = p_agent_id;
  result := 'removed';
END;
$$;

-- ทางเข้าของ agent ก่อนรู้องค์กร ไม่มีแถวเมื่อ token ใช้ไม่ได้ ไม่ว่าเพราะอะไร
CREATE FUNCTION public.authenticate_agent(p_token_hash bytea)
RETURNS TABLE (org_id uuid, project_id uuid, agent_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- เขียนอย่างมากทุก 5 นาที คำขอส่วนใหญ่จึงไม่มีการเขียน
  UPDATE public.agent_tokens t SET last_used_at = now()
  WHERE t.token_hash = p_token_hash AND t.expires_at > now()
    AND (t.last_used_at IS NULL OR t.last_used_at < now() - interval '5 minutes');

  RETURN QUERY
  SELECT t.org_id, t.project_id, t.agent_id
  FROM public.agent_tokens t
  JOIN public.agents a
    ON a.org_id = t.org_id AND a.project_id = t.project_id AND a.id = t.agent_id
  WHERE t.token_hash = p_token_hash AND t.expires_at > now() AND a.removed_at IS NULL;
END;
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  public.list_agents(bytea, uuid, uuid),
  public.create_agent(bytea, uuid, uuid, text, bytea, integer),
  public.replace_agent_token(bytea, uuid, uuid, uuid, bytea),
  public.remove_agent(bytea, uuid, uuid, uuid),
  public.authenticate_agent(bytea)
TO shiproom_app;
