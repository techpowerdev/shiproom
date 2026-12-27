-- อ่านประวัติการ์ด (board/003)
-- ย้อนกลับ: REVOKE SELECT บนคอลัมน์เดียวกัน ข้อมูลไม่เปลี่ยน

-- ไม่ให้อ่าน actor_id เพราะหน้าประวัติไม่ใช้
GRANT SELECT (org_id, project_id, id, card_id, actor_kind, actor_name, action, detail, at)
  ON public.events TO shiproom_app;
