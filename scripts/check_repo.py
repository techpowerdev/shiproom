"""ตรวจลิงก์ในเอกสาร ไฟล์ลับที่หลุดเข้า Git และขอบเขตของงานสำรองข้อมูล"""

import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote

LINK = re.compile(r"\]\(([^)\s]+)\)")
CODE = re.compile(r"```.*?```|`[^`\n]*`", re.S)
BACKUP_WORKFLOW = "backup.yml"
BACKUP_TRIGGERS = {"schedule", "workflow_dispatch"}
SECRET_SUFFIXES = {".age", ".dump", ".key"}
AGENT_TOKEN = re.compile(rb"shiproom_agent_[A-Za-z0-9_-]{43}")


def broken_links(path):
    text = CODE.sub("", path.read_text(encoding="utf-8"))
    for link in LINK.findall(text):
        target = unquote(link.split("#")[0])
        if target and not re.match(r"[a-z]+:", target) and not (path.parent / target).exists():
            yield f"{path}: ลิงก์เสีย {link}"


def is_secret_file(path):
    return (path.name.startswith(".env") and path.name != ".env.example") or path.suffix in SECRET_SUFFIXES


def workflow_problems(path):
    """งานสำรองถือรหัสที่อ่านได้ทุกองค์กร จึงห้าม workflow อื่นหรือตัวกระตุ้นอื่นเข้าถึง"""
    raw = path.read_text(encoding="utf-8")
    text = re.sub(r"(^|\s)#.*", "", raw)
    # สองตัวนี้รันในบริบทของกิ่งหลัก แต่คนนอกเป็นคนเริ่มได้
    for trigger in ("pull_request_target", "workflow_run"):
        if trigger in raw:
            yield f"{path}: ห้ามใช้ {trigger}"
    if path.name != BACKUP_WORKFLOW:
        if re.search(r"\benvironment\b", raw):
            yield f"{path}: ใช้ environment ได้เฉพาะใน {BACKUP_WORKFLOW}"
        return
    block = re.search(r"^on:\n((?:[ \t]+.*\n|\n)+)", text, re.M)
    triggers = {line.split(":")[0].strip() for line in re.findall(r"^ {1,2}\S.*", block[1], re.M)} if block else set()
    if triggers != BACKUP_TRIGGERS:
        yield f"{path}: ตัวกระตุ้นต้องมีแค่ {' และ '.join(sorted(BACKUP_TRIGGERS))}"
    for word, pattern in {"services": r"\bservices\b", "cache": r"(?<!-)\bcache\b", "artifact": "artifact"}.items():
        if re.search(pattern, text):
            yield f"{path}: ห้ามใช้ {word}"


def check_files(paths):
    problems = []
    for path in paths:
        if is_secret_file(path):
            problems.append(f"{path}: ห้ามเก็บไฟล์นี้ใน Git")
        if path.is_file() and AGENT_TOKEN.search(path.read_bytes()):
            problems.append(f"{path}: มี token ของ agent ให้ออก token ใหม่ทันที เพราะลบจาก Git แล้วยังอยู่ในประวัติ")
        if path.suffix == ".md" and path.exists():
            problems += broken_links(path)
        if path.parent.name == "workflows" and path.suffix in {".yml", ".yaml"} and path.exists():
            problems += workflow_problems(path)
    return problems


def main():
    output = subprocess.run(["git", "ls-files", "-z"], capture_output=True, check=True, text=True)
    problems = check_files([Path(name) for name in output.stdout.split("\0") if name])
    if problems:
        sys.exit("\n".join(problems))
    print("โครง repo ถูกต้อง")


if __name__ == "__main__":
    main()
