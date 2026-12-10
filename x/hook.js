// X（x.com）：在 X 自己的頁面環境（MAIN world）裡執行，document_start 就載入，比 X 的程式早。
// 1. X 的清單放進一格（cellInnerDiv）的同一刻通知 x/content.js（doomnt-cell 事件，同步）：在 X 量那一格的高度之前藏好圖片，
//    不然 X 先量到有圖片的高度、之後再修正，貼文會跳（2026-12-10 量到）。
// 2. x/content.js 要翻譯時（{ dx: "translate" }），用 X 自己最近一個請求的登入標頭呼叫 Grok 翻譯，回傳 { dx: "translated" }。
// 2.57～2.83 這裡還負責向 X 拿時間軸資料；3.0 起清單由 X 自己畫，不需要了。
(function () {
  if (window.__doomntXHook) return;
  window.__doomntXHook = true;

  const P = XMLHttpRequest.prototype;
  const origOpen = P.open;
  const origSetHeader = P.setRequestHeader;
  const origSend = P.send;

  P.open = function (method, url) {
    this.__dx = { m: String(method), u: String(url), h: {} };
    return origOpen.apply(this, arguments);
  };
  P.setRequestHeader = function (k, v) {
    if (this.__dx) this.__dx.h[k] = v;
    return origSetHeader.apply(this, arguments);
  };
  // 最近一個 X 自己的 API 請求帶的登入標頭（不含 x-client-transaction-id）
  const AUTH_HEADERS = /^(authorization|x-csrf-token|x-twitter-auth-type|x-twitter-active-user|x-twitter-client-language)$/i;
  let authHeaders = null;
  P.send = function (body) {
    const d = this.__dx;
    if (d && !this.__dxOwn && /\/i\/api\//.test(d.u)) {
      const h = {};
      for (const [k, v] of Object.entries(d.h)) if (AUTH_HEADERS.test(k)) h[k] = v;
      if (h.authorization || h.Authorization) authHeaders = h;
    }
    return origSend.apply(this, arguments);
  };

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

  // React 把整格組好才放進頁面（放進去之後、componentDidMount 量高度之前），所以攔 appendChild／insertBefore 就夠了
  // （清單第一次出現時是整份一起放進來，所以看裡面有沒有貼文，不只看格子）
  const hasPost = (n) => n && n.nodeType === 1 && n.isConnected && (n.tagName === "ARTICLE" || n.getElementsByTagName("article").length > 0);
  for (const name of ["appendChild", "insertBefore"]) {
    const orig = Node.prototype[name];
    Node.prototype[name] = function (node) {
      const r = orig.apply(this, arguments);
      if (hasPost(node)) node.dispatchEvent(new CustomEvent("doomnt-cell", { bubbles: true }));
      return r;
    };
  }

  // 點進貼文的影片不自動播放，自己按才播（x/content.js 標 data-xc-focal）：照瀏覽器擋自動播放的方式回覆 X，X 就會顯示播放鍵。
  // 用 pause() 擋的話 X 會馬上再播，一直互相打架（2026-12-10 量到）
  let pressAt = 0;
  let press = null;
  for (const ev of ["pointerdown", "keydown"])
    window.addEventListener(
      ev,
      (e) => {
        pressAt = Date.now();
        press = e;
      },
      true,
    );
  // 點在影片的範圍裡（播放鍵不一定和影片包在同一層，GIF 就不是，所以看位置），或焦點在那則貼文裡按鍵
  function pressedOn(video) {
    if (!press || Date.now() - pressAt > 1500) return false;
    if (press.type === "keydown") return !!press.target.closest && !!press.target.closest("[data-xc-focal]");
    const b = video.getBoundingClientRect();
    return press.clientX >= b.left && press.clientX <= b.right && press.clientY >= b.top && press.clientY <= b.bottom;
  }
  const pressed = new WeakSet();
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (!pressed.has(this) && this.closest("[data-xc-focal]")) {
      if (pressedOn(this)) pressed.add(this);
      else return Promise.reject(new DOMException("play() failed because the user didn't interact", "NotAllowedError"));
    }
    return origPlay.apply(this, arguments);
  };

  // X 的清單上面變高時會 window.scrollBy 讓畫面不動；分頁時 x/content.js 已經補過（data-doomnt-owed），扣掉，不然會修過頭、貼文跳一下
  const origBy = window.scrollBy;
  window.scrollBy = function (x, y) {
    document.dispatchEvent(new CustomEvent("doomnt-scrollby"));
    // 剛切到首頁的分頁、還在最上面：X 會捲走再捲回來，整個不要
    if (document.documentElement.dataset.doomntOwed === "all") return;
    const owed = parseFloat(document.documentElement.dataset.doomntOwed) || 0;
    if (owed && arguments.length === 2 && typeof y === "number" && y * owed > 0) {
      y -= Math.sign(y) * Math.min(Math.abs(y), Math.abs(owed));
      return origBy.call(window, x, y);
    }
    return origBy.apply(window, arguments);
  };

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || typeof e.data !== "object") return;
    const d = e.data;
    if (d.dx === "translate" && typeof d.post === "string" && /^\d+$/.test(d.post) && typeof d.lang === "string" && /^[A-Za-z-]{2,10}$/.test(d.lang)) translate(d.id, d.post, d.lang);
  });
})();
