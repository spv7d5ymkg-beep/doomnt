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
// x/content.js 還沒準備好之前收到的回應先存著（最多 20 個），收到 { dx: "hello" } 再一起送過去。
(function () {
  if (window.__doomntXHook) return;
  window.__doomntXHook = true;

  // TweetDetail：貼文頁（貼文本身、上層貼文串、回覆），x/content.js 用來把回覆畫成樹狀
  const TIMELINE_OP = /^(HomeTimeline|HomeLatestTimeline|ListLatestTweetsTimeline|SearchTimeline|GenericTimelineById|TweetDetail|User[A-Za-z]+)$/;
  const P = XMLHttpRequest.prototype;
  const origOpen = P.open;
  const origSetHeader = P.setRequestHeader;
  const origSend = P.send;
  const origAbort = P.abort;
  let blockOn = false;
  const parked = []; // 扣住的 X 自己的下一頁：{ xhr, body, cursor }
  const wanted = new Set(); // x/content.js 要了、但 X 還沒發的 cursor：X 一發就直接送出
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
  // 最近一個 X 自己的 API 請求帶的登入標頭（翻譯用；不含 x-client-transaction-id）
  const AUTH_HEADERS = /^(authorization|x-csrf-token|x-twitter-auth-type|x-twitter-active-user|x-twitter-client-language)$/i;
  let authHeaders = null;
  P.send = function (body) {
    const d = this.__dx;
    if (d && !this.__dxOwn && /\/i\/api\//.test(d.u)) {
      const h = {};
      for (const [k, v] of Object.entries(d.h)) if (AUTH_HEADERS.test(k)) h[k] = v;
      if (h.authorization || h.Authorization) authHeaders = h;
    }
    const op = d && !this.__dxOwn ? opOf(d.u) : null;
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

  // 照樣板再發一次，只換 cursor（null = 第一批）和每次幾則；TweetDetail 還可以換 focalTweetId（要哪一則的回覆）
  function refetch(id, req, cursor, count, focal) {
    const reply = (status, json) => window.postMessage({ dx: "fetched", id, status, json }, location.origin);
    try {
      let url = req.u;
      let body = req.b;
      const patch = (vars) => {
        const v = Object.assign({}, vars);
        if (cursor) v.cursor = cursor;
        else delete v.cursor;
        if (count) v.count = count;
        if (focal) v.focalTweetId = focal;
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

  // Grok 翻譯（X 的「翻譯貼文」按鈕用的同一個 API）：2026-12-09 使用者同意試不帶 x-client-transaction-id 的請求。
  // 登入標頭用 X 自己最近一個請求的（authHeaders），回傳 { dx: "translated" }
  const TRANSLATE_URL = "https://api.x.com/2/grok/translation.json";
  function translate(id, postId, lang) {
    const reply = (status, json, rl) => window.postMessage({ dx: "translated", id, status, json, rl: rl || null }, location.origin);
    if (!authHeaders) return reply(0, null);
    try {
      const x = new XMLHttpRequest();
      x.__dxOwn = true;
      origOpen.call(x, "POST", TRANSLATE_URL);
      for (const [k, v] of Object.entries(authHeaders)) origSetHeader.call(x, k, v);
      origSetHeader.call(x, "content-type", "application/json");
      x.withCredentials = true;
      x.onload = () => {
        // 回應可能是一個 JSON，也可能是一行一個 JSON 的串流：一律回傳陣列
        const json = [];
        for (const line of String(x.responseText || "").split("\n")) {
          try {
            if (line.trim()) json.push(JSON.parse(line));
          } catch {}
        }
        // 用量上限（x-rate-limit-*；reset 是秒數的時間戳記）：429 的時候 x/content.js 停到 reset
        const num = (h) => {
          const v = parseInt(x.getResponseHeader(h), 10);
          return Number.isFinite(v) ? v : null;
        };
        reply(x.status, json, { limit: num("x-rate-limit-limit"), remaining: num("x-rate-limit-remaining"), reset: num("x-rate-limit-reset") });
      };
      x.onerror = () => reply(0, null);
      origSend.call(x, JSON.stringify({ content_type: "POST", id: postId, dst_lang: lang }));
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
    } else if (d.dx === "block") {
      blockOn = !!d.on;
      if (!blockOn) releaseAll();
    } else if (d.dx === "release" && typeof d.cursor === "string") release(d.cursor);
    else if (d.dx === "translate" && typeof d.post === "string" && /^\d+$/.test(d.post) && typeof d.lang === "string" && /^[A-Za-z-]{2,10}$/.test(d.lang)) translate(d.id, d.post, d.lang);
    else if (d.dx === "fetch" && d.req && typeof d.req.u === "string") {
      // 只代發 X 自己網站的 GraphQL 請求
      let u;
      try {
        u = new URL(d.req.u, location.origin);
      } catch {
        return;
      }
      if (u.origin === location.origin && u.pathname.startsWith("/i/api/graphql/")) refetch(d.id, d.req, d.cursor || null, d.count || 0, typeof d.focal === "string" && /^\d+$/.test(d.focal) ? d.focal : null);
    }
  });
})();
