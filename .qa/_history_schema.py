import os
import sqlite3

path = os.path.join(os.environ["APPDATA"], "com.qoder.app.stable", "main.sqlite")
con = sqlite3.connect("file:{}?mode=ro".format(path.replace("\\", "/")), uri=True)

for t in ("chat_session_messages", "turn_file_change_sets", "turn_file_change_files",
          "chat_session_search_segments", "chat_session_input_receipts"):
    print("=" * 30, t)
    for r in con.execute('PRAGMA table_info("%s")' % t):
        print("   %-30s %s" % (r[1], r[2]))

print("=" * 30, "volume")
print(con.execute(
    "SELECT COUNT(*), SUM(LENGTH(payload_json)) FROM chat_session_messages").fetchone())
print(con.execute(
    "SELECT session_id, COUNT(*), SUM(LENGTH(payload_json)) FROM chat_session_messages "
    "GROUP BY session_id ORDER BY 3 DESC").fetchall())
print("=" * 30, "sample payload")
row = con.execute(
    "SELECT payload_json FROM chat_session_messages WHERE LENGTH(payload_json) > 200 LIMIT 1"
).fetchone()
print(str(row[0])[:1500])
con.close()
