import http from "node:http"; import { readFileSync, writeFileSync, existsSync } from "node:fs"; import { join, resolve, extname } from "node:path"; import { spawn } from "node:child_process"; import { tmpdir } from "node:os";
const KIT=resolve(import.meta.dirname); const OUT=process.argv[2]; const TYPE=process.argv[3]||'';
const srv=http.createServer((q,s)=>{ if(q.method==='POST'&&q.url==='/save'){const b=[];q.on('data',d=>b.push(d));q.on('end',()=>{writeFileSync(OUT,Buffer.concat(b));s.end('ok');});return;}
  const p=join(KIT,decodeURIComponent(q.url.split('?')[0])); if(!p.startsWith(KIT)||!existsSync(p)){s.statusCode=404;return s.end();}
  s.setHeader('content-type',{'.html':'text/html','.png':'image/png','.js':'text/javascript','.mp4':'video/mp4'}[extname(p)]||'application/octet-stream'); s.end(readFileSync(p)); });
await new Promise(r=>srv.listen(0,'127.0.0.1',r)); const port=srv.address().port;
const DP=9900+Math.floor(Math.random()*90);
const ch=spawn("C:/Program Files/Google/Chrome/Application/chrome.exe",["--headless=new",`--remote-debugging-port=${DP}`,`--user-data-dir=${join(tmpdir(),'saveez-encode-profile')}`,"--no-first-run","--disable-background-timer-throttling","--disable-renderer-backgrounding",`http://127.0.0.1:${port}/encode.html`],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); let t;
for(let i=0;i<60&&!t;i++){try{t=(await (await fetch(`http://127.0.0.1:${DP}/json/list`)).json()).find(x=>x.type==='page'&&x.url.includes('encode'));}catch{} await sleep(300);}
const ws=new WebSocket(t.webSocketDebuggerUrl); await new Promise(r=>ws.addEventListener('open',r)); let id=0; const P=new Map();
ws.addEventListener('message',m=>{const d=JSON.parse(m.data); if(d.id&&P.has(d.id)){P.get(d.id)(d);P.delete(d.id);}});
const ev=e=>new Promise(r=>{const i=++id;P.set(i,r);ws.send(JSON.stringify({id:i,method:'Runtime.evaluate',params:{expression:e,awaitPromise:true,returnByValue:true}}));});
await sleep(1500);
console.log(JSON.stringify((await ev('probe()')).result));
if(TYPE==='check'){ const r=await ev(`checkAV(${JSON.stringify(OUT)})`); console.log(JSON.stringify(r.result||r)); } else if(TYPE==='av'){ const r=await ev('encode3(600,30)'); console.log(JSON.stringify(r.result||r)); } else if(TYPE==='wc'){ const r=await ev('encode2(600,30)'); console.log(JSON.stringify(r.result||r)); } else if(TYPE){ const r=await ev(`encode(600,30,${JSON.stringify(TYPE)})`); console.log(JSON.stringify(r.result)); }
ws.close(); ch.kill(); srv.close(); process.exit(0);
