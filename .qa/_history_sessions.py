import os
import sqlite3
import textwrap

path = os.path.join(os.environ["APPDATA"], "com.qoder.app.stable", "main.sqlite")
con = sqlite3.connect("file:{}?mode=ro".format(path.replace("\\", "/")), uri=True)
con.row_factory = sqlite3.Row


def cols(table):
    return [r["name"] for r in con.execute('PRAGMA table_info("%s")' % table)]


print("chat_sessions cols:", cols("chat_sessions"))
print("chat_session_recaps cols:", cols("chat_session_recaps"))
print()

for s in con.execute("SELECT session_id, title, cwd, git_branch, model, conversation_mode, created_at, updated_at, message_envelope_version FROM chat_sessions ORDER BY created_at"):
    print("-" * 70)
    for k in s.keys():
        print("  %-24s %s" % (k, s[k]))

print("=" * 70)
print("RECAPS")
for r in con.execute("SELECT session_id, text, updated_at FROM chat_session_recaps"):
    print("-" * 70)
    print("  session %s  at %s" % (r[0], r[2]))
    print(textwrap.fill(str(r[1])[:1200], width=100))
con.close()
