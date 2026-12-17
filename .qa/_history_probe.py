import os
import sqlite3

BASE = os.path.join(os.environ["APPDATA"], "com.qoder.app.stable")

for name in ("chat-session-turn-payload-buffer.sqlite", "main.sqlite"):
    path = os.path.join(BASE, name)
    print("=" * 20, name)
    try:
        con = sqlite3.connect("file:{}?mode=ro".format(path.replace("\\", "/")), uri=True)
    except Exception as exc:
        print("  open failed:", exc)
        continue
    try:
        rows = con.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        ).fetchall()
        for (t,) in rows:
            try:
                n = con.execute('SELECT COUNT(*) FROM "%s"' % t).fetchone()[0]
            except Exception as exc:
                n = "?"
            print("  %-40s %s" % (t, n))
    except Exception as exc:
        print("  read failed:", exc)
    finally:
        con.close()
