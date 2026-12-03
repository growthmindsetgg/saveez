// Headless Chrome renderer over the DevTools protocol (no packages).
// node render.mjs still <html> <out.png> <w> <h>
// node render.mjs frames <html> <outDir> <w> <h> <seconds> <fps>
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const KIT = resolve(import.meta.dirname);
const PORT = 9333 + Math.floor(Math.random() * 500);

const [mode, html, out, W, H, secs, fps] = process.argv.slice(2);
const w = +W, h = +H;

const chrome = spawn(CHROME, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(tmpdir(), "saveez-render-profile")}`,
  "--hide-scrollbars", "--force-device-scale-factor=1", "--no-first-run", "--no-default-browser-check",
  "--disable-extensions", "--autoplay-policy=no-user-gesture-required", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 60; i++) {
  try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); target = list.find((t) => t.type === "page"); if (target) break; } catch {}
  await sleep(250);
}
if (!target) { console.error("no chrome target"); chrome.kill(); process.exit(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pending = new Map(); const events = [];
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result); }
  else if (msg.method) events.push(msg);
});
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };

await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: pathToFileURL(resolve(html)).href });
for (let i = 0; i < 80; i++) { if (events.some((e) => e.method === "Page.loadEventFired")) break; await sleep(100); }
const fontOk = await evalJs(`document.fonts.ready.then(() => document.fonts.check('600 40px "Hanken Grotesk"') && [...document.fonts].some(f => f.family.includes('Hanken') && f.status === 'loaded'))`);
if (!fontOk) { console.error("FONT NOT LOADED"); ws.close(); chrome.kill(); process.exit(2); }

const shot = async () => Buffer.from((await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: w, height: h, scale: 1 }, captureBeyondViewport: false })).data, "base64");

if (mode === "still") {
  await sleep(150);
  writeFileSync(out, await shot());
  console.log("wrote", out);
} else {
  mkdirSync(out, { recursive: true });
  const n = Math.round(+secs * +fps);
  for (let f = +(process.env.START || 0); f < n; f++) {
    await evalJs(`window.renderAt(${f / +fps})`);
    writeFileSync(join(out, `f${String(f).padStart(4, "0")}.png`), await shot());
  }
  console.log("frames", n);
}
ws.close(); chrome.kill(); process.exit(0);
