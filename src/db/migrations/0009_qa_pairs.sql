-- การ์ด QA ผูกกับงานสร้างที่ต้องตรวจ (qa/001)
-- ย้อนกลับ: ลบ index one_qa_per_build และคอลัมน์ checks_card_id ความสัมพันธ์จะหาย
-- ก่อนลบต้องตัดสินก่อนว่าจะทำอย่างไรกับการ์ด QA ที่เหลือ

-- เปลี่ยนไม่ได้หลังสร้าง จึงไม่ให้สิทธิ์ UPDATE และการลบไม่ล้างค่านี้ กู้คืนแล้วจึงได้คู่เดิม
-- แอปตรวจก่อนเขียนว่าใบที่ชี้เป็นงานสร้าง
ALTER TABLE public.cards
  ADD COLUMN checks_card_id uuid,
  ADD FOREIGN KEY (org_id, project_id, checks_card_id)
    REFERENCES public.cards (org_id, project_id, id),
  ADD CHECK ((type = 'qa') = (checks_card_id IS NOT NULL));

-- งานสร้างหนึ่งใบมีการ์ด QA ที่ใช้อยู่ได้ใบเดียว
CREATE UNIQUE INDEX one_qa_per_build ON public.cards (org_id, project_id, checks_card_id)
  WHERE deleted_at IS NULL;
