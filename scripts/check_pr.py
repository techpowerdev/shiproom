"""ตรวจกิ่งปลายทาง ชื่อ PR แบบฟอร์ม และสเปกที่อ้างถึง ใช้ใน GitHub Actions"""

import json
import os
import re
import sys
from pathlib import Path

TITLE = re.compile(
    r"^(?P<type>feat|fix|refactor|perf|docs|test|build|ci|chore)"
    r"(?:\([a-z0-9-]+\))?: \S.*?"
    r"(?: \[(?P<feature>[a-z0-9-]+)/(?P<number>\d{3})\])?$"
)
NEEDS_SPEC = {"feat", "fix", "refactor", "perf"}
DRAFT_SPEC = re.compile(r"^สถานะ:\s*Draft\b", re.M)
SECTIONS = ["ผลตามเกณฑ์", "วิธีลอง", "ยังไม่ได้ทดสอบ", "จุดที่ต่างจากสเปก"]


def sections_of(body):
    text = re.sub(r"<!--.*?-->", "", body.replace("\r\n", "\n"), flags=re.S)
    sections = {}
    for part in re.split(r"^## ", text, flags=re.M)[1:]:
        heading, _, content = part.partition("\n")
        sections[heading.strip()] = content.strip()
    return sections


def check_evidence(section):
    lines = [line.strip() for line in section.splitlines()]
    rows = [line for line in lines if line.startswith("|")][2:]
    if not rows:
        return ['ตาราง "ผลตามเกณฑ์" ยังไม่มีแถว']
    for row in rows:
        cells = [cell.strip() for cell in re.split(r"(?<!\\)\|", row)[1:-1]]
        if len(cells) < 3 or not all(cells):
            return ['ตาราง "ผลตามเกณฑ์" ต้องมีเกณฑ์ ผล และหลักฐานทุกแถว']
    return []


def check_pull_request(title, body, labels, draft, base, head, root):
    # PR ปล่อยรุ่นรวมหลายงานที่ผ่านการตรวจแล้ว
    if base == "main" and head == "develop":
        return []
    problems = []
    if base == "main" and not head.startswith("hotfix/"):
        problems.append("main รับเฉพาะ PR จาก develop หรือ hotfix/* ให้เปลี่ยนปลายทางเป็น develop")
    green = "risk:green" in labels
    match = TITLE.match(title)
    if not match:
        problems.append("ชื่อ PR ต้องเป็นแบบ feat(board): ย้ายการ์ดข้ามคอลัมน์ [board/001]")
    elif match["number"]:
        pattern = f"docs/features/{match['feature']}/{match['number']}-*/spec.md"
        specs = list(Path(root).glob(pattern))
        if not specs:
            problems.append(f"ไม่พบสเปก {pattern}")
        elif not draft and any(DRAFT_SPEC.search(s.read_text(encoding="utf-8")) for s in specs):
            problems.append("สเปกยังเป็น Draft ต้องให้เจ้าของโปรเจกต์อนุมัติก่อน")
    elif match["type"] in NEEDS_SPEC and not green:
        problems.append("งานนี้ต้องอ้างสเปกท้ายชื่อ PR เช่น [board/001] หรือติดป้าย risk:green")

    if green or draft:
        return problems
    sections = sections_of(body)
    problems += [f'หัวข้อ "{name}" ว่างหรือหายไป' for name in SECTIONS if not sections.get(name)]
    if sections.get(SECTIONS[0]):
        problems += check_evidence(sections[SECTIONS[0]])
    return problems


def main():
    # อ่านจากไฟล์ event แทนการแทรกค่าใน workflow เพราะชื่อและคำอธิบาย PR เป็นข้อความที่คนนอกเขียนได้
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as file:
        pr = json.load(file)["pull_request"]
    # กิ่งจาก fork ตั้งชื่อว่า develop ได้ จึงไม่นับเป็นกิ่งของ repo นี้
    same_repo = pr["head"]["repo"] and pr["head"]["repo"]["full_name"] == pr["base"]["repo"]["full_name"]
    problems = check_pull_request(
        title=pr["title"],
        body=pr["body"] or "",
        labels=[label["name"] for label in pr["labels"]],
        draft=pr["draft"],
        base=pr["base"]["ref"],
        head=pr["head"]["ref"] if same_repo else "",
        root=".",
    )
    if problems:
        sys.exit("\n".join(problems))
    print("แบบฟอร์ม PR ครบ")


if __name__ == "__main__":
    main()
