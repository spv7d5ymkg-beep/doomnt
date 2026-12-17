// X（x.com）：在 X 自己的頁面環境（MAIN world）裡執行，document_start 就載入，比 X 的程式早。
// 1. X 的清單放進一格（cellInnerDiv）的同一刻通知 x/content.js（doomnt-cell 事件，同步）：在 X 量那一格的高度之前藏好圖片，
//    不然 X 先量到有圖片的高度、之後再修正，貼文會跳（2026-12-10 量到）。
// 2. 5 分鐘倒數中重新整理：首頁看到的還是同一批貼文（sendHome）。
//    首頁一次只給 X 10／30 則，下一批等使用者按（hold）；新貼文等使用者按（withhold）。
// 3. x/content.js 要翻譯時（{ dx: "translate" }），用 X 自己最近一個請求的登入標頭呼叫 Grok 翻譯，回傳 { dx: "translated" }。
// 2.57～2.83 這裡還負責向 X 拿時間軸資料；3.0 起清單由 X 自己畫，不需要了。
(function () {
  if (window.__doomntXHook) return;
  window.__doomntXHook = true;

  // 貼文清單：首頁、列表、個人頁、搜尋、新聞故事和 Global Trending、書籤、喜歡的（2026-12-17 起都一次只給 X 10／30 則）
  const HOME_OP = /\/graphql\/[^/]+\/(HomeTimeline|HomeLatestTimeline|ListLatestTweetsTimeline|ListRankedTweetsTimeline|User\w*Timeline|UserTweets\w*|UserMedia|UserHighlightsTweets|Likes|Bookmarks|SearchTimeline|GenericTimelineById)(?:\?|$)/;
  const P = XMLHttpRequest.prototype;
  const origOpen = P.open;
  const origSetHeader = P.setRequestHeader;
  const origSend = P.send;

  P.open = function (method, url) {
    this.__dx = { m: String(method), u: String(url), h: {} };
    if (HOME_OP.test(this.__dx.u)) this.addEventListener("readystatechange", () => rewrite(this));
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
      const q = homeQuery(d, body);
      if (q) {
        d.q = q;
        if (bottoms.has(q.cursor)) return hold(this, q, arguments);
      }
      if (q && q.home) return sendHome(this, q, arguments);
    }
    return origSend.apply(this, arguments);
  };

  // ---------- 重新整理也不能提早看到新貼文（使用者 2026-12-11 要的） ----------
  // 首頁一打開，X 就要整份貼文（HomeTimeline 等，沒有 cursor）。5 分鐘倒數中（x/content.js 的 COOL_KEY）重新整理、開新分頁時，
  // 不送出去，把倒數開始後拿到的那一份原封不動交給 X：看到的是同一批貼文。那一份存在 IndexedDB（doomnt 的 feed，只在這台電腦）。
  // 每個分頁（追蹤中、列表…）每 5 分鐘可以真的拿一次。按「顯示 N 則貼文」載入的（有 cursor，接在最上面）也併進去。
  const COOL_MS = 5 * 60 * 1000;
  const COOL_KEY = "doomntXRefreshAt";
  const coolStart = () => {
    const at = +localStorage.getItem(COOL_KEY) || 0;
    const now = Date.now();
    return at <= now && now - at < COOL_MS ? at : 0;
  };
  function homeQuery(d, body) {
    const home = location.pathname === "/home";
    const m = d.u.match(HOME_OP);
    if (!m) return null;
    try {
      const v = typeof body === "string" && body ? JSON.parse(body).variables : JSON.parse(new URL(d.u, location.origin).searchParams.get("variables"));
      const me = (document.cookie.match(/(?:^|; )twid=([^;]+)/) || [])[1] || "";
      const what = v.tag || v.listId || v.userId || v.timelineId || (v.rawQuery !== undefined ? v.rawQuery + "|" + (v.product || "") : "");
      return { key: [me, m[1], what].join("|"), cursor: v.cursor || "", home };
    } catch {
      return null;
    }
  }
  const dbOpen = new Promise((resolve) => {
    try {
      const r = indexedDB.open("doomnt", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("feed");
      r.onsuccess = () => resolve(r.result);
      r.onerror = r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  function dbRun(mode, fn) {
    const job = dbOpen.then(
      (db) =>
        new Promise((resolve) => {
          if (!db) return resolve(null);
          const r = fn(db.transaction("feed", mode).objectStore("feed"));
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => resolve(null);
        }),
    );
    return Promise.race([job, new Promise((r) => setTimeout(r, 800, null))]).catch(() => null);
  }
  const dbPut = (key, rec) => dbRun("readwrite", (s) => s.put(rec, key));
  const feeds = new Map(); // key → { at, text, headers, top: 看過的最上面的 cursor, news: 還沒按出來的新貼文（回應的 JSON） }
  let mergeUntil = 0; // 剛按過「顯示 N 則貼文」：到這個時間以前拿到的新貼文直接併進去
  // 回應裡的貼文：{ entries, top: 最上面的 cursor }
  function lineOf(o, n) {
    if (!o || typeof o !== "object" || n > 5) return null;
    if (Array.isArray(o.instructions)) return o;
    for (const k in o) {
      const r = lineOf(o[k], n + 1);
      if (r) return r;
    }
    return null;
  }
  function timelineOf(json) {
    const t = lineOf(json && json.data, 0);
    const add = t && t.instructions.find((i) => i.type === "TimelineAddEntries" && Array.isArray(i.entries));
    const top = add && add.entries.find((x) => /^cursor-top/.test(x.entryId));
    return add ? { entries: add.entries, set: (list) => (add.entries = list), top } : null;
  }
  function remember(key, text, headers) {
    const f = { at: Date.now(), text, headers, top: new Set(), news: [] };
    feeds.set(key, f);
    try {
      const t = timelineOf(JSON.parse(text));
      if (t && t.top) f.top.add(t.top.content.value);
    } catch {}
    return f;
  }
  function save(key, f) {
    f.at = Date.now();
    dbPut(key, { at: f.at, text: f.text, headers: f.headers });
  }
  function mergeNews(key) {
    const f = feeds.get(key);
    if (!f || !f.news.length) return;
    try {
      const json = JSON.parse(f.text);
      const t = timelineOf(json);
      let list = t.entries;
      for (const j of f.news) {
        const n = timelineOf(j);
        const fresh = n.entries.filter((x) => !/^cursor-/.test(x.entryId));
        const ids = new Set(fresh.map((x) => x.entryId));
        list = [...fresh, ...list.filter((x) => !ids.has(x.entryId))];
        const top = list.find((x) => /^cursor-top/.test(x.entryId));
        if (top && n.top) top.content.value = n.top.content.value;
      }
      t.set(list);
      f.news = [];
      f.text = JSON.stringify(json);
      save(key, f);
    } catch {}
  }
  document.addEventListener("doomnt-refreshed", () => {
    mergeUntil = Date.now() + 10000;
    for (const key of feeds.keys()) mergeNews(key);
  });
  // 把存著的回應交給 X：看起來跟伺服器回的一樣
  function answer(x, rec, text = rec.text) {
    const heads = {};
    for (const l of String(rec.headers).split("\r\n")) {
      const i = l.indexOf(":");
      if (i > 0) heads[l.slice(0, i).toLowerCase()] = l.slice(i + 1).trim();
    }
    const props = {
      readyState: 4,
      status: 200,
      statusText: "OK",
      responseURL: new URL(x.__dx.u, location.origin).href,
      responseText: text,
      response: x.responseType === "json" ? JSON.parse(text) : text,
      getAllResponseHeaders: () => rec.headers,
      getResponseHeader: (k) => heads[String(k).toLowerCase()] ?? null,
    };
    for (const [k, value] of Object.entries(props)) Object.defineProperty(x, k, { configurable: true, value });
    for (const t of ["readystatechange", "load", "loadend"]) x.dispatchEvent(new ProgressEvent(t));
  }
  const origAbort = P.abort;
  P.abort = function () {
    this.__dxAborted = true;
    return origAbort.apply(this, arguments);
  };
  function sendHome(x, q, args) {
    const go = () => {
      try {
        origSend.apply(x, args);
      } catch {}
    };
    document.documentElement.dataset.doomntFeed = ""; // x/content.js：倒數由這裡開始算
    x.addEventListener("load", () => {
      if (x.status !== 200 || x.__dxServed) return;
      const text = x.__dxRaw || (x.responseType === "" || x.responseType === "text" ? x.responseText : "");
      if (!text) return;
      if (!q.cursor) {
        const f = remember(q.key, text, x.getAllResponseHeaders());
        dbPut(q.key, { at: f.at, text, headers: f.headers });
        return;
      }
      const f = feeds.get(q.key);
      if (!f || !f.top.has(q.cursor)) return; // 往下載入的
      try {
        const json = JSON.parse(text);
        const t = timelineOf(json);
        if (!t) return;
        if (t.top) f.top.add(t.top.content.value);
        if (Date.now() >= mergeUntil) return; // 沒按「顯示新貼文」拿到的不給 X 看，也不存
        if (t.entries.some((e) => !/^cursor-/.test(e.entryId))) f.news.push(json);
        if (f.news.length) mergeNews(q.key);
        else save(q.key, f); // 沒有新貼文：存著的那一份就是最新的
      } catch {}
    });
    const since = coolStart();
    if (q.cursor) return go();
    if (!since) {
      localStorage.setItem(COOL_KEY, String(Date.now()));
      return go();
    }
    dbRun("readonly", (s) => s.get(q.key)).then((rec) => {
      if (x.__dxAborted) return;
      if (!rec || rec.at < since) return go();
      x.__dxServed = true;
      remember(q.key, rec.text, rec.headers).at = rec.at;
      answer(x, rec, cut(rec.text, q.key, rec.headers));
    });
  }

  // ---------- 首頁一次只給 X 10／30 則（使用者 2026-12-11 同意的新做法） ----------
  // X 的清單完全交給 X 排，Doomn't 只改資料：伺服器給的一批切成幾段，段與段之間放一個 Doomn't 自己的 cursor（dx:…）。
  // X 往下要下一批的請求先留著（hold），使用者按了「再看 N 則」（doomnt-more）才處理：dx: 的用剩下的貼文回覆、不送出去；真的 cursor 才送。
  // 看不懂的回應原封不動給 X。
  const bottoms = new Map(); // 往下的 cursor → { key, rest: 剩下的貼文, real: 真的 cursor 那一項, shell: 回應的外殼, headers }
  const held = new Map(); // key → 留著的請求 { x, go }
  const tail = new Map(); // key → 目前最下面那一段（bottoms 的值）
  const given = new Map(); // key → 給過 X 的貼文 ID（content.js 用畫面上的貼文問是哪一個分頁）
  const newer = new Map(); // key → 伺服器上有幾則新貼文還沒給 X
  let seq = 0;
  const perPage = () => (+localStorage.getItem("doomntXPageSize") === 30 ? 30 : 10);
  const isCursor = (e) => /^cursor-/.test(e.entryId);
  const postsIn = (e) =>
    /^promoted/.test(e.entryId) || (e.content && e.content.displayType === "VerticalGrid") ? 0 : /^tweet-/.test(e.entryId) ? 1 : Array.isArray(e.content && e.content.items) ? e.content.items.filter((i) => /-tweet-\d+$/.test(i.entryId)).length : 0;
  function note(key, list) {
    const ids = given.get(key) || new Set();
    given.set(key, ids);
    for (const m of JSON.stringify(list).matchAll(/"rest_id":"(\d+)"/g)) ids.add(m[1]);
  }
  // 一段：貼文 n 則，剩下的記在 dx: cursor
  function piece(key, list, real, shell, headers) {
    const n = perPage();
    let count = 0;
    let i = 0;
    while (i < list.length && count < n) count += postsIn(list[i++]);
    let rest = list.slice(i);
    if (!rest.some(postsIn)) {
      i = list.length;
      rest = [];
    }
    const take = list.slice(0, i);
    note(key, take);
    let end = real;
    if (rest.length) {
      const last = take[take.length - 1];
      const value = "dx:" + Date.now() + ":" + ++seq;
      const sort = String(BigInt(last.sortIndex) - 1n);
      end = JSON.parse(JSON.stringify(real));
      Object.assign(end, { entryId: "cursor-bottom-" + sort, sortIndex: sort });
      end.content.value = value;
      bottoms.set(value, { key, rest, real, shell, headers });
    } else if (real) bottoms.set(real.content.value, { key });
    if (end) tail.set(key, bottoms.get(end.content.value));
    return end ? [...take, end] : take;
  }
  // clear：按了「顯示新貼文」，X 先清空清單，只留最新的 N 則（使用者 2026-12-11 要的）
  function cut(text, key, headers, clear) {
    try {
      const json = JSON.parse(text);
      const t = timelineOf(json);
      if (!t) return text;
      const real = t.entries.find((e) => /^cursor-bottom/.test(e.entryId));
      if (!real) return text;
      if (!t.entries.some(postsIn)) return text; // 沒有貼文（照片格狀、新聞列表等）：照 X 原本的
      const list = t.entries.filter((e) => !isCursor(e));
      const marks = t.entries.filter((e) => isCursor(e) && e !== real);
      // 併過新貼文的那一份（mergeNews）：往上的 cursor 還留在舊的位置，會跑到這一段的下面，X 就不再往下載入
      const high = list.reduce((m, e) => (BigInt(e.sortIndex) > m ? BigInt(e.sortIndex) : m), 0n);
      for (const m of marks) if (/^cursor-top/.test(m.entryId) && BigInt(m.sortIndex) <= high) m.sortIndex = String(high + 1n);
      t.set([]);
      const shell = JSON.stringify(json);
      t.set([...marks, ...piece(key, list, real, shell, headers)]);
      const line = lineOf(json.data, 0);
      if (clear) line.instructions = [{ type: "TimelineClearCache" }, ...line.instructions.filter((i) => i.type !== "TimelineClearCache")];
      return JSON.stringify(json);
    } catch {
      return text;
    }
  }
  // 新貼文：還沒按（或倒數中）就不給 X，X 才不會在清單上面插東西；只記有幾則
  function withhold(text, q) {
    try {
      const json = JSON.parse(text);
      const t = timelineOf(json);
      if (!t) return text;
      newer.set(q.key, Math.max(newer.get(q.key) || 0, t.entries.reduce((n, e) => n + postsIn(e), 0)));
      if (t.top) t.top.content.value = q.cursor; // 下次還是從同一個地方問
      t.set(t.entries.filter(isCursor));
      return JSON.stringify(json);
    } catch {
      return text;
    }
  }
  function rewrite(x) {
    const q = x.__dx && x.__dx.q;
    if (x.readyState !== 4 || x.status !== 200 || x.__dxServed || x.__dxRaw || !q) return;
    let raw;
    try {
      raw = x.responseText;
    } catch {
      return;
    }
    if (!raw) return;
    x.__dxRaw = raw;
    const f = feeds.get(q.key);
    let text = raw;
    if (!q.cursor || bottoms.has(q.cursor)) {
      if (!q.cursor) newer.delete(q.key);
      text = cut(raw, q.key, x.getAllResponseHeaders(), q.home && !q.cursor && Date.now() < mergeUntil);
    } else if (f && f.top.has(q.cursor)) {
      if (Date.now() >= mergeUntil) text = withhold(raw, q);
      else {
        newer.delete(q.key);
        // 併進存著的那一份，整份重新從最新的 N 則開始；以前看過的也要再按「再看 N 則」
        try {
          f.news.push(JSON.parse(raw));
        } catch {}
        mergeNews(q.key);
        text = cut(f.text, q.key, f.headers, true);
      }
    }
    if (text === raw) return;
    for (const k of ["responseText", "response"]) Object.defineProperty(x, k, { configurable: true, value: text });
  }
  function hold(x, q, args) {
    const { key } = bottoms.get(q.cursor);
    held.set(key, {
      x,
      go() {
        const b = tail.get(key) || bottoms.get(q.cursor); // 留著的期間按過「顯示新貼文」：從新的那一段接下去
        if (!b.rest) return origSend.apply(x, args);
        const json = JSON.parse(b.shell);
        const t = timelineOf(json);
        t.set(piece(b.key, b.rest, b.real, b.shell, b.headers));
        const line = lineOf(json.data, 0);
        line.instructions = line.instructions.filter((i) => i.type === "TimelineAddEntries"); // 不要清掉上面的
        x.__dxServed = true;
        answer(x, b, JSON.stringify(json));
      },
    });
  }
  // x/content.js 問（同步）：畫面上這些貼文是哪個分頁的、還有沒有下一段、幾則新貼文
  function keyOf(ids) {
    let best = null;
    let most = 0;
    for (const [key, set] of given) {
      const n = ids.filter((id) => set.has(id)).length;
      if (n > most) [best, most] = [key, n];
    }
    return best;
  }
  const idList = (e) => String(e.detail || "").split(",").filter(Boolean);
  document.addEventListener("doomnt-ask", (e) => {
    const key = keyOf(idList(e));
    const h = key && held.get(key);
    if (h && h.x.__dxAborted) held.delete(key);
    document.documentElement.dataset.doomntMore = key ? (held.has(key) ? 1 : 0) + "|" + (newer.get(key) || 0) : "";
  });
  document.addEventListener("doomnt-more", (e) => {
    const key = keyOf(idList(e));
    const h = key && held.get(key);
    if (!h) return;
    held.delete(key);
    h.go();
  });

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
        press = e.target.closest && e.target.closest("[data-xc-hold]") ? null : e; // 點模糊的影片只是開始倒數，不算按播放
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
    if (!pressed.has(this) && this.closest("[data-xc-focal], [data-xc-hold]")) {
      if (pressedOn(this)) pressed.add(this);
      else return Promise.reject(new DOMException("play() failed because the user didn't interact", "NotAllowedError"));
    }
    return origPlay.apply(this, arguments);
  };

  // 點進貼文 0.1 秒後，X 會把焦點移到貼文並捲到它，其實早就在最上面了，畫面因此跳 5～11px（2026-12-11 量到）
  const origInto = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function () {
    if (window.scrollY === 0 && /\/status\/\d+/.test(location.pathname) && this.closest('[data-testid="cellInnerDiv"]')) {
      const top = this.getBoundingClientRect().top;
      if (top >= 0 && top < 80) return;
    }
    return origInto.apply(this, arguments);
  };

  // X 的清單上面變高時會 window.scrollBy 讓畫面不動；分頁時 x/content.js 已經補過（data-doomnt-owed），扣掉，不然會修過頭、貼文跳一下
  const origBy = window.scrollBy;
  window.scrollBy = function (x, y) {
    document.dispatchEvent(new CustomEvent("doomnt-scrollby", { detail: typeof y === "number" ? y : 0 }));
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
