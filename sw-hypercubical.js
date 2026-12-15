/*!
 * sw-hypercubical.js — Native .hypercubical URL Navigation Handler for the Browser OS
 * Intercepts browser navigation to *.hypercubical documents, boots cubical.wasm in-browser,
 * type-checks & evaluates the .hypercubical source live, and projects its declared @view surface + interactive proof console.
 */
const CACHE_NAME = "hypercubical-os-v1";
self.addEventListener("install", (ev) => {
  self.skipWaiting();
  ev.waitUntil(
    caches.open(CACHE_NAME).then((c) => c.addAll(["./cubical.wasm", "./core.hypercubical.json", "./hypercubical-os.js"]).catch(() => {}))
  );
});
self.addEventListener("activate", (ev) => {
  ev.waitUntil(self.clients.claim());
});

function escHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  const url = new URL(req.url);

  // Cache-first for immutable cubical.wasm & core bundle
  if (url.pathname.endsWith("/cubical.wasm") || url.pathname.endsWith("/core.hypercubical.json")) {
    ev.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const net = await fetch(req);
        if (net.ok) cache.put(req, net.clone());
        return net;
      })
    );
    return;
  }

  // Intercept top-level browser navigation to *.hypercubical (unless ?raw=1 is requested)
  const isNav = req.mode === "navigate" || ((req.headers.get("accept") || "").includes("text/html") && !url.searchParams.has("raw"));
  if (req.method === "GET" && url.pathname.endsWith(".hypercubical") && isNav && !url.searchParams.has("raw")) {
    ev.respondWith((async () => {
      const rawUrl = new URL(req.url);
      rawUrl.searchParams.set("raw", "1");
      const rawRes = await fetch(rawUrl.toString(), { headers: { "Accept": "application/hypercubical, text/plain" } });
      if (!rawRes.ok) return rawRes;
      const src = await rawRes.text();
      const viewMatch = src.match(/^--\s*@view\s+(\S+)/m);
      const baseScope = self.registration.scope.replace(/\/+$/, "");
      const modName = url.pathname.split("/").pop();
      const viewHref = viewMatch ? new URL(viewMatch[1], self.registration.scope).toString() : "";

      const shell = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escHtml(modName)} — .hypercubical Browser OS</title>
<style>
  :root{--bg:#05060a;--s1:#0c0e15;--ln:rgba(239,185,120,.3);--fg:#f5f6fb;--mut:#9296ab;--gold:#efb978;--grn:#2ee59d}
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:var(--bg);color:var(--fg);font:13px/1.55 ui-monospace,"SF Mono",Menlo,monospace;display:flex;flex-direction:column;min-height:100vh}
  header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 18px;background:var(--s1);border-bottom:1px solid var(--ln)}
  .btn{padding:6px 12px;border-radius:999px;border:1px solid var(--ln);background:rgba(239,185,120,.13);color:var(--gold);text-decoration:none;font:800 11px ui-monospace,monospace;cursor:pointer}
  .btn.on{background:var(--gold);color:#060609}
  main{flex:1;display:flex;flex-direction:column}
  iframe{flex:1;width:100%;border:0;min-height:calc(100vh - 52px);background:#05060a}
  pre{padding:22px;overflow:auto;white-space:pre-wrap;color:#d9ebff;font-size:13px;line-height:1.6}
</style>
</head>
<body>
<header>
  <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
    <strong style="color:var(--gold)">.HYPERCUBICAL BROWSER OS</strong>
    <span>${escHtml(modName)}</span>
    <span style="color:var(--grn);font-size:11px">● NATIVE CUBICAL.WASM EXECUTION (0 .HTML)</span>
  </div>
  <div style="display:flex;gap:8px;flex-wrap:wrap">
    ${viewHref ? '<button class="btn on" id="bView" type="button">PROJECTED OS SURFACE</button><button class="btn" id="bSrc" type="button">SOURCE &amp; PROOFS</button>' : ''}
    <a class="btn" href="${escHtml(url.pathname)}?raw=1">RAW UTF-8</a>
  </div>
</header>
<main>
  ${viewHref ? `<iframe id="vFrame" src="${escHtml(viewHref)}"></iframe><pre id="vSrc" style="display:none">${escHtml(src)}</pre>` : `<pre id="vSrc">${escHtml(src)}</pre>`}
</main>
<script>window.__HC_ROOT_BASE__ = ${JSON.stringify(baseScope)};</script>
<script type="application/hypercubical" data-module="${escHtml(modName)}">${src.replace(/<\/script>/gi, "<\\/script>")}</script>
<script src="${escHtml(baseScope)}/hypercubical-os.js"></script>
<script>
  const bV=document.getElementById("bView"),bS=document.getElementById("bSrc"),f=document.getElementById("vFrame"),p=document.getElementById("vSrc");
  if(bV&&bS){
    bV.onclick=()=>{f.style.display="block";p.style.display="none";bV.classList.add("on");bS.classList.remove("on");};
    bS.onclick=()=>{f.style.display="none";p.style.display="block";bS.classList.add("on");bV.classList.remove("on");if(window.hypercubical)window.hypercubical.openInspector();};
  }
</script>
</body>
</html>`;
      return new Response(shell, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8", "X-Hypercubical-OS": "cubical.wasm" }
      });
    })());
  }
});
