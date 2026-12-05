import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
const { BIN, PE, PB, EXT, WORK } = process.env;
let bad = 0; const check = (ok, what, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${extra ? " ~ " + extra : ""}`); if (!ok) bad++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const big = "lorem ipsum ".repeat(9000);
const srv = createServer((q, s) => { s.setHeader("content-type", "text/html"); s.end(`<!doctype html><title>${q.url}</title><body><input type=file id=f><p>${big}</p>`); }).listen(0, "127.0.0.1");
await new Promise((r) => srv.on("listening", r));
const site = `http://127.0.0.1:${srv.address().port}`;
const p = spawn(BIN, ["mcp"], { env: process.env, stdio: ["pipe", "pipe", "inherit"] });
let buf = "", n = 0; const wait = new Map();
p.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); wait.get(m.id)?.(m); } catch {} } });
const rpc = (method, params) => new Promise((r) => { const id = ++n; wait.set(id, r); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
const call = async (name, args = {}) => { const m = await rpc("tools/call", { name, arguments: args }); return m.result ?? { isError: true, content: [{ type: "text", text: JSON.stringify(m.error) }] }; };
const text = (r) => (r.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "walk", version: "0" } });
p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
const tabsOf = async (port) => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === "page");
const cdp = async (port) => { const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); const ws = new WebSocket(v.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let k = 0; const w = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); w.get(d.id)?.(d); }; return { send: (method, params = {}) => new Promise((r) => { w.set(++k, r); ws.send(JSON.stringify({ id: k, method, params })); }), ws }; };
// claim both browsers, as select_profile's launch would
for (const [port, nonce] of [[PE, "e1"], [PB, "b1"]]) { const c = await cdp(port); await c.send("Target.createTarget", { url: `chrome-extension://${EXT}/claim.html#dir=Default&nonce=${nonce}` }); c.ws.close(); }
let lp, prof;
for (let i = 0; i < 20; i++) { lp = await call("list_profiles"); try { prof = JSON.parse(text(lp)).profiles; } catch { prof = []; } if (prof.length === 2 && prof.every((x) => x.connected)) break; await sleep(1000); }
console.log("   list_profiles:", JSON.stringify(prof));
check(prof.length === 2 && prof.every((x) => x.connected === true), "list_profiles shows both Default profiles, each connected once", prof.map((x) => `${x.dir}=${x.connected}`).join(" "));
check(prof.every((x) => !x.warning), "no 'two extensions' warning on either", JSON.stringify(prof.map((x) => x.warning ?? null)));
check(new Set(prof.map((x) => x.dir)).size === 2 && prof.every((x) => /^(edge|brave):Default$/.test(x.dir ?? "")), "ids are browser-prefixed (edge:Default, brave:Default)");
const ports = { "brave:Default": PB, "edge:Default": PE }; const other = { "brave:Default": PE, "edge:Default": PB };
for (const id of ["brave:Default", "edge:Default"]) {
  const sel = await call("select_profile", { profile: id }); check(!sel.isError && /selected/.test(text(sel)), `select_profile ${id}`, text(sel).replace(/\\n/g, " ").slice(0, 100));
  const tc = await call("tabs_context", { createIfEmpty: true }); const tabId = Number((text(tc).match(/(?:tabId|Tab ID)\D{0,5}(\d+)/i) || [])[1]);
  const url = `${site}/${id.replace(":", "-")}`;
  const nav = await call("navigate", { tabId, url }); check(!nav.isError, `navigate under ${id}`, text(nav).slice(0, 70)); await sleep(1500);
  const here = (await tabsOf(ports[id])).some((t) => t.url === url), there = (await tabsOf(other[id])).some((t) => t.url === url);
  check(here && !there, `the page landed in ${id}'s browser (DevTools port ${ports[id]}) and not in the other (${other[id]})`, `here=${here} other=${there}`);
  const gt = await call("get_page_text", { tabId }); check(!gt.isError && text(gt).length > 50000, `get_page_text on a large page under ${id}`, `${text(gt).length} chars`);
  const rp = await call("read_page", { tabId, filter: "interactive" }); const ref = (text(rp).match(/(ref_\w+)/) || [])[1];
  writeFileSync(`${WORK}/.env`, "KEY=1\n");
  const up = await call("file_upload", { tabId, ref, paths: [`${WORK}/.env`] }); check(up.isError && /\.env|refus|credential/i.test(text(up)), `file_upload of a .env is refused under ${id}`, text(up).slice(0, 110));
}
// the settings page of each browser lists both browsers' profiles
for (const [name, port] of [["edge", PE], ["brave", PB]]) {
  const c = await cdp(port); const tid = (await c.send("Target.createTarget", { url: `chrome-extension://${EXT}/options.html` })).result.targetId;
  await sleep(2500);
  const t = (await tabsOf(port)).find((x) => x.id === tid); const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  const v = await new Promise((r) => { ws.onmessage = (m) => r(JSON.parse(m.data)); ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "JSON.stringify([...document.querySelectorAll('#default-profile option')].map(o=>[o.value,o.textContent]))", returnByValue: true } })); });
  const opts = JSON.parse(v.result.result.value); console.log(`   ${name} settings default-profile options:`, JSON.stringify(opts));
  check(opts.some((o) => o[0] === "edge:Default") && opts.some((o) => o[0] === "brave:Default"), `the settings page in ${name} offers both browsers' profiles`, opts.map((o) => o[1]).join(" | "));
  ws.close(); c.ws.close();
}
console.log(bad ? `BROWSERS WALK FAIL (${bad})` : "BROWSERS WALK PASS");
p.kill(); srv.close(); process.exit(bad ? 1 : 0);
