// Headless walk of the recorder popup (plans/08-recorder-popup.md) on Chrome for Testing.
// Env: PORT (DevTools port of a running CfT with the extension), OUT (dir for shots).
// Popup pages are opened as tabs with Target.createTarget; the toolbar click and the
// shortcut are simulated from the service worker (action.onClicked / commands.onCommand).
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
const { PORT, OUT = "/tmp" } = process.env;
const ID = "ednpkicgdjiiihmophoifehfeeoabjdc";
let bad = 0;
const check = (ok, what, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${extra ? " ~ " + extra : ""}`); if (!ok) bad++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const base = `http://127.0.0.1:${PORT}`;
const targets = async () => (await fetch(`${base}/json`)).json();
const conn = async (url) => { const ws = new WebSocket(url); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; }); let n = 0; const w = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); w.get(d.id)?.(d); }; return { send: (method, params = {}) => new Promise((r) => { w.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); }), close: () => ws.close() }; };
const v = await (await fetch(`${base}/json/version`)).json();
const br = await conn(v.webSocketDebuggerUrl);
const open = async (url) => (await br.send("Target.createTarget", { url })).result.targetId;
const find = async (id) => (await targets()).find((t) => t.id === id);
const evalIn = async (t, expr) => { const c = await conn(t.webSocketDebuggerUrl); const r = (await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result; c.close(); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "exception"); return r.result.value; };
const sw = async () => { for (let i = 0; i < 40; i++) { const t = (await targets()).find((x) => x.type === "service_worker" && x.url.includes(ID)); if (t) return t; await sleep(250); } throw new Error("no worker"); };
const W = async (expr) => evalIn(await sw(), expr);
const pageOf = async (urlPart) => { for (let i = 0; i < 40; i++) { const t = (await targets()).find((x) => x.type === "page" && x.url.includes(urlPart)); if (t) return t; await sleep(250); } return null; };
// chrome.action.openPopup() gives the real popup view (no sender.tab), as a toolbar click would; as a tab the worker refuses it.
const popupTab = async () => { for (const t of (await targets()).filter((x) => x.url.endsWith("/popup.html"))) await br.send("Target.closeTarget", { targetId: t.id }); await W("chrome.action.openPopup()"); return await pageOf("/popup.html"); };
const P = async (t, expr) => evalIn(t, expr);
const shot = async (t, name) => { const c = await conn(t.webSocketDebuggerUrl); writeFileSync(`${OUT}/${name}.png`, Buffer.from((await c.send("Page.captureScreenshot")).result.data, "base64")); c.close(); };

const srv = createServer((q, s) => { s.setHeader("content-type", "text/html"); s.end(`<!doctype html><title>shop</title><body style="margin:20px"><form onsubmit="event.preventDefault();document.title='sent'"><input id=u placeholder=user style="width:200px;height:30px;display:block;margin:10px"><input id=p type=password placeholder=pw style="width:200px;height:30px;display:block;margin:10px"><button id=go style="width:100px;height:30px">Log in</button></form>`); }).listen(0, "127.0.0.1");
await new Promise((r) => srv.on("listening", r));
const site = `http://127.0.0.1:${srv.address().port}/`;

// Types into the page by trusted CDP input events (isTrusted), so the recorder sees them.
async function human(t, steps) {
  const c = await conn(t.webSocketDebuggerUrl);
  const click = async (x, y) => { for (const type of ["mousePressed", "mouseReleased"]) await c.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); };
  for (const s of steps) {
    if (s.click) await click(...s.click); else if (s.type) { for (const ch of s.type) { await c.send("Input.dispatchKeyEvent", { type: "keyDown", text: ch, key: ch }); await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch }); } }
    await sleep(150);
  }
  c.close();
}

// 0. state before
const manifest = JSON.parse(await W("JSON.stringify(chrome.runtime.getManifest())"));
check(manifest.action.default_popup === "popup.html", "manifest action opens popup.html", manifest.action.default_title);
const cmds = await W("chrome.commands.getAll().then(c=>JSON.stringify(c.filter(x=>x.name==='toggle-recording')))");
console.log("   (info) toggle-recording registered; headless binding reported as:", cmds);
check(/toggle-recording/.test(cmds) && /Alt\+Shift\+R/.test(JSON.stringify(manifest.commands)), "manifest declares toggle-recording with Alt+Shift+R as the suggested key");
check((await W("chrome.action.getPopup({})")) === `chrome-extension://${ID}/popup.html`, "idle: toolbar popup is popup.html");
await W("chrome.storage.local.remove(['recordings'])");

// 1. popup, no recordings
let pop = await popupTab();
check(!!pop, "popup opened with chrome.action.openPopup (the real popup view)");
const vis = await P(pop, `JSON.stringify({empty:!document.getElementById('empty').hidden,recent:!document.getElementById('recent').hidden,start:document.getElementById('start').textContent,focus:document.activeElement.id,h:document.documentElement.scrollHeight})`);
console.log("   popup empty state:", vis);
check(JSON.parse(vis).empty && !JSON.parse(vis).recent && JSON.parse(vis).focus === "start", "popup with no recordings shows the empty state, focus on Start");
await shot(pop, "popup-empty");
await br.send("Target.closeTarget", { targetId: pop.id });
check((await W("chrome.storage.session.get('rec:active').then(r=>!r['rec:active'])")) === true, "opening the popup records nothing");

