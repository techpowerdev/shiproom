-- บอกตัววางแผนว่าโปรเจกต์หนึ่งอยู่ในองค์กรเดียว (qa/001)
-- ย้อนกลับ: ลบ statistics cards_project_org ข้อมูลไม่เปลี่ยน

-- ถ้าไม่บอก ตัววางแผนคิดว่า org_id กับ project_id ไม่เกี่ยวกัน จึงคาดว่าแต่ละโปรเจกต์มีการ์ดราวหนึ่งใบ
-- แล้วเลือก index ที่ไม่มี id ได้ การหาอีกใบของคู่และการตรวจ foreign key ของประวัติจึงไล่ทั้งโปรเจกต์ต่อหนึ่งใบ
CREATE STATISTICS public.cards_project_org (dependencies)
  ON org_id, project_id FROM public.cards;
-- มีผลหลังเก็บสถิติครั้งถัดไป จึงเก็บทันที
ANALYZE public.cards;
