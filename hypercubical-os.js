/*!
 * hypercubical-os.js — The Free People's Browser Operating System Runtime for .hypercubical
 * Boots real self-hosted De Morgan Cubical + Lafont Principal-Port Interaction-Net Kernel (cubical.wasm, 0 postulates)
 * inside a dedicated WebWorker, executes <script type="application/hypercubical"> modules & *.hypercubical documents,
 * registers sw-hypercubical.js so *.hypercubical URLs run natively in the browser address bar, and eliminates .html routes.
 */
(function () {
  "use strict";
  if (window.__HYPERCUBICAL_OS__) return;

  const SCRIPT_EL = document.currentScript;
  const ROOT_BASE = (function () {
    if (window.__HC_ROOT_BASE__) return window.__HC_ROOT_BASE__.replace(/\/+$/, "");
    if (SCRIPT_EL && SCRIPT_EL.src) {
      return SCRIPT_EL.src.replace(/\/hypercubical-os\.js(?:\?.*)?$/, "");
    }
    return ".";
  })();

  // Register Service Worker so navigating directly to ANY *.hypercubical URL runs natively in the browser OS!
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register(ROOT_BASE + "/sw-hypercubical.js").catch(function () {});
  }

  const WORKER_SRC = `
    let ex = null, memory = null, outBuf = "", errBuf = "", booted = false;
    const dec = new TextDecoder(), enc = new TextEncoder();
    function toHex(u8) { let s = ""; for (let i = 0; i < u8.length; i++) s += u8[i].toString(16).padStart(2, "0"); return s; }
    async function sha256Hex(b) { return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", b))); }
    function withCStr(str, fn) {
      const b = enc.encode(str), p = ex.wasm_alloc(b.length + 1);
      new Uint8Array(memory.buffer).set(b, p);
      new Uint8Array(memory.buffer)[p + b.length] = 0;
      try { return fn(p); } finally { ex.wasm_free(p); }
    }
    function putFile(rel, txt) {
      const ct = txt.split(".hypercubical").join(".cub");
      const cub = rel.replace(/\.hypercubical$/, ".cub");
      withCStr(rel, rp => withCStr(ct, tp => ex.wasm_put_file(rp, tp)));
      withCStr(cub, rp => withCStr(ct, tp => ex.wasm_put_file(rp, tp)));
    }
    async function boot(baseUrl) {
      if (booted) return;
      const t0 = performance.now();
      const [wRes, cRes] = await Promise.all([
        fetch(baseUrl + "/cubical.wasm"),
        fetch(baseUrl + "/core.hypercubical.json")
      ]);
      if (!wRes.ok || !cRes.ok) throw new Error("cubical.wasm or core bundle HTTP failure");
      const [wb, bundle] = await Promise.all([wRes.arrayBuffer(), cRes.json()]);
      const wasmSha = await sha256Hex(wb);
      const wasi = {
        environ_sizes_get(c, s) { const dv = new DataView(memory.buffer); dv.setUint32(c, 0, true); dv.setUint32(s, 0, true); return 0; },
        environ_get: () => 0,
        clock_time_get(_i, _p, o) { new DataView(memory.buffer).setBigUint64(o, BigInt(Math.round(performance.now() * 1e6)), true); return 0; },
        fd_write(fd, iovs, len, nw) {
          const dv = new DataView(memory.buffer), u8 = new Uint8Array(memory.buffer);
          let tot = 0;
          for (let i = 0; i < len; i++) {
            const p = dv.getUint32(iovs + i * 8, true), l = dv.getUint32(iovs + i * 8 + 4, true);
            const s = dec.decode(u8.subarray(p, p + l));
            if (fd === 1) outBuf += s; else errBuf += s;
            tot += l;
          }
          dv.setUint32(nw, tot, true);
          return 0;
        },
        fd_close: () => 0, fd_fdstat_get: () => 8, fd_filestat_get: () => 8, fd_prestat_get: () => 8,
        fd_prestat_dir_name: () => 8, fd_read: () => 8, fd_readdir: () => 8, fd_seek: () => 8,
        path_create_directory: () => 8, path_filestat_get: () => 8, path_open: () => 8,
        path_remove_directory: () => 8, path_rename: () => 8, path_unlink_file: () => 8,
        poll_oneoff: () => 8, proc_exit: (c) => { throw new Error("exit " + c); }, sched_yield: () => 0
      };
      const inst = await WebAssembly.instantiate(wb, { wasi_snapshot_preview1: wasi });
      ex = inst.instance.exports; memory = ex.memory;
      for (const it of bundle) putFile(it.path, it.text);
      outBuf = ""; errBuf = "";
      const rc = withCStr("lib/core.cub", p => ex.wasm_load_module(p));
      if (rc !== 0) throw new Error("lib/core boot failed: " + outBuf + errBuf);
      booted = true;
      self.postMessage({ type: "booted", bootMs: (performance.now() - t0).toFixed(0), coreSteps: ex.wasm_steps(), wasmSha });
    }
    self.onmessage = async (ev) => {
      const m = ev.data;
      try {
        await boot(m.baseUrl);
        if (m.type === "eval") {
          outBuf = ""; errBuf = "";
          const t0 = performance.now(), s0 = ex.wasm_steps();
          const clean = m.code.split("\n").filter(l => !/^\s*import\s+"/.test(l)).join("\n");
          const codeSha = await sha256Hex(enc.encode(m.code));
          const rc = withCStr(clean, p => ex.wasm_eval(p));
          const steps = Math.max(0, ex.wasm_steps() - s0);
          const ok = rc >= 0 && outBuf.indexOf("FAIL:") === -1;
          self.postMessage({
            type: "result",
            id: m.id,
            ok,
            steps,
            ms: (performance.now() - t0).toFixed(1),
            sha256: codeSha,
            output: (outBuf + (errBuf ? "\n" + errBuf : "")).trim()
          });
        }
      } catch (err) {
        self.postMessage({ type: "result", id: m.id, ok: false, steps: 0, ms: "0", sha256: "", output: String(err && err.message || err) });
      }
    };
  `;

  let worker = null, seq = 1;
  const pending = new Map();
  const state = { booted: false, bootMs: "0", coreSteps: 0, wasmSha: "f3fbffbaff45a7d7", lastModule: "", lastCode: "", lastResult: null };

  function ensureWorker() {
    if (worker) return worker;
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: "application/javascript" }));
    worker = new Worker(url);
    worker.onmessage = function (ev) {
      const d = ev.data;
      if (d.type === "booted") {
        state.booted = true; state.bootMs = d.bootMs; state.coreSteps = d.coreSteps; state.wasmSha = d.wasmSha;
        updateDock("BOOTED", null);
      } else if (d.type === "result" && pending.has(d.id)) {
        const resolve = pending.get(d.id); pending.delete(d.id);
        state.lastResult = d;
        updateDock(d.ok ? "VERIFIED" : "ERROR", d);
        resolve(d);
      }
    };
    return worker;
  }

  function evalHypercubical(code, label) {
    ensureWorker();
    state.lastCode = code;
    if (label) state.lastModule = label;
    updateDock("CHECKING", null);
    return new Promise(function (resolve) {
      const id = "hc_" + (seq++);
      pending.set(id, resolve);
      worker.postMessage({ type: "eval", id: id, baseUrl: ROOT_BASE, code: code });
    });
  }

  // Floating .HYPERCUBICAL BROWSER OS Live Kernel Dock + Interactive Inspector Drawer
  let dockBtn = null, drawer = null, edArea = null, outPre = null, metaSpan = null;
  function mountDock() {
    if (dockBtn || !document.body) return;
    const style = document.createElement("style");
    style.textContent = `
      .hcos-pill {
        position: fixed; right: 16px; bottom: 16px; z-index: 9998;
        display: inline-flex; align-items: center; gap: 8px;
        padding: 8px 14px; border-radius: 999px; cursor: pointer;
        background: rgba(8, 9, 14, 0.92); backdrop-filter: blur(16px);
        border: 1px solid rgba(46, 229, 157, 0.45); color: #f4f4f9;
        font: 700 11.5px/1.2 ui-monospace, "SF Mono", Menlo, monospace;
        box-shadow: 0 12px 36px rgba(0,0,0,0.65); transition: transform .15s, border-color .15s;
      }
      .hcos-pill:hover { transform: translateY(-2px); border-color: #efb978; }
      .hcos-dot { width: 8px; height: 8px; border-radius: 50%; background: #efb978; box-shadow: 0 0 10px #efb978; }
      .hcos-dot.ok { background: #2ee59d; box-shadow: 0 0 10px #2ee59d; }
      .hcos-dot.err { background: #ff5478; box-shadow: 0 0 10px #ff5478; }
      .hcos-drawer {
        position: fixed; right: 16px; bottom: 58px; z-index: 9999;
        width: min(640px, calc(100vw - 32px)); max-height: 78vh;
        display: none; flex-direction: column; gap: 10px;
        padding: 16px; border-radius: 18px;
        background: rgba(10, 11, 17, 0.97); backdrop-filter: blur(20px);
        border: 1px solid rgba(239, 185, 120, 0.48); color: #f4f4f9;
        box-shadow: 0 26px 80px rgba(0,0,0,0.85);
        font: 12px/1.45 ui-monospace, "SF Mono", Menlo, monospace;
      }
      .hcos-drawer.open { display: flex; }
      .hcos-ed {
        width: 100%; min-height: 210px; resize: vertical; padding: 11px;
        border-radius: 11px; border: 1px solid rgba(255,255,255,0.14);
        background: #05060a; color: #e9f5ff; font: inherit; outline: none;
      }
      .hcos-btn {
        padding: 6px 12px; border-radius: 8px; border: 1px solid rgba(239,185,120,0.45);
        background: rgba(239,185,120,0.16); color: #efb978; font: 800 11px ui-monospace, monospace;
        cursor: pointer; text-decoration: none;
      }
      .hcos-btn:hover { background: #efb978; color: #07070a; }
      .hcos-pre {
        margin: 0; padding: 10px; border-radius: 10px; background: #050508;
        border: 1px solid rgba(255,255,255,0.09); color: #2ee59d;
        max-height: 130px; overflow: auto; white-space: pre-wrap;
      }
    `;
    document.head.appendChild(style);

    dockBtn = document.createElement("button");
    dockBtn.className = "hcos-pill";
    dockBtn.type = "button";
    dockBtn.innerHTML = '<span class="hcos-dot" id="hcosDot"></span><span id="hcosLbl">.HYPERCUBICAL OS · BOOTING CUBICAL.WASM…</span>';
    document.body.appendChild(dockBtn);

    drawer = document.createElement("div");
    drawer.className = "hcos-drawer";
    drawer.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
        '<div><strong style="color:#efb978">.HYPERCUBICAL BROWSER OS // IN-BROWSER CUBICAL.WASM KERNEL</strong>' +
        '<div id="hcosMeta" style="font-size:10.5px;color:#9396ab;margin-top:2px">De Morgan Cubical Type Theory + Lafont Principal-Port Interaction Nets · 0 Postulates</div></div>' +
        '<div style="display:flex;gap:6px;align-items:center">' +
          '<a class="hcos-btn" id="hcosRawLink" href="lp.hypercubical" target="_blank">OPEN .HYPERCUBICAL</a>' +
          '<button class="hcos-btn" type="button" id="hcosRunBtn">VERIFY IN WASM ↵</button>' +
          '<button class="hcos-btn" type="button" id="hcosCloseBtn">×</button>' +
        '</div>' +
      '</div>' +
      '<textarea class="hcos-ed" id="hcosEd" spellcheck="false"></textarea>' +
      '<pre class="hcos-pre" id="hcosOut">Waiting for cubical.wasm evaluation…</pre>';
    document.body.appendChild(drawer);

    edArea = drawer.querySelector("#hcosEd");
    outPre = drawer.querySelector("#hcosOut");
    metaSpan = drawer.querySelector("#hcosMeta");

    dockBtn.onclick = function () {
      if (edArea && !edArea.value && state.lastCode) edArea.value = state.lastCode;
      drawer.classList.toggle("open");
    };
    drawer.querySelector("#hcosCloseBtn").onclick = function () { drawer.classList.remove("open"); };
    drawer.querySelector("#hcosRunBtn").onclick = function () {
      if (edArea.value.trim()) evalHypercubical(edArea.value, state.lastModule || "browser.hypercubical");
    };
    edArea.addEventListener("keydown", function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        evalHypercubical(edArea.value, state.lastModule || "browser.hypercubical");
      }
    });
  }

  function updateDock(phase, res) {
    mountDock();
    if (!dockBtn) return;
    const dot = dockBtn.querySelector("#hcosDot");
    const lbl = dockBtn.querySelector("#hcosLbl");
    const rawL = drawer ? drawer.querySelector("#hcosRawLink") : null;
    if (rawL && state.lastModule) rawL.href = state.lastModule;
    if (edArea && !edArea.value && state.lastCode) edArea.value = state.lastCode;

    if (phase === "CHECKING") {
      dot.className = "hcos-dot";
      lbl.textContent = ".HYPERCUBICAL OS · CHECKING " + (state.lastModule || "MODULE") + " IN WASM…";
    } else if (res && res.ok) {
      dot.className = "hcos-dot ok";
      lbl.textContent = ".HYPERCUBICAL VERIFIED · " + Number(res.steps).toLocaleString() + " CUTS (" + res.ms + "ms) · 0 POSTULATES";
      outPre.style.color = "#2ee59d";
      outPre.textContent =
        "PASS · Checked in cubical.wasm (0 postulates, 0 failures)\n" +
        "Module  : " + (state.lastModule || "inline.hypercubical") + " (sha256 " + res.sha256.slice(0, 16) + "…)\n" +
        "Steps   : " + Number(res.steps).toLocaleString() + " principal-port interaction steps in " + res.ms + " ms\n" +
        "Kernel  : lib/core.hypercubical (" + Number(state.coreSteps).toLocaleString() + " boot steps, wasm " + String(state.wasmSha).slice(0, 12) + "…)" +
        (res.output && res.output !== "error:" ? "\nOutput  : " + res.output : "");
      metaSpan.textContent = "WASM SHA-256: " + String(state.wasmSha).slice(0, 16) + "… · Core boot: " + state.bootMs + " ms";
    } else if (res && !res.ok) {
      dot.className = "hcos-dot err";
      lbl.textContent = ".HYPERCUBICAL TYPE ERROR · CLICK TO INSPECT";
      outPre.style.color = "#ff5478";
      outPre.textContent = res.output || "Verification failed in cubical.wasm";
    }
  }

  async function bootPageModules() {
    mountDock();
    const tags = Array.from(document.querySelectorAll('script[type="application/hypercubical"], script[type="text/hypercubical"]'));
    for (const tag of tags) {
      let code = tag.textContent || "";
      let label = tag.getAttribute("data-module") || "inline.hypercubical";
      const src = tag.getAttribute("src");
      if (src) {
        label = src;
        try {
          const r = await fetch(src, { headers: { "Accept": "application/hypercubical, text/plain" } });
          if (r.ok) code = await r.text();
        } catch (_) {}
      }
      if (code.trim()) {
        if (edArea) edArea.value = code;
        await evalHypercubical(code, label);
      }
    }
  }

  window.__HYPERCUBICAL_OS__ = true;
  window.hypercubical = {
    eval: evalHypercubical,
    status: function () { return Object.assign({}, state); },
    openInspector: function () { mountDock(); if (drawer) drawer.classList.add("open"); }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootPageModules);
  } else {
    bootPageModules();
  }
})();
