import fs from 'fs';

const txt = fs.readFileSync('C:/Users/Dell/.config/neptech/secrets.md', 'utf8');
const lines = txt.split(/\r?\n/);
const idx = lines.findIndex((l) => /uptime/i.test(l));
if (idx < 0) { console.log('no UptimeRobot entry'); process.exit(0); }

let key = null;
for (let i = idx; i < Math.min(idx + 10, lines.length); i++) {
  const m = lines[i].match(/api_key:\s*([A-Za-z0-9_-]+)/);
  if (m) { key = m[1]; break; }
}
console.log('key found:', key ? 'yes (length ' + key.length + ')' : 'no');
if (!key) process.exit(0);

const post = async (url, body) => {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
    body: new URLSearchParams({ ...body, api_key: key, format: 'json' }),
  });
  let j;
  try { j = await r.json(); } catch { j = { stat: 'bad-http', http: r.status }; }
  return j;
};

const show = (o) => JSON.stringify(o).slice(0, 300);

const d = await post('https://api.uptimerobot.com/v2/getMonitors', {
  custom_uptime_ratio: '1-7-30',
  all_time_uptime_ratio: '1',
  average_response_time: '1',
});
if (d.stat !== 'ok') { console.log('monitors:', show(d.error || d)); process.exit(0); }
for (const m of d.monitors) {
  const status = { 1: 'paused', 2: 'up', 8: 'seems down', 9: 'down' }[m.status] || m.status;
  const [u1, u7, u30] = String(m.custom_uptime_ratio || '').split('-');
  console.log(`- ${m.friendly_name} | ${status} | uptime 1d ${u1}% 7d ${u7}% 30d ${u30}% | all-time ${m.all_time_uptime_ratio}% | avg response ${m.average_response_time} ms | check every ${m.interval}s`);
}
if (d.monitors.length) console.log('raw fields:', Object.keys(d.monitors[0]).join(', '));
