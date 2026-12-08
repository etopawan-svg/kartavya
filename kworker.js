/* Kartavya web: runs the Kartavya app (Python) with Pyodide inside this worker. */
const VER = self.location.search.slice(3) || "1";
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/pyodide.mjs";

let py = null, mod = null, ready = null, ticking = false;

async function linkFetch(st, extra) {
  const r = await fetch(st.url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(Object.assign({ key: st.key, device: st.device }, extra)) });
  return await r.json();
}

/* Runs while Python is idle, so clicks are never held up: renew the Drive pass from the Office Link
   and check whether another computer saved newer data. Python only works when something changed. */
async function quickTick() {
  const st = JSON.parse(mod.state());
  if (!st.key || !st.direct) { mod.tick(); return; }
  if (st.token_left < 90) {
    const j = await linkFetch(st, { op: "token" });
    if (j.token) mod.set_link_token(j.token);
    else if (j.code) postMessage({ type: "link", code: j.code, msg: j.error });
    return;
  }
  if (st.db_id && st.token) {
    try {
      const r = await fetch("https://www.googleapis.com/drive/v3/files/" + st.db_id + "?fields=version,trashed",
                            { headers: { Authorization: "Bearer " + st.token } });
      if (r.status === 401) { mod.set_link_token(""); return; }
      if (r.ok) {
        const j = await r.json();
        if (String(j.version) !== String(st.version) || !st.online) mod.tick_reload();
      }
    } catch (e) { /* offline: try again next time */ }
  }
  mod.tick_bg();
}
const say = (text) => postMessage({ type: "status", text });

async function boot(savedCookie) {
  say("Starting Kartavya (first time takes about a minute)…");
  py = await loadPyodide({ indexURL: PYODIDE });
  say("Loading Kartavya components…");
  await py.loadPackage(["pycryptodome", "markupsafe", "jinja2", "click"]);
  const zip = await (await fetch("kartavya_web.zip?v=" + VER, { cache: "no-cache" })).arrayBuffer();
  py.unpackArchive(zip, "zip", { extractDir: "/home/pyodide/kartavya" });
  py.runPython(`
import sys
sys.path.insert(0, "/home/pyodide/kartavya/site")
sys.path.insert(0, "/home/pyodide/kartavya")
`);
  mod = py.pyimport("web_boot");
  if (savedCookie) mod.set_cookie(savedCookie);
  postMessage({ type: "booted" });
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "boot") {
      ready = boot(m.cookie);
      await ready;
    } else if (m.type === "token") {
      await ready;
      const msg = mod.set_token(m.token, m.expires_in);
      postMessage({ type: "token_result", msg });
    } else if (m.type === "office") {
      await ready;
      const msg = mod.set_office(m.url, m.key, m.device || "", m.name || "", m.agent || "");
      postMessage({ type: "token_result", msg });
    } else if (m.type === "tick") {
      if (!mod || ticking) return;
      ticking = true;
      try { await quickTick(); } finally { ticking = false; }
    } else if (m.type === "req") {
      await ready;
      const res = mod.handle(m.method, m.url, JSON.stringify(m.headers || {}), m.body || null);
      const [status, headersJson, body, cookieJson] = res.toJs();
      res.destroy();
      const bytes = body.toJs ? body.toJs() : body;
      const copy = new Uint8Array(bytes);           // own buffer, transferable
      if (body.destroy) body.destroy();
      postMessage({ type: "res", id: m.id, status, headers: JSON.parse(headersJson), body: copy,
                    cookie: JSON.parse(cookieJson) }, [copy.buffer]);
    }
  } catch (err) {
    const text = String(err && err.message || err);
    console.error(text);
    if (m.type === "req") {
      const html = `<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:24px">
        <h2 style="color:#8A2A36">Kartavya could not open this page</h2><pre style="white-space:pre-wrap">${
        text.replace(/[<&]/g, c => c === "<" ? "&lt;" : "&amp;").slice(-3000)}</pre>
        <p><a href="javascript:history.back()">Go back</a></p></body>`;
      const copy = new TextEncoder().encode(html);
      postMessage({ type: "res", id: m.id, status: 500, headers: { "Content-Type": "text/html; charset=utf-8" },
                    body: copy, cookie: null }, [copy.buffer]);
    } else if (m.type === "boot") {
      postMessage({ type: "boot_failed", text });
    }
  }
};
