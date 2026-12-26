import tempfile
import unittest
from pathlib import Path

from check_pr import check_pull_request
from check_repo import check_files

BODY = """## ผลตามเกณฑ์

| เกณฑ์ | ผล | หลักฐาน |
|---|---|---|
| AC-1 | ผ่าน | เทสต์ move-card |

## วิธีลอง
ลากการ์ด

## ยังไม่ได้ทดสอบ
ไม่มี

## จุดที่ต่างจากสเปก
ไม่มี
"""
TITLE = "feat(board): ย้ายการ์ด [board/001]"


class ChecksTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        spec = self.root / "docs/features/board/001-move-cards/spec.md"
        spec.parent.mkdir(parents=True)
        spec.write_text("# 001\n\nสถานะ: Approved | ฟีเจอร์: FR-01\n", encoding="utf-8")
        self.spec = spec

    def check(self, title=TITLE, body=BODY, labels=(), draft=False, base="develop", head="work"):
        return check_pull_request(title, body, labels, draft, base, head, self.root)

    def test_complete_pr_passes(self):
        self.assertEqual(self.check(), [])

    def test_bad_title_fails(self):
        self.assertEqual(len(self.check(title="ย้ายการ์ด")), 1)

    def test_missing_spec_fails(self):
        self.assertEqual(len(self.check(title="feat(board): ย้ายการ์ด [board/002]")), 1)

    def test_feature_needs_spec_unless_green(self):
        self.assertEqual(len(self.check(title="fix: แก้คำผิด")), 1)
        self.assertEqual(self.check(title="fix: แก้คำผิด", body="", labels=["risk:green"]), [])

    def test_chore_does_not_need_spec(self):
        self.assertEqual(self.check(title="chore: ตั้งโครงโปรเจกต์"), [])

    def test_unfilled_template_fails(self):
        template = Path(__file__).parent.parent / ".github/pull_request_template.md"
        body = template.read_text(encoding="utf-8")
        self.assertEqual(len(self.check(body=body)), 4)

    def test_draft_checks_title_only(self):
        self.assertEqual(self.check(body="", draft=True), [])
        self.assertEqual(len(self.check(title="ร่าง", body="", draft=True)), 1)

    def test_unapproved_spec_only_passes_as_draft(self):
        self.spec.write_text("# 001\n\nสถานะ: Draft | ฟีเจอร์: FR-01\n", encoding="utf-8")
        self.assertEqual(len(self.check()), 1)
        self.assertEqual(self.check(draft=True), [])

    def test_main_accepts_only_release_and_hotfix(self):
        self.assertEqual(len(self.check(base="main")), 1)
        self.assertEqual(self.check(base="main", head="hotfix/login"), [])
        self.assertEqual(self.check(title="ปล่อยรุ่น", body="", base="main", head="develop"), [])

    def test_repo_reports_broken_link_and_env(self):
        page = self.root / "page.md"
        page.write_text("[ดี](docs) [เสีย](none.md) `[ข้าม](x.md)`", encoding="utf-8")
        problems = check_files([page, self.root / ".env.local", self.root / ".env.example"])
        self.assertEqual(len(problems), 2)

    def check_workflow(self, name, text):
        page = self.root / "workflows" / name
        page.parent.mkdir(exist_ok=True)
        page.write_text(text, encoding="utf-8")
        return len(check_files([page]))

    def test_backup_workflow_in_repo_passes(self):
        folder = Path(__file__).parent.parent / ".github/workflows"
        self.assertIn(folder / "backup.yml", list(folder.iterdir()))
        self.assertEqual(check_files(sorted(folder.iterdir())), [])

    def test_backup_workflow_rejects_other_triggers_and_leaks(self):
        good = "on:\n  schedule:\n    - cron: x\n  workflow_dispatch:\njobs:\n  a:\n"
        self.assertEqual(self.check_workflow("backup.yml", good), 0)
        self.assertEqual(self.check_workflow("backup.yml", good.replace("jobs", "  push:\njobs")), 1)
        self.assertEqual(self.check_workflow("backup.yml", good.replace("jobs", "  push :\njobs")), 1)
        self.assertEqual(self.check_workflow("backup.yml", "on: [push, schedule]\n"), 1)
        for extra in ("    services:\n", "    with: { cache: npm }\n", "    uses: actions/upload-artifact@x\n"):
            self.assertEqual(self.check_workflow("backup.yml", good + extra), 1)

    def test_other_workflows_cannot_reach_backup_secrets(self):
        self.assertEqual(self.check_workflow("ci.yml", "on: pull_request\njobs:\n  a: {}\n"), 0)
        self.assertEqual(self.check_workflow("ci.yml", "on: push\njobs: { a: { environment: backup } }\n"), 1)
        self.assertEqual(self.check_workflow("ci.yml", 'a: { name: "x #1", environment: backup }\n'), 1)
        self.assertEqual(self.check_workflow("x.yaml", "on: pull_request_target\n"), 1)
        self.assertEqual(self.check_workflow("x.yaml", "on:\n  workflow_run:\n"), 1)

    def test_agent_token_is_secret(self):
        page = self.root / "notes.txt"
        page.write_text("Bearer shiproom_agent_" + "a-_9" * 10 + "xyz", encoding="utf-8")
        problems = check_files([page])
        self.assertEqual(len(problems), 1)
        self.assertNotIn("a-_9", problems[0])
        page.write_text("shiproom_agent_<token>", encoding="utf-8")
        self.assertEqual(check_files([page]), [])

    def test_backup_files_are_secret(self):
        self.assertEqual(len(check_files([Path("a.tar.age"), Path("b.dump"), Path("c.key")])), 3)


if __name__ == "__main__":
    unittest.main()