// 2. a page tab, then Start from the popup
const pg = await open(site); await sleep(800);
pop = await popupTab();
const startBefore = await W("chrome.tabs.query({}).then(t=>JSON.stringify(t.map(x=>[x.id,x.windowId,x.active,x.url.slice(0,40)])))");
console.log("   tabs before start:", startBefore);
await P(pop, "document.getElementById('start').click()"); await sleep(1500);
const act = await W("chrome.storage.session.get('rec:active').then(r=>JSON.stringify(r['rec:active']||null))");
check(act !== "null", "Start in the popup began a recording", act);
if (act === "null") console.log("   popup error text:", await P(pop, "document.getElementById('error').innerText").catch((e) => String(e)));
check((await W("chrome.action.getPopup({})")) === "", "while recording the toolbar popup is off (a click reaches onClicked)");
check(!(await find(pop.id)), "the popup closed itself after Start");
await sleep(300);

// 3. do a short task: across a new tab
const pgT = (await targets()).find((t) => t.id === pg);
await human(pgT, [{ click: [100, 35] }, { type: "ada" }, { click: [100, 85] }, { type: "hunter2secret" }, { click: [50, 135] }]);
await sleep(600);
const tab2 = await open(site + "?second=1"); await sleep(1200);
await human(await find(tab2), [{ click: [100, 35] }, { type: "bob" }, { click: [50, 135] }]);
await sleep(1500);

// 4. stop with one click (simulated)
const stopRes = await W(`(async()=>{const [t]=await chrome.tabs.query({active:true,lastFocusedWindow:true});await chrome.action.onClicked.dispatch(t);return JSON.stringify([t.id,t.url.slice(0,40)])})()`);
await sleep(1500);
check((await W("chrome.storage.session.get('rec:active').then(r=>!r['rec:active'])")) === true, "a toolbar click while recording stopped it (onClicked.dispatch)", stopRes);
check((await W("chrome.action.getPopup({})")).endsWith("popup.html"), "after the stop the toolbar popup is back");

// 5. popup lists the new recording, open it
pop = await popupTab();
const list = JSON.parse(await P(pop, `JSON.stringify([...document.querySelectorAll('#recordings button.row')].map(b=>b.innerText))`));
console.log("   rows:", JSON.stringify(list));
check(list.length === 1, "popup lists the new recording", list[0]?.replace(/\n/g, " | "));
await shot(pop, "popup-list");
await P(pop, "document.querySelector('#recordings button.row').click()"); await sleep(600);
const steps = JSON.parse(await P(pop, `JSON.stringify([...document.querySelectorAll('#steps li')].map(l=>l.innerText))`));
console.log("   steps:\n    " + steps.join("\n    "));
check(steps.length > 3, "the steps view lists steps", `${steps.length}`);
check(steps.some((s) => /<masked>/.test(s)), "a password shows <masked>");
check(!steps.some((s) => /hunter2secret/.test(s)), "the password text is nowhere in the steps");
check(steps.some((s) => /ada/.test(s)) && steps.some((s) => /bob/.test(s)), "the typed text from both tabs is in the steps (recorded across a new tab)");
const meta = await P(pop, "document.getElementById('rec-meta').innerText");
console.log("   meta:", meta);
await shot(pop, "popup-steps");
const stored = await W("chrome.storage.local.get(null).then(a=>JSON.stringify(a).includes('hunter2secret'))");
check(stored === false, "the password is not in chrome.storage.local at all");

// 6. delete (confirm), then settings
await P(pop, "document.getElementById('delete').click()"); await sleep(300);
check((await P(pop, "!document.getElementById('confirm').hidden")) === true, "Delete asks for confirmation in place");
await P(pop, "document.getElementById('confirm').click()"); await sleep(800);
check((await P(pop, "!document.getElementById('empty').hidden")) === true, "after Delete for good the list is empty again");
check((await W("chrome.storage.local.get('recordings').then(r=>(r.recordings||[]).length)")) === 0, "the recording is gone from storage");
await P(pop, "document.getElementById('settings').click()"); await sleep(1200);
const opt = await pageOf("options.html");
check(!!opt, "Settings from the popup opened the options page", opt?.url);
check(!(await find(pop.id)), "the popup closed itself after Settings");

// 7. shortcut: start and stop via commands.onCommand (simulated)
const cmd = (name) => W(`(async()=>{const [t]=await chrome.tabs.query({active:true,lastFocusedWindow:true});await chrome.commands.onCommand.dispatch('${name}',t);return t.id})()`);
const pgT2 = (await targets()).find((t) => t.id === pg); void pgT2;
await br.send("Target.activateTarget", { targetId: pg }); await sleep(500);
await cmd("toggle-recording"); await sleep(1200);
check((await W("chrome.storage.session.get('rec:active').then(r=>!!r['rec:active'])")) === true, "toggle-recording command started a recording at once (simulated event)");
await human(await find(pg), [{ click: [100, 35] }, { type: "z" }]); await sleep(800);
await cmd("toggle-recording"); await sleep(1500);
check((await W("chrome.storage.session.get('rec:active').then(r=>!r['rec:active'])")) === true, "toggle-recording again stopped it (simulated event)");
check((await W("chrome.storage.local.get('recordings').then(r=>(r.recordings||[]).length)")) === 1, "one new recording from the shortcut run");
console.log(bad ? `POPUP WALK FAIL (${bad})` : "POPUP WALK PASS");
srv.close(); br.close(); process.exit(bad ? 1 : 0);
