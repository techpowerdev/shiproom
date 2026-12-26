-- ฟังก์ชันใหม่ให้ทุกบัญชีเรียกได้เป็นค่าเริ่มต้นของ Postgres ปิดไว้ก่อน แล้วค่อยให้ทีละตัว
-- ย้อนกลับ: ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
