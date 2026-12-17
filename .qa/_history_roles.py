import os
import sqlite3

path = os.path.join(os.environ["APPDATA"], "com.qoder.app.stable", "main.sqlite")
con = sqlite3.connect("file:{}?mode=ro".format(path.replace("\\", "/")), uri=True)

print("roles/subtypes:")
for r in con.execute(
        "SELECT role, subtype, COUNT(*), SUM(LENGTH(payload_json)) "
        "FROM chat_session_messages GROUP BY role, subtype ORDER BY 3 DESC"):
    print("   %-14s %-24s %6s  %12s" % tuple(str(x) for x in r))

print("segment text volume:", con.execute(
    "SELECT COUNT(*), SUM(LENGTH(text)) FROM chat_session_search_segments").fetchone())

print("segments per role (joined):")
for r in con.execute(
        "SELECT m.role, COUNT(DISTINCT s.message_id), SUM(LENGTH(s.text)) "
        "FROM chat_session_search_segments s JOIN chat_session_messages m "
        "ON m.message_id = s.message_id GROUP BY m.role"):
    print("   ", r)

print("user-text total (payload parts):")
n, tot = con.execute(
    "SELECT COUNT(*), COALESCE(SUM(LENGTH(payload_json)),0) FROM chat_session_messages "
    "WHERE role='user'").fetchone()
print("   user msgs:", n, "payload bytes:", tot)
n, tot = con.execute(
    "SELECT COUNT(*), COALESCE(SUM(LENGTH(payload_json)),0) FROM chat_session_messages "
    "WHERE role='assistant'").fetchone()
print("   assistant msgs:", n, "payload bytes:", tot)
con.close()
