import { spawn } from 'node:child_process';
const CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe', PORT=9335;
const profile=`D:/Temp/cdp-i-${Date.now()}`, url=process.argv[2]||'https://exposing.online/login';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const chrome=spawn(CHROME,['--headless=new',`--remote-debugging-port=${PORT}`,`--user-data-dir=${profile}`,'--window-size=1280,900','--no-first-run','--no-default-browser-check','--remote-allow-origins=*','about:blank'],{stdio:'ignore'});
let target;for(let i=0;i<60;i++){try{const l=await(await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();target=l.find(t=>t.type==='page'&&t.webSocketDebuggerUrl);if(target)break;}catch{}await wait(300);}
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=()=>j(new Error('ws'));});
let next=1;const pending=new Map();const net=[];const logs=[];
ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);return;}
if(m.method==='Network.requestWillBeSent')net.push(m.params.request.url);
if(m.method==='Log.entryAdded')logs.push(`${m.params.entry.level}: ${m.params.entry.text}`.slice(0,200));
if(m.method==='Runtime.consoleAPICalled')logs.push(`${m.params.type}: ${(m.params.args||[]).map(a=>a.value??a.description??a.type).join(' ')}`.slice(0,200));};
const send=(method,params={})=>new Promise(r=>{const id=next++;pending.set(id,m=>r(m.result?{ok:true,...m.result}:{ok:false,error:m.error}));ws.send(JSON.stringify({id,method,params}));});
const hit=async x=>{const r=await send('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:true});return r.ok?r.result.value:`ERR ${JSON.stringify(r.error)}`;};
await send('Network.enable');await send('Log.enable');await send('Runtime.enable');await send('Page.enable');
await send('Page.navigate',{url});
for(const t of [3000,3000,3000,6000,6000]){await wait(t);
console.log('--- +'+t, await hit(`(() => { const b=document.querySelector('.turnstile'); const s=document.querySelector('script[data-turnstile]');
 return JSON.stringify({ api: typeof window.turnstile, scriptReady: s?s.readyState:'none', html: b?b.innerHTML.slice(0,300):'no box', h: b?Math.round(b.getBoundingClientRect().height):0 }); })()`));}
console.log('cloudflare calls:'); console.log(net.filter(u=>/challenges\.cloudflare|turnstile/.test(u)).map(u=>'  '+u.slice(0,110)).join('\n')||'  none');
console.log('console:'); console.log(logs.slice(-14).map(l=>'  '+l).join('\n')||'  empty');
ws.close();chrome.kill();
