// X（x.com）：在 X 自己的頁面環境（MAIN world）裡執行，document_start 就載入，比 X 的程式早。
// Doomn't 的貼文清單不用 X 畫的清單，改成只向 X 拿資料、自己畫（x/content.js 的「自己的貼文清單」）。這份腳本負責拿資料：
//   1. 看 X 自己發出的時間軸請求（XMLHttpRequest；GraphQL 的 HomeTimeline、HomeLatestTimeline、UserOriginalsTimeline、
//      ListLatestTweetsTimeline、SearchTimeline、GenericTimelineById 等），把回應和請求的樣板（網址、標頭、內容）
//      用 window.postMessage 交給 x/content.js（{ dx: "resp" }）。
//   2. x/content.js 要下一頁時（{ dx: "fetch", req, cursor }）：照 X 自己的樣板、只換掉 cursor 再發一次，回傳 { dx: "fetched" }。
//      用的是使用者自己登入的 X（同一個網站、同樣的 cookie），只讀不寫。
//   3. 扣住 X 自己的「下一頁」：X 原本的清單藏起來以後還是會一直往下載入（2026-12-02 量：9 秒 4 次）。
//      x/content.js 說要扣（{ dx: "block", on: true }）時，X 自己發的、帶 cursor 的時間軸請求先不送出、存起來；
//      x/content.js 要下一頁時（{ dx: "release", cursor }）才把 cursor 對得上的那一個送出去，回應照樣交給 X 和 x/content.js。
//      這樣請求是 X 自己做的（帶 X 自己算的 x-client-transaction-id）：搜尋等請求照樣板重發會被 X 拒絕（404），X 自己發的才會過。
//      第一批（沒有 cursor）照常送出，Doomn't 就是拿它來畫第一頁。不扣了（{ on: false }）就把存著的全部送出。
//   4. 卡片上的按鈕（喜歡、轉推、書籤）：x/content.js 送 { dx: "act", op, vars }，這裡用 X 自己的 GraphQL 動作
//      （FavoriteTweet、UnfavoriteTweet、CreateRetweet、DeleteRetweet、CreateBookmark、DeleteBookmark）送出，回傳 { dx: "acted", ok }。
//      動作的 queryId 寫在 X 的主程式（abs.twimg.com/…/main.*.js）裡，第一次用到時讀一次；標頭用 X 最近一次自己發的 GraphQL 請求的。
//      只有使用者在卡片上按了按鈕才會送。
// x/content.js 還沒準備好之前收到的回應先存著（最多 20 個），收到 { dx: "hello" } 再一起送過去。
(function () {
  if (window.__doomntXHook) return;
  window.__doomntXHook = true;

  const TIMELINE_OP = /^(HomeTimeline|HomeLatestTimeline|ListLatestTweetsTimeline|SearchTimeline|GenericTimelineById|User[A-Za-z]+)$/;
  const P = XMLHttpRequest.prototype;
  const origOpen = P.open;
  const origSetHeader = P.setRequestHeader;
  const origSend = P.send;
  const origAbort = P.abort;
  let blockOn = false;
  const parked = []; // 扣住的 X 自己的下一頁：{ xhr, body, cursor }
  const wanted = new Set(); // x/content.js 要了、但 X 還沒發的 cursor：X 一發就直接送出
  let lastHeaders = null; // X 最近一次自己發的 GraphQL 請求的標頭（按鈕的動作要用）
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
    if (op && d.h.authorization) lastHeaders = Object.assign({}, d.h);
    if (op && TIMELINE_OP.test(op)) {
      const vars = varsOf(d.u, body);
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
      // 扣住：X 自己的下一頁（帶 cursor），等 x/content.js 要了再送
      if (blockOn && vars.cursor) {
        if (wanted.has(vars.cursor)) wanted.delete(vars.cursor);
        else {
          parked.push({ xhr: this, body, cursor: vars.cursor });
          if (parked.length > 20) parked.shift();
          return;
        }
      }
    }
    return origSend.apply(this, arguments);
  };
  // X 自己取消的請求（換頁面等）：不用再存著
  P.abort = function () {
    const i = parked.findIndex((p) => p.xhr === this);
    if (i >= 0) parked.splice(i, 1);
    return origAbort.apply(this, arguments);
  };
  function release(cursor) {
    const i = parked.findIndex((p) => p.cursor === cursor);
    if (i < 0) {
      wanted.add(cursor);
      return;
    }
    const p = parked.splice(i, 1)[0];
    origSend.call(p.xhr, p.body);
  }
  function releaseAll() {
    while (parked.length) {
      const p = parked.shift();
      origSend.call(p.xhr, p.body);
    }
  }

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
      // x-client-transaction-id 是 X 自己的程式每個請求算的防機器人驗證碼：不拿舊的重用（首頁的時間軸沒有它也接受）
      for (const [k, v] of Object.entries(req.h || {})) if (k.toLowerCase() !== "x-client-transaction-id") origSetHeader.call(x, k, v);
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

  // ---------- 按鈕的動作 ----------
  const ACTIONS = ["FavoriteTweet", "UnfavoriteTweet", "CreateRetweet", "DeleteRetweet", "CreateBookmark", "DeleteBookmark"];
  let queryIds = null;
  async function loadQueryIds() {
    if (queryIds) return queryIds;
    const found = {};
    const urls = [...document.scripts]
      .map((sc) => sc.src)
      .concat(performance.getEntriesByType("resource").map((r) => r.name))
      .filter((u) => /^https:\/\/abs\.twimg\.com\/responsive-web\/client-web\/main\.[\w.-]+\.js$/.test(u));
    for (const u of [...new Set(urls)]) {
      try {
        const txt = await (await fetch(u)).text();
        for (const op of ACTIONS) {
          const m = new RegExp('queryId:"([\\w-]+)",operationName:"' + op + '"').exec(txt);
          if (m) found[op] = m[1];
        }
      } catch {}
    }
    if (Object.keys(found).length) queryIds = found;
    return found;
  }
  async function act(id, op, vars) {
    const reply = (ok, status) => window.postMessage({ dx: "acted", id, ok, status }, location.origin);
    try {
      if (!ACTIONS.includes(op) || !lastHeaders) return reply(false, 0);
      const qid = (await loadQueryIds())[op];
      if (!qid) return reply(false, 0);
      const send = () =>
        new Promise((resolve) => {
          const x = new XMLHttpRequest();
          x.__dxOwn = true;
          origOpen.call(x, "POST", location.origin + "/i/api/graphql/" + qid + "/" + op);
          for (const [k, v] of Object.entries(lastHeaders)) {
            if (k.toLowerCase() === "x-client-transaction-id") continue; // X 的防機器人驗證碼：不重用
            origSetHeader.call(x, k, v);
          }
          if (!lastHeaders["content-type"]) origSetHeader.call(x, "content-type", "application/json");
          x.withCredentials = true;
          x.onload = () => {
            let ok = x.status === 200;
            try {
              const j = JSON.parse(x.responseText);
              if (j.errors && j.errors.length) ok = false;
            } catch {
              ok = false;
            }
            resolve({ ok, status: x.status });
          };
          x.onerror = () => resolve({ ok: false, status: 0 });
          origSend.call(x, JSON.stringify({ variables: vars, queryId: qid }));
        });
      const r = await send();
      reply(r.ok, r.status);
    } catch {
      reply(false, 0);
    }
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || typeof e.data !== "object") return;
    const d = e.data;
    if (d.dx === "hello") {
      ready = true;
      while (buffer.length) window.postMessage(buffer.shift(), location.origin);
    } else if (d.dx === "block") {
      blockOn = !!d.on;
      if (!blockOn) releaseAll();
    } else if (d.dx === "release" && typeof d.cursor === "string") release(d.cursor);
    else if (d.dx === "act" && typeof d.op === "string" && d.vars && typeof d.vars === "object") act(d.id, d.op, d.vars);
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
