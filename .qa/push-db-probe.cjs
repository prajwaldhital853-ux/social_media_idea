const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const secret = fs.readFileSync(path.join(os.homedir(), '.config', 'neptech', 'secrets.md'), 'utf8');
const line = secret.split(/\r?\n/).find(l => l.startsWith('render_database_url_external:'));
const url = line.split(':').slice(1).join(':').trim();

const py = path.join('D:', 'social_medial', 'backend', '.venv', 'Scripts', 'python.exe');
const script = [
  'import sys, psycopg',
  'def q(g, sql, label):',
  '    try:',
  '        g.execute(sql)',
  '        for r in g.fetchall(): print(label, r)',
  '    except Exception as e:',
  '        print("ERR", label, type(e).__name__, str(e)[:120])',
  '        conn.rollback()',
  'with psycopg.connect(sys.argv[1], connect_timeout=15) as conn, conn.cursor() as g:',
  '    q(g, "select column_name from information_schema.columns where table_name=\'notifications_pushdevice\' order by ordinal_position", "COL")',
  '    q(g, "select count(*) from notifications_pushdevice", "DEVCOUNT")',
  '    q(g, "select id, user_id, platform, sound, fails, left(token,26), created_at from notifications_pushdevice order by created_at desc limit 20", "DEV")',
  '    q(g, "select kind, count(*) from notifications_notification group by kind order by 2 desc", "KIND")',
  '    q(g, "select id, recipient_id, kind, target_type, created_at from notifications_notification order by created_at desc limit 8", "NOTE")',
  '    q(g, "select id, username from accounts_user order by id limit 6", "USER")',
].join('\n');
try {
  console.log(execFileSync(py, ['-c', script, url], { encoding: 'utf8' }));
} catch (e) {
  console.log('FAILED', e.stdout || '', e.stderr || '');
}
