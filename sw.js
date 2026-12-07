/* Kartavya web: every page of Kartavya (/kartavya/app/...) is made by the Kartavya program running in
   the Kartavya tab (web.html), not by GitHub. This service worker passes each request to that tab. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const SCOPE = new URL("./app/", self.location).href;
const SHELL = new URL("./", self.location).href;
const SHELLS = [SHELL, SHELL + "index.html", SHELL + "web.html"];

async function shellClient() {
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return all.find((c) => SHELLS.includes(c.url.split("?")[0].split("#")[0]));
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (!req.url.startsWith(SCOPE)) return;
  event.respondWith((async () => {
    const shell = await shellClient();
    if (!shell) {
      if (req.mode === "navigate") return Response.redirect(SHELL, 302);
      return new Response("Kartavya is not open", { status: 503 });
    }
    const body = (req.method === "GET" || req.method === "HEAD") ? null : new Uint8Array(await req.arrayBuffer());
    const headers = {};
    req.headers.forEach((v, k) => { headers[k] = v; });
    const ch = new MessageChannel();
    const answer = new Promise((resolve) => { ch.port1.onmessage = (e) => resolve(e.data); });
    shell.postMessage({ type: "req", method: req.method, url: req.url, headers, body },
                      body ? [ch.port2, body.buffer] : [ch.port2]);
    const r = await answer;
    const noBody = [101, 204, 205, 304].includes(r.status) || req.method === "HEAD";
    return new Response(noBody ? null : r.body, { status: r.status, headers: r.headers });
  })());
});
