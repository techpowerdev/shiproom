"""ตรวจลิงก์ในเอกสาร และไฟล์ .env ที่หลุดเข้า Git"""

import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote

LINK = re.compile(r"\]\(([^)\s]+)\)")
CODE = re.compile(r"```.*?```|`[^`\n]*`", re.S)


def broken_links(path):
    text = CODE.sub("", path.read_text(encoding="utf-8"))
    for link in LINK.findall(text):
        target = unquote(link.split("#")[0])
        if target and not re.match(r"[a-z]+:", target) and not (path.parent / target).exists():
            yield f"{path}: ลิงก์เสีย {link}"


def is_secret_file(path):
    return path.name.startswith(".env") and path.name != ".env.example"


def check_files(paths):
    problems = []
    for path in paths:
        if is_secret_file(path):
            problems.append(f"{path}: ห้ามเก็บไฟล์นี้ใน Git")
        if path.suffix == ".md" and path.exists():
            problems += broken_links(path)
    return problems


def main():
    output = subprocess.run(["git", "ls-files", "-z"], capture_output=True, check=True, text=True)
    problems = check_files([Path(name) for name in output.stdout.split("\0") if name])
    if problems:
        sys.exit("\n".join(problems))
    print("โครง repo ถูกต้อง")


if __name__ == "__main__":
    main()
