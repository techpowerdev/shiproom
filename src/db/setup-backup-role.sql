-- บัญชีสำหรับสำรองข้อมูล (operations/001) อ่านได้ทุกองค์กร แต่แก้อะไรไม่ได้ ห้ามใช้ในแอป
-- รันครั้งเดียวต่อฐานข้อมูล ด้วยบัญชีเจ้าของฐานข้อมูล หลัง setup-roles.sql
-- เปลี่ยน CHANGE_ME_BACKUP เป็นรหัสสุ่มอย่างน้อย 32 ตัวก่อนรัน ถ้าไม่เปลี่ยนจะหยุดโดยไม่สร้างอะไร
-- ย้อนกลับ: ถอนสิทธิ์และ default privileges ด้านล่างในนาม shiproom_migrate แล้ว DROP ROLE shiproom_backup

BEGIN;

DO $$
DECLARE
  v_password text := 'CHANGE_ME_BACKUP';
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'shiproom_backup') THEN
    -- บัญชีที่สร้างจากหน้าเว็บของ Neon แก้ข้อมูลได้ จึงใช้แทนกันไม่ได้
    IF EXISTS (
      SELECT 1 FROM pg_roles r
      WHERE r.rolname = 'shiproom_backup' AND (
        r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR NOT r.rolbypassrls
        OR EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
      )
    ) THEN
      RAISE EXCEPTION 'มีบัญชี shiproom_backup ที่สิทธิ์ไม่ถูกต้องอยู่แล้ว ให้ลบก่อนรัน';
    END IF;
    RAISE NOTICE 'มีบัญชี shiproom_backup อยู่แล้ว รหัสผ่านไม่ถูกเปลี่ยน';
    RETURN;
  END IF;
  IF v_password LIKE 'CHANGE%' OR length(v_password) < 32 THEN
    RAISE EXCEPTION 'เปลี่ยนรหัสตัวอย่างเป็นรหัสสุ่มอย่างน้อย 32 ตัวก่อนรัน';
  END IF;
  -- BYPASSRLS ทำให้สำรองครบทุกองค์กร ถ้าไม่มี pg_dump จะหยุดเองแทนการได้ข้อมูลไม่ครบ
  EXECUTE format(
    'CREATE ROLE shiproom_backup LOGIN NOSUPERUSER BYPASSRLS CONNECTION LIMIT 5 PASSWORD %L',
    v_password
  );
END;
$$;

GRANT USAGE ON SCHEMA public TO shiproom_backup;

-- สิทธิ์บนตารางให้ได้เฉพาะเจ้าของตาราง จึงสวมบัญชีนั้นชั่วคราว
GRANT shiproom_migrate TO CURRENT_USER;
SET LOCAL ROLE shiproom_migrate;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO shiproom_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO shiproom_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO shiproom_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO shiproom_backup;
RESET ROLE;
REVOKE shiproom_migrate FROM CURRENT_USER;

COMMIT;
