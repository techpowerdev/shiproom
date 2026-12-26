-- รันครั้งเดียวต่อฐานข้อมูล ด้วยบัญชีเจ้าของฐานข้อมูล ก่อนรัน migration
-- เปลี่ยนรหัสผ่านทั้งสองก่อนรัน และเก็บในที่เก็บความลับเท่านั้น
-- ต้องสร้างด้วย SQL เพราะบัญชีที่สร้างจากหน้าเว็บของ Neon ข้าม RLS ได้

CREATE ROLE shiproom_migrate LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD 'CHANGE_ME_MIGRATE';
CREATE ROLE shiproom_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD 'CHANGE_ME_APP';

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO shiproom_migrate;
GRANT USAGE ON SCHEMA public TO shiproom_app;
