// X（x.com）：在 X 自己的頁面環境（MAIN world）裡執行，document_start 就載入，比 X 的程式早。
// Doomn't 的貼文清單不用 X 畫的清單，改成只向 X 拿資料、自己畫（x/content.js 的「自己的貼文清單」）。這份腳本負責拿資料：
//   1. 看 X 自己發出的時間軸請求（XMLHttpRequest；GraphQL 的 HomeTimeline、HomeLatestTimeline、UserOriginalsTimeline、
//      ListLatestTweetsTimeline、SearchTimeline、GenericTimelineById 等），把回應和請求的樣板（網址、標頭、內容）
//      用 window.postMessage 交給 x/content.js（{ dx: "resp" }）。
//   2. x/content.js 要下一頁時（{ dx: "fetch", req, cursor }）：照 X 自己的樣板、只換掉 cursor 再發一次，回傳 { dx: "fetched" }。
//      用的是使用者自己登入的 X（同一個網站、同樣的 cookie），只讀不寫。
//   3. 擋住 X 自己的「下一頁」：X 原本的清單藏起來以後還是會一直往下載入（2026-12-02 量：9 秒 4 次）。
//      x/content.js 說要擋（{ dx: "block", on: true }）時，X 自己發的、帶 cursor 的時間軸請求不送出（一直停在「等待中」，X 就不會再要）。
//      第一批（沒有 cursor）照常送出，Doomn't 就是拿它來畫第一頁。
// x/content.js 還沒準備好之前收到的回應先存著（最多 20 個），收到 { dx: "hello" } 再一起送過去。
(function () {
  if (window.__doomntXHook) return;
  window.__doomntXHook = true;

  const TIMELINE_OP = /^(HomeTimeline|HomeLatestTimeline|ListLatestTweetsTimeline|SearchTimeline|GenericTimelineById|User[A-Za-z]+)$/;
  const P = XMLHttpRequest.prototype;
  const origOpen = P.open;
  const origSetHeader = P.setRequestHeader;
  const origSend = P.send;
  let blockOn = false;
  let ready = false;
  const buffer = [];

  function post(msg) {
    if (ready) window.postMessage(msg, location.origin);
    else {
      buffer.push(msg);
      if (buffer.length > 20) buffer.shift();
    }
  }
  function opOf(url) {
    const m = /\/i\/api\/graphql\/[^/]+\/([A-Za-z]+)/.exec(url);
    return m ? m[1] : null;
  }
  function varsOf(url, body) {
    try {
      if (typeof body === "string" && body) return JSON.parse(body).variables || {};
    } catch {}
    try {
      const v = new URL(url, location.origin).searchParams.get("variables");
      return v ? JSON.parse(v) : {};
    } catch {
      return {};
    }
  }

  P.open = function (method, url) {
    this.__dx = { m: String(method), u: String(url), h: {} };
    return origOpen.apply(this, arguments);
  };
  P.setRequestHeader = function (k, v) {
    if (this.__dx) this.__dx.h[k] = v;
    return origSetHeader.apply(this, arguments);
  };
  P.send = function (body) {
    const d = this.__dx;
    const op = d && !this.__dxOwn ? opOf(d.u) : null;
    if (op && TIMELINE_OP.test(op)) {
      const vars = varsOf(d.u, body);
      // 擋：X 自己的下一頁（帶 cursor）。不呼叫 send，這個請求就一直沒有結果
      if (blockOn && vars.cursor) return;
      this.addEventListener("load", () => {
        if (this.status !== 200) return;
        const text = this.responseText || "";
        if (!text.includes('"instructions"')) return; // 不是時間軸（例如 UserByScreenName）
        let json;
        try {
          json = JSON.parse(text);
        } catch {
          return;
        }
        post({ dx: "resp", op, vars, req: { m: d.m, u: d.u, h: d.h, b: typeof body === "string" ? body : null }, json });
      });
    }
    return origSend.apply(this, arguments);
  };

  // 照樣板再發一次，只換 cursor（null = 第一批）和每次幾則
  function refetch(id, req, cursor, count) {
    const reply = (status, json) => window.postMessage({ dx: "fetched", id, status, json }, location.origin);
    try {
      let url = req.u;
      let body = req.b;
      const patch = (vars) => {
        const v = Object.assign({}, vars);
        if (cursor) v.cursor = cursor;
        else delete v.cursor;
        if (count) v.count = count;
        return v;
      };
      if (body) {
        const j = JSON.parse(body);
        j.variables = patch(j.variables || {});
        body = JSON.stringify(j);
      } else {
        const u = new URL(url, location.origin);
        const vars = JSON.parse(u.searchParams.get("variables") || "{}");
        u.searchParams.set("variables", JSON.stringify(patch(vars)));
        url = u.toString();
      }
      const x = new XMLHttpRequest();
      x.__dxOwn = true;
      origOpen.call(x, req.m, url);
      for (const [k, v] of Object.entries(req.h || {})) origSetHeader.call(x, k, v);
      x.withCredentials = true;
      x.onload = () => {
        let json = null;
        try {
          json = JSON.parse(x.responseText);
        } catch {}
        reply(x.status, json);
      };
      x.onerror = () => reply(0, null);
      origSend.call(x, body || null);
    } catch {
      reply(0, null);
    }
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || typeof e.data !== "object") return;
    const d = e.data;
    if (d.dx === "hello") {
      ready = true;
      while (buffer.length) window.postMessage(buffer.shift(), location.origin);
    } else if (d.dx === "block") blockOn = !!d.on;
    else if (d.dx === "fetch" && d.req && typeof d.req.u === "string") {
      // 只代發 X 自己網站的 GraphQL 請求
      let u;
      try {
        u = new URL(d.req.u, location.origin);
      } catch {
        return;
      }
      if (u.origin === location.origin && u.pathname.startsWith("/i/api/graphql/")) refetch(d.id, d.req, d.cursor || null, d.count || 0);
    }
  });
})();
