import re
import zipfile

path = r"D:\NepTech_Social_Platform_Development_Agreement_v6 (2).docx"
with zipfile.ZipFile(path) as z:
    xml = z.read("word/document.xml").decode("utf-8")

# Paragraph boundaries become newlines, then strip every remaining tag.
text = re.sub(r"</w:p>", "\n", xml)
text = re.sub(r"<[^>]+>", "", text)
text = re.sub(r"\n{2,}", "\n", text)

lines = [l.strip() for l in text.split("\n") if l.strip()]
for i, line in enumerate(lines):
    if re.search(r"backup|back up|disaster|recover", line, re.I):
        print(f"[{i}] {line}")
