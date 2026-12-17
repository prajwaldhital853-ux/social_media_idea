import { spawn } from 'node:child_process';
const CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe', PORT=9336;
const profile=`D:/Temp/cdp-q-${Date.now()}`;
const url=process.argv[2]||'https://exposing.online/app-turnstile?nonce=0123456789abcdef0123456789abcdef&quiet=1&theme=dark&bg=%230B0C0E';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const chrome=spawn(CHROME,['--headless=new',`--remote-debugging-port=${PORT}`,`--user-data-dir=${profile}`,'--window-size=420,760','--no-first-run','--remote-allow-origins=*','about:blank'],{stdio:'ignore'});
let target;for(let i=0;i<60;i++){try{const l=await(await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();target=l.find(t=>t.type==='page'&&t.webSocketDebuggerUrl);if(target)break;}catch{}await wait(300);}
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=()=>j(new Error('ws'));});
let next=1;const pending=new Map();
ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
const send=(method,params={})=>new Promise(r=>{const id=next++;pending.set(id,m=>r(m.result||{}));ws.send(JSON.stringify({id,method,params}));});
const hit=async x=>{const r=await send('Runtime.evaluate',{expression:x,returnByValue:true});return r.result?r.result.value:`ERR ${JSON.stringify(r)}`;};
await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:420,height:760,deviceScaleFactor:2,mobile:true});
await send('Page.navigate',{url});
for(const ms of [2500,2500,4000]){await wait(ms);
console.log(await hit(`(() => { const g=e=>e?getComputedStyle(e).backgroundColor:'none';
 const f=document.querySelector('.turnstile iframe'); const r=f?f.getBoundingClientRect():null;
 return JSON.stringify({html:g(document.documentElement),body:g(document.body),main:g(document.querySelector('main')),
  box:r?Math.round(r.height):'no frame yet', vh:window.innerHeight}); })()`));}
ws.close();chrome.kill();
