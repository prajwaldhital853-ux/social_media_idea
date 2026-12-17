import os
import re
import json
import sqlite3
from datetime import datetime

BASE = os.path.join(os.environ["APPDATA"], "com.qoder.app.stable", "main.sqlite")
OUT = r"D:\social_medial\.qa\_handoff_dump.txt"
con = sqlite3.connect("file:{}?mode=ro".format(BASE.replace("\\", "/")), uri=True)


def ts(ms):
    if not ms:
        return "?"
    return datetime.fromtimestamp(ms / 1000).strftime("%m-%d %H:%M")


def clean(s, cap):
    if s is None:
        return ""
    s = re.sub(r"\s+", " ", str(s)).strip()
    return s if len(s) <= cap else s[:cap] + " ..."


sessions = con.execute(
    "SELECT session_id, title, cwd, git_branch, model, created_at, updated_at "
    "FROM chat_sessions ORDER BY created_at").fetchall()

seg = {}
for mid, pos, text in con.execute(
        "SELECT message_id, position, text FROM chat_session_search_segments "
        "ORDER BY message_id, position"):
    seg.setdefault(mid, []).append(text or "")

msgs = con.execute(
    "SELECT session_id, message_id, role, sequence, turn_id, created_at, "
    "is_compaction_boundary FROM chat_session_messages ORDER BY session_id, sequence").fetchall()
by_sess = {}
for m in msgs:
    by_sess.setdefault(m[0], []).append(m)

with open(OUT, "w", encoding="utf-8") as fh:
    for sid, title, cwd, branch, model, created, updated in sessions:
        fh.write("\n" + "#" * 90 + "\n")
        fh.write("SESSION %s\n" % sid[:8])
        fh.write("title: %s | cwd: %s | branch: %s | model: %s\n" % (title, cwd, branch, model))
        fh.write("span: %s -> %s | messages: %d\n" % (ts(created), ts(updated), len(by_sess.get(sid, []))))
        fh.write("#" * 90 + "\n")
        for _sid, mid, role, seq, turn, created_at, compaction in by_sess.get(sid, []):
            body = clean("".join(seg.get(mid, [])), 700 if role == "user" else 300)
            if not body:
                continue
            tag = "U" if role == "user" else ("A" if role == "assistant" else "S")
            fh.write("[%s %s #%s] %s\n" % (tag, ts(created_at), seq, body))
        fh.write("\n--- FILES CHANGED (session %s) ---\n" % sid[:8])
        rows = con.execute(
            "SELECT f.path, f.operation, SUM(f.additions), SUM(f.deletions), COUNT(*) "
            "FROM turn_file_change_files f JOIN turn_file_change_sets s "
            "ON s.change_set_id = f.change_set_id WHERE s.session_id = ? "
            "GROUP BY f.path, f.operation ORDER BY 3 DESC, 4 DESC", (sid,)).fetchall()
        for p, op, add, dele, n in rows:
            fh.write("   %-64s %-10s +%-6s -%-6s x%s\n" % (clean(p, 64), op, add, dele, n))
        print("%s  msgs=%-4s changed_paths=%-4s  %s" % (sid[:8], len(by_sess.get(sid, [])), len(rows), title))

print("dump bytes:", os.path.getsize(OUT))
print("lines:", sum(1 for _ in open(OUT, encoding="utf-8")))
con.close()
