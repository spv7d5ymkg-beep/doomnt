// X（x.com）：安靜的閱讀器（2.60.0 起；使用者 2026-12-02 看過設計稿後決定）。
// 1. 貼文清單由 Doomn't 自己畫：X 原本的清單整個藏起來，只從 X 拿資料（x/hook.js 幫忙）。首頁每個分頁、個人頁、列表、搜尋結果
//    （包含點趨勢看到的貼文）、新聞故事底下的貼文都是這個清單。
// 2. 不限則數：沒有額度、批次、倒數。清單分頁（預設每頁 20 則），想看就一直按「下一頁」，跟 YouTube 訂閱內容一樣。
//    每一則只有文字和名稱前的小頭像（18px）：沒有圖片、影片，圖片影片換成作者那一行的小標籤（img vid link poll），點進貼文才看得到。
// 3. 「追蹤中」：上次看到的地方畫一條線（「上次看到這裡」），線下的舊貼文變淡，但照樣可以往下看。
// 4. 按鈕：卡片上的回覆、轉推、喜歡、書籤都是打開那則貼文（X 自己的貼文頁），X 自己的那顆按鈕會框起來，
//    由使用者自己按 X 的按鈕（X 的請求要帶它自己的程式算的防機器人驗證碼，Doomn't 不代發，也不替使用者按）。
// 5. 每個地方第 1 頁的貼文存一份（xFeedCache:帳號）：下次打開先馬上顯示，X 的新資料來了再換上去。
// 6. Explore、趨勢、新聞故事照 X 原本的樣子顯示；貼文頁回覆下面的推薦貼文（Discover more）拿掉。
// 詳細的 DOM 觀察記錄在 docs/x-notes.md。
//
// 選擇器原則：X 的 class 都是亂碼，只用 data-testid、role、aria-selected、href，不比對畫面上的文字（介面可能是中文）。
//   - 時間軸：[data-testid="primaryColumn"] section
//   - 分頁：primaryColumn 裡第一個有 [role="tab"] 的 [role="tablist"]；第 0 個是為你推薦、第 1 個是追蹤中，後面可能是釘選的列表或主題。
//     分頁是 div，不是連結（沒有 href），切換分頁網址都是 /home，只能看 aria-selected。
//   - 貼文 ID：貼文自己的 <time> 外面那個 /status/<id> 連結。引用的貼文的 <time> 不在連結裡（在 div[role="link"] 裡），
//     所以只認「在 /status/ 連結裡、而且不在 div[role="link"] 裡」的 <time>。
//   - 新聞故事頁：/i/trending/<id>。容器的子元素依序是：上方工具列、摘要、nav（熱門／最新分頁）、貼文清單。
(function () {
  const { t } = doomntI18n; // 介面語言（common/i18n.js）

  // ---------- 可調整的數值 ----------
  // 每頁幾則：只有 10 和 30 兩種（工具列小視窗選，存在 xPageSize；2.67 以前是 10～100 的滑桿，20 以下當 10、以上當 30）
  const PAGE_SIZES = [10, 30];
  const PAGE_SIZE = 10;
  const NEXT_WAIT_S = 5; // 按「下一頁」要等幾秒才換頁（上一頁不用等；2026-12-05 使用者要的）
  const VISIBLE_RATIO = 0.5; // 「追蹤中」：貼文至少這個比例在畫面裡才算看過
  const DWELL_MS = 1000; // 而且要停留這麼久
  const SEEN_ID_CAP = 500; // 「追蹤中」最多記住幾則看過的貼文
  const VISIT_GAP_MS = 30 * 60 * 1000; // 「追蹤中」隔這麼久沒看才算新的一次（重新整理、點進貼文再回來都還是同一次）
  const HEARTBEAT_MS = 30 * 1000; // 停在「追蹤中」時多久記一次「最近還在看」
  const CACHE_KEYS = 12; // 最多存幾個地方的第 1 頁

  const root = document.documentElement;
  // 一開始就加：等第一次檢查才加的話，右欄會先閃一下（判斷同 isWide）
  if (!/^\/(messages|i\/chat)(\/|$)/.test(location.pathname)) root.classList.add("xc-wide");
  const setClass = (el, name, on) => {
    if (el.classList.contains(name) !== on) el.classList.toggle(name, on);
  };
  // 關掉演算法推薦（xNoAlgo，預設開；2026-12-05 使用者要的）：首頁的「為你推薦」藏起來、一律打開「追蹤中」，
  // Explore 只留搜尋框，趨勢的新聞故事頁、Global Trending 換到 Explore。貼文底下的回覆照常（X 本來就是靠回覆）。
  // html.xc-noalgo 一開始就加（預設開），讀到設定是關的再拿掉，「為你推薦」和 Explore 的內容才不會先閃一下
  let noAlgo = true;
  root.classList.add("xc-noalgo");
  const isExplore = (p) => /^\/explore(\/|$)/.test(p);
  if (isExplore(location.pathname)) root.classList.add("xc-explore");
  function setNoAlgo(on) {
    noAlgo = on;
    setClass(root, "xc-noalgo", on);
  }

  // 藏起右下角的 Grok、Chat 浮動按鈕（xHideDrawers，預設開；2026-12-09 使用者要的）。左側選單的 Grok、Chat 照常。
  // 一開始就加 class（預設開），讀到設定是關的再拿掉，按鈕才不會先閃一下
  root.classList.add("xc-hide-drawers");

  let dead = false; // 擴充功能重新載入後，舊分頁裡的這份腳本不能再用 chrome.*
  function store(obj) {
    if (dead) return;
    try {
      chrome.storage.local.set(obj);
    } catch {
      dead = true;
    }
  }

  // ---------- 每個帳號各存一份 ----------
  // 「追蹤中」看過的貼文和每個地方的第 1 頁，存的鍵值後面加登入帳號的 ID（cookie 的 twid，「u%3D」後面的數字）：
  // 同時登入兩個帳號時，只存一份的話兩邊的貼文和「上次看到這裡」會混在一起（2026-12-05，Instagram 先遇到，X 同樣處理）。
  // 帳號在這一頁開始時決定（X 切換帳號會整頁重新載入）；之後 cookie 換了帳號就不再存。
  // 2.74.3 之前存的 xFollowing／xFeedCache 沒分帳號：第一個打開的帳號接手，然後刪掉
  const accountId = () => (document.cookie.match(/(?:^|; )twid=u%3D(\d+)/) || [])[1] || "";
  const ACCOUNT = accountId();
  const KEY_FOLLOWING = "xFollowing:" + ACCOUNT;
  const KEY_CACHE = "xFeedCache:" + ACCOUNT;
  const sameAccount = () => accountId() === ACCOUNT;

  // ---------- 「追蹤中」看過的貼文（chrome.storage.local 的 xFollowing:帳號） ----------
  //   xFollowing = { seen: [[ID, 第一次看到的時間], …]（舊到新，最多 SEEN_ID_CAP 則）, visitStart, lastAt }
  // 用 ID 的集合，不用「最大的 ID」：轉推帶的是原貼文比較舊的 ID，ID 大小不等於時間順序。
  // 「上次看過」= 第一次看到的時間早於這一次開始的時間（visitStart）。
  // 這樣重新整理、點進貼文再回來時線不會跳到剛剛才看過的貼文上；隔 VISIT_GAP_MS 沒看才算新的一次。
  let following = null;
  let prevSeen = null; // 這一次開始時的快照：上次以前看過的 ID
  let followingDirty = false;
  function normFollowing(f) {
    f = f && typeof f === "object" ? f : {};
    return {
      seen: Array.isArray(f.seen) ? f.seen.filter((e) => Array.isArray(e) && e.length === 2) : [],
      visitStart: +f.visitStart || 0,
      lastAt: +f.lastAt || 0,
    };
  }
  function enterFollowing() {
    if (!following) return;
    const now = Date.now();
    if (!following.visitStart || now - following.lastAt > VISIT_GAP_MS) following.visitStart = now;
    following.lastAt = now;
    saveFollowingSoon();
    prevSeen = new Set(following.seen.filter(([, at]) => at < following.visitStart).map(([id]) => id));
  }
  let followingTimer = 0;
  function saveFollowingSoon() {
    followingDirty = true;
    if (followingTimer) return;
    followingTimer = setTimeout(() => {
      followingTimer = 0;
      if (following && followingDirty && sameAccount()) {
        followingDirty = false;
        store({ [KEY_FOLLOWING]: following });
      }
    }, 2000);
  }

  // ---------- 每個地方第 1 頁的貼文（chrome.storage.local 的 xFeedCache:帳號） ----------
  //   xFeedCache = { 地方的 key: { at: 存的時間, posts: [貼文（格式同 tweetToPost）] } }，最多 CACHE_KEYS 個地方（舊的先丟）
  let feedCache = {};
  let cacheTimer = 0;
  function saveCache(v) {
    const posts = v.items.slice(0, pageSize);
    const sig = posts.map((p) => p.id).join(",");
    const old = feedCache[v.key];
    if (!posts.length || (old && old.sig === sig)) return;
    feedCache[v.key] = { at: Date.now(), posts, sig };
    const keys = Object.keys(feedCache).sort((a, b) => feedCache[b].at - feedCache[a].at);
    for (const k of keys.slice(CACHE_KEYS)) delete feedCache[k];
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(() => sameAccount() && store({ [KEY_CACHE]: feedCache }), 1000);
  }
  // 還沒有資料的地方：先放存著的那一頁（v.cached，X 的新資料來了再換掉）
  function applyCache(v) {
    const c = feedCache[v.key];
    if (v.items.length || !c || !Array.isArray(c.posts) || !c.posts.length) return;
    v.items = c.posts.slice();
    v.ids = new Set(v.items.map((p) => p.id));
    v.cached = true;
  }

  // ---------- 讀取設定，並跟著其他分頁的變動 ----------
  try {
    // 2.59 以前的額度、批次、新聞上限：不用了，清掉
    chrome.storage.local.remove(["xBudgets", "xBudget", "xLimits", "xLimitsOn", "xNews", "xRead"]);
    for (const k of ["doomntXLocks", "doomntXNoLimits", "doomntXNewsFull", "doomntXLockedUntil"]) localStorage.removeItem(k);
  } catch {}
  try {
    const want = { [KEY_FOLLOWING]: null, [KEY_CACHE]: null, xFollowing: null, xFeedCache: null, xPageSize: PAGE_SIZE, xNoAlgo: true, xHideDrawers: true, xTrCache: null, xKnownLangs: null, xTrPause: 0 };
    chrome.storage.local.get(want, (r) => {
      if (chrome.runtime.lastError) return;
      pageSize = normPageSize(r.xPageSize);
      setNoAlgo(r.xNoAlgo !== false);
      setClass(root, "xc-hide-drawers", r.xHideDrawers !== false);
      loadTr(r.xTrCache);
      setKnownLangs(r.xKnownLangs);
      pauseTr(+r.xTrPause || 0, false);
      // 舊的不分帳號的資料：這個帳號還沒有自己的，就接手；沒登入（ACCOUNT 是空的）不接手
      const oldF = ACCOUNT && !r[KEY_FOLLOWING] ? r.xFollowing : null;
      const oldC = ACCOUNT && !r[KEY_CACHE] ? r.xFeedCache : null;
      following = normFollowing(r[KEY_FOLLOWING] || oldF);
      const c = r[KEY_CACHE] || oldC;
      feedCache = c && typeof c === "object" ? c : {};
      if (ACCOUNT && (r.xFollowing || r.xFeedCache)) {
        const moved = {};
        if (oldF) moved[KEY_FOLLOWING] = oldF;
        if (oldC) moved[KEY_CACHE] = oldC;
        store(moved);
        chrome.storage.local.remove(["xFollowing", "xFeedCache"]);
      }
      for (const v of views.values()) applyCache(v);
      if (surface === "following") enterFollowing();
      feedSig = "";
      update();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.xPageSize) {
        pageSize = normPageSize(changes.xPageSize.newValue);
        feedSig = "";
        update();
      }
      if (changes.xNoAlgo) {
        setNoAlgo(changes.xNoAlgo.newValue !== false);
        feedSig = "";
        update();
      }
      if (changes.xTrPause) pauseTr(+changes.xTrPause.newValue || 0, false);
      if (changes.xKnownLangs && setKnownLangs(changes.xKnownLangs.newValue)) {
        feedSig = "";
        tVersion++;
        update();
      }
      if (changes.xHideDrawers) setClass(root, "xc-hide-drawers", changes.xHideDrawers.newValue !== false);
      if (changes[KEY_FOLLOWING] && !followingDirty) following = normFollowing(changes[KEY_FOLLOWING].newValue);
    });
  } catch {
    dead = true;
  }

  // ---------- 找到頁面上的東西 ----------
  // 對話框（發文 /compose/post、看圖 /status/…/photo/1 等）開著時網址會變，但底下原本的頁面還在：
  // 這時沿用開對話框之前的網址（2026-11-27 量到）
  const modalOpen = () => !!document.querySelector('[aria-modal="true"]');
  let pageHref = location.href;
  // 回覆、引用的發文視窗（/intent/post、/compose/post）也一樣：底下還是原本那一頁
  function pageUrl() {
    if ((!modalOpen() && !/^\/(intent|compose)\//.test(location.pathname)) || !pageHref) pageHref = location.href;
    return new URL(pageHref);
  }
  const isHome = () => pageUrl().pathname === "/home";
  // 右欄整個拿掉、中間那欄加寬（style.css 的 html.xc-wide）；私訊是另一種版面（右邊是對話內容），不動
  const isWide = () => !/^\/(messages|i\/chat)(\/|$)/.test(pageUrl().pathname);
  const storyId = () => (pageUrl().pathname.match(/^\/i\/trending\/(\d+)/) || [])[1] || null;
  const column = () => document.querySelector('[data-testid="primaryColumn"]');
  function timelineSection() {
    const col = column();
    return col && col.querySelector("section");
  }
  function tabList() {
    const col = column();
    return col && [...col.querySelectorAll('[role="tablist"]')].find((l) => l.querySelector('[role="tab"]'));
  }
  // 首頁目前選的分頁："foryou"、"following"、"curated"／"list"（第 2 個以後的釘選分頁，見 homeTabKind），找不到分頁列就是 null
  function currentTab() {
    const list = tabList();
    if (!list) return null;
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const i = tabs.findIndex((el) => el.getAttribute("aria-selected") === "true");
    return i === 0 ? "foryou" : i === 1 ? "following" : i > 1 ? homeTabKind(tabs[i]) : null;
  }
  // 首頁釘選的分頁是 X 策劃的主題時間軸還是自己的列表：主題分頁被選取時名稱前面有一個圖示（<svg>），列表沒有（2026-11-27 量）
  function homeTabKind(tabEl) {
    return tabEl.querySelector("svg") ? "curated" : "list";
  }
  // 主題分頁的識別碼：被選取時名稱前的圖示（svg 的路徑資料）算出來的代碼（位置、名稱會變，只有圖示跟著主題走）
  function topicKey(tabEl) {
    const svg = tabEl && tabEl.querySelector("svg");
    if (!svg) return null;
    let h = 0;
    for (const path of svg.querySelectorAll("path")) {
      for (const ch of path.getAttribute("d") || "") h = (h * 31 + ch.charCodeAt(0)) | 0;
    }
    return "topic:" + (h >>> 0).toString(36);
  }

  // 清單裡的格子，依畫面上的位置（translateY）由上往下排（X 在最上面插入的格子會放在 DOM 的最後面）
  function cellTop(cell) {
    if (cell.hasAttribute("data-xc-focal") && root.classList.contains("xc-thread")) return 0; // 樹狀回覆的貼文本身固定在最上面（style.css）
    const m = cell.style.transform.match(/translateY\(([-\d.]+)px\)/);
    return m ? parseFloat(m[1]) : cell.offsetTop;
  }
  function cellsInOrder(root) {
    return [...root.querySelectorAll('[data-testid="cellInnerDiv"]')]
      .map((c) => [cellTop(c), c])
      .sort((a, b) => a[0] - b[0])
      .map(([, c]) => c);
  }
  // 貼文自己的 ID（見檔案開頭的說明）；推廣貼文等拿不到就是 null
  function postId(article) {
    for (const time of article.querySelectorAll("time")) {
      if (time.closest('div[role="link"]')) continue;
      const a = time.closest('a[href*="/status/"]');
      if (!a || !article.contains(a)) continue;
      const m = a.getAttribute("href").match(/\/status\/(\d+)/);
      if (m) return m[1];
    }
    return null;
  }
  // 一則貼文裡「它自己的」部分（不在引用的貼文 div[role="link"] 裡）
  const own = (art, sel) => [...art.querySelectorAll(sel)].filter((el) => !el.closest('div[role="link"]'));

  // ---------- 「追蹤中」看到一則貼文：Doomn't 自己的卡片至少一半在畫面裡、停留 1 秒 ----------
  // 很長的貼文（超過兩個畫面高）永遠到不了 50%，所以「佔了半個畫面以上」也算。
  const observed = new Map(); // 卡片 → 停留計時器（0 = 目前沒有在畫面裡）
  const io = new IntersectionObserver(onIntersect, {
    threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1],
  });
  function onIntersect(entries) {
    for (const e of entries) {
      const el = e.target;
      if (!observed.has(el)) continue;
      const visible =
        e.isIntersecting &&
        (e.intersectionRatio >= VISIBLE_RATIO || e.intersectionRect.height >= VISIBLE_RATIO * window.innerHeight);
      const timer = observed.get(el);
      if (visible && !timer) observed.set(el, setTimeout(() => dwelled(el), DWELL_MS));
      else if (!visible && timer) {
        clearTimeout(timer);
        observed.set(el, 0);
      }
    }
  }
  function dwelled(el) {
    observed.set(el, 0);
    // 停留期間被拿掉、分頁切到背景、上面開著對話框：不算
    if (!el.isConnected || document.visibilityState !== "visible" || modalOpen()) return;
    if (el.dataset.id && el.closest("[data-xc-following]")) markFollowingSeen(el.dataset.id, Date.now());
  }
  function markFollowingSeen(id, now) {
    if (!following) return;
    following.lastAt = now;
    // 已經記過的不改時間：改了的話，這一次中途重新整理時它就不算「上次看過」了
    if (!following.seen.some(([s]) => s === id)) {
      following.seen.push([id, now]);
      if (following.seen.length > SEEN_ID_CAP) following.seen.splice(0, following.seen.length - SEEN_ID_CAP);
    }
    saveFollowingSoon();
  }
  function observeCards(cards) {
    for (const [el, timer] of observed) {
      if (el.isConnected && cards.includes(el)) continue;
      clearTimeout(timer);
      io.unobserve(el);
      observed.delete(el);
    }
    for (const el of cards) {
      if (observed.has(el)) continue;
      observed.set(el, 0);
      io.observe(el);
    }
  }

  // ---------- 小工具 ----------
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  function ago(iso) {
    const ms = Date.now() - Date.parse(iso);
    if (!(ms >= 0)) return "";
    const m = Math.floor(ms / 60000);
    if (m < 60) return t("xAgoM", { n: Math.max(1, m) });
    const h = Math.floor(m / 60);
    if (h < 24) return t("xAgoH", { n: h });
    return new Date(iso).toLocaleDateString(doomntI18n.lang === "en" ? "en-US" : "zh-TW", { month: "short", day: "numeric" });
  }

  // ---------- 從 X 拿資料（x/hook.js 在 X 的頁面環境裡幫忙） ----------
  // X 原本的清單整個藏起來，只拿資料、自己畫一份（使用者 2026-12-02：「把 X 當成完全不同的東西，只從它拿資料」）。
  //   - X 自己第一次載入時間軸的回應：x/hook.js 轉過來（{ dx: "resp" }），對上目前所在的地方就拿來畫第一頁。
  //   - 下一頁：先用 X 自己的請求（x/hook.js 扣住、要的時候才放行，見 xPage）；首頁的 POST 時間軸也可以照樣板重發（bridgeFetch）。
  //     搜尋、個人頁等 GET 的照樣板重發會被 X 拒絕（404，少了 X 自己算的 x-client-transaction-id），只能等 X 自己的請求。
  //   - 藏起來的 X 清單會一直想往下載入：x/hook.js 擋住（setBlock），要的時候才一個一個放行。
  const FETCH_COUNT = 40; // 每次跟 X 要幾則（X 自己也是 40，實際回來大約 30 則）
  const FETCH_TIMEOUT_MS = 20000;
  const FEED_WAIT_MS = 6000; // 等 X 第一批資料最多這麼久，等不到（又沒有存著的）就照常顯示 X 原本的清單
  const PAGE_WAIT_MS = 8000; // 等 X 自己發下一頁的請求最多這麼久
  const PULL_WAIT_MS = 30000; // 搜尋：X 的清單藏著時，X 要 3～30 秒才發下一頁（2026-12-02 量），等久一點
  const pendingFetch = new Map();
  let fetchSeq = 0;
  const xResps = []; // X 自己發的第一批回應，還沒對上地方的（最多 8 個）
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || typeof e.data !== "object") return;
    const d = e.data;
    if (d.dx === "resp") onXResponse(d);
    else if (d.dx === "fetched" || d.dx === "translated") {
      const cb = pendingFetch.get(d.id);
      if (cb) {
        pendingFetch.delete(d.id);
        cb(d);
      }
    }
  });
  window.postMessage({ dx: "hello" }, location.origin);
  // focal：TweetDetail 要哪一則的回覆（貼文頁的樹狀回覆），其他時間軸是 null
  function bridgeFetch(req, cursor, focal) {
    return new Promise((resolve) => {
      const id = "f" + ++fetchSeq + "-" + Math.random().toString(36).slice(2);
      const timer = setTimeout(() => {
        pendingFetch.delete(id);
        resolve(null);
      }, FETCH_TIMEOUT_MS);
      pendingFetch.set(id, (d) => {
        clearTimeout(timer);
        resolve(d);
      });
      window.postMessage({ dx: "fetch", id, req, cursor: cursor || null, count: focal ? 0 : FETCH_COUNT, focal: focal || null }, location.origin);
    });
  }
  function bridgeTranslate(post, lang) {
    return new Promise((resolve) => {
      const id = "t" + ++fetchSeq + "-" + Math.random().toString(36).slice(2);
      const timer = setTimeout(() => {
        pendingFetch.delete(id);
        resolve(null);
      }, FETCH_TIMEOUT_MS);
      pendingFetch.set(id, (d) => {
        clearTimeout(timer);
        resolve(d);
      });
      window.postMessage({ dx: "translate", id, post, lang }, location.origin);
    });
  }
  // 扣住 X 自己的下一頁：Doomn't 的清單（renderFeed）或貼文頁的樹狀回覆（renderThread）開著時。update() 最後才送出，兩邊不會一關一開
  let blockSent = null;
  let feedBlock = false;
  function setBlock(on) {
    feedBlock = on;
  }
  function sendBlock(on) {
    if (blockSent === on) return;
    blockSent = on;
    window.postMessage({ dx: "block", on }, location.origin);
  }

  // ---------- 解析 X 的時間軸資料 ----------
  // 回應裡第一個 instructions 陣列（每種時間軸放的位置不同：data.home.home_timeline_urt、data.user.result.timeline.timeline…）
  function findInstructions(o, depth) {
    if (!o || typeof o !== "object" || depth > 8) return null;
    if (Array.isArray(o.instructions)) return o.instructions;
    for (const k in o) {
      const r = findInstructions(o[k], depth + 1);
      if (r) return r;
    }
    return null;
  }
  const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
  const unescape = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m]);
  // 頭像：只收 X 自己圖片伺服器上的（_normal 是 48px，畫成 18px 在高解析度螢幕上也夠）
  function avatarUrl(u) {
    return typeof u === "string" && /^https:\/\/pbs\.twimg\.com\//.test(u) ? u : "";
  }
  function userOf(r) {
    const u = (r.core && r.core.user_results && r.core.user_results.result) || {};
    const c = u.core || {};
    const l = u.legacy || {};
    const rc = u.relationship_counts || {};
    let bio = (u.profile_bio && u.profile_bio.description) || l.description || "";
    // 自我介紹裡的連結是 t.co 短網址：換成畫面上的文字（display_url），跟內文一樣
    const ents = (u.profile_bio && u.profile_bio.entities) || l.entities || {};
    for (const e of (ents.description && ents.description.urls) || []) if (e.url && e.display_url) bio = String(bio).split(e.url).join(e.display_url);
    const num = (...xs) => xs.find((x) => typeof x === "number" && x >= 0);
    return {
      name: c.name || l.name || "",
      handle: c.screen_name || l.screen_name || "",
      avatar: avatarUrl((u.avatar && u.avatar.image_url) || l.profile_image_url_https),
      // 個人預覽（滑鼠停在頭像、名稱上）用：自我介紹、正在跟隨／跟隨者人數、認證（2026-12-02 量的：relationship_counts、profile_bio，舊的在 legacy）
      bio: String(bio).slice(0, 300),
      following: num(rc.following, l.friends_count),
      followers: num(rc.followers, l.followers_count),
      badge: u.verification && u.verification.verified_type === "Business" ? "gold" : u.verification && u.verification.verified_type === "Government" ? "gray" : u.is_blue_verified ? "blue" : "",
    };
  }
  // 個人預覽的資料（存在貼文上）
  const profileOf = (user) => ({ bio: user.bio, following: user.following, followers: user.followers, badge: user.badge });
  // 預覽小視窗用的網址只收 X 自己的圖片、影片伺服器
  const pbsUrl = (u) => (typeof u === "string" && /^https:\/\/pbs\.twimg\.com\//.test(u) ? u : "");
  const vidUrl = (u) => (typeof u === "string" && /^https:\/\/video\.twimg\.com\//.test(u) ? u : "");
  // 圖片、影片：數量（小圖示）和預覽用的網址。影片挑位元率最低的 mp4（小視窗只有幾百 px 寬）
  function mediaOf(L) {
    const list = (L.extended_entities && L.extended_entities.media) || (L.entities && L.entities.media) || [];
    const items = [];
    for (const m of list) {
      const img = pbsUrl(m.media_url_https);
      if (!img) continue;
      const o = m.original_info || {};
      const item = { img, w: o.width || 0, h: o.height || 0 };
      if (m.type === "video" || m.type === "animated_gif") {
        const mp4 = ((m.video_info && m.video_info.variants) || [])
          .filter((x) => x.content_type === "video/mp4" && vidUrl(x.url))
          .sort((a, b) => (a.bitrate || 0) - (b.bitrate || 0));
        item.video = mp4.length ? mp4[0].url : "";
      }
      items.push(item);
    }
    return { photos: list.filter((m) => m.type === "photo").length, video: list.some((m) => m.type === "video" || m.type === "animated_gif"), items };
  }
  // 連結預覽、投票、影片卡（YouTube 等）。連結預覽的大圖和標題給預覽小視窗用
  function cardOf(r) {
    const legacy = (r.card && r.card.legacy) || {};
    const name = legacy.name || "";
    if (!name) return {};
    if (/^poll/.test(name)) return { poll: true };
    const vals = {};
    for (const b of legacy.binding_values || []) if (b && b.key && b.value) vals[b.key] = b.value;
    const str = (k) => (vals[k] && typeof vals[k].string_value === "string" ? vals[k].string_value : "");
    const imgKey = ["photo_image_full_size_large", "summary_photo_image_large", "player_image_large", "thumbnail_image_large", "thumbnail_image"].find(
      (k) => vals[k] && vals[k].image_value && pbsUrl(vals[k].image_value.url),
    );
    const iv = imgKey ? vals[imgKey].image_value : null;
    const card = { title: str("title"), domain: str("vanity_url") || str("domain"), img: iv ? iv.url : "", w: (iv && iv.width) || 0, h: (iv && iv.height) || 0 };
    if (/player|video/.test(name)) return { video: true, card };
    return { link: true, card };
  }
  // 長貼文（note_tweet）的內文和連結在另一個地方
  const noteOf = (r) => r.note_tweet && r.note_tweet.note_tweet_results && r.note_tweet.note_tweet_results.result;
  function urlEntities(r) {
    const note = noteOf(r);
    if (note && note.text) return (note.entity_set && note.entity_set.urls) || [];
    return (r.legacy.entities && r.legacy.entities.urls) || [];
  }
  // 內文裡的連結：[畫面上的文字 display_url, 真正的網址 expanded_url]（卡片上畫成藍色、可以點；只收 http／https）
  const linksOf = (r) =>
    urlEntities(r)
      .filter((u) => u.display_url && /^https?:\/\//.test(u.expanded_url || ""))
      .map((u) => [u.display_url, u.expanded_url]);
  function textOf(r) {
    const L = r.legacy;
    const note = noteOf(r);
    let text;
    if (note && note.text) {
      text = note.text;
    } else {
      const chars = Array.from(L.full_text || "");
      const range = L.display_text_range || [0, chars.length];
      text = chars.slice(range[0], range[1]).join("");
    }
    for (const u of urlEntities(r)) if (u.url && u.display_url) text = text.split(u.url).join(u.display_url);
    // 最後面剩下的 t.co 短網址（影片、引用的貼文的連結）沒有意義，拿掉
    return unescape(text).replace(/(\s*https:\/\/t\.co\/\w+)+\s*$/, "").trim();
  }
  // X 用 Grok 翻好的譯文：X 自己附在貼文資料裡（grok_translated_post_with_availability，is_available 才有 data.translation）。
  // 只有一部分貼文有（2026-12-09 量：首頁 164 則裡 10 則，日文、西班牙文）；沒附的不另外去要（要打 X 的翻譯 API）。卡片預設顯示譯文
  function translationOf(r) {
    const g = r.grok_translated_post_with_availability;
    const d = g && g.is_available && g.data;
    if (!d || typeof d.translation !== "string") return null;
    const urls = (d.entities && d.entities.urls) || [];
    let text = d.translation;
    for (const u of urls) if (u.url && u.display_url) text = text.split(u.url).join(u.display_url);
    text = text.replace(/(\s*https:\/\/t\.co\/\w+)+\s*$/, "").trim();
    if (!text) return null;
    const links = urls
      .filter((u) => u.display_url && /^https?:\/\//.test(u.expanded_url || ""))
      .map((u) => [u.display_url, u.expanded_url]);
    return { text, links: links.concat(linksOf(r)), from: typeof d.source_language === "string" ? d.source_language : "" };
  }
  function tweetToPost(r, social, depth) {
    if (!r) return null;
    if (r.tweet && !r.legacy) r = r.tweet; // TweetWithVisibilityResults
    if (!r.legacy) return null; // 已刪除、看不到的貼文（TweetTombstone 等）
    const L = r.legacy;
    const user = userOf(r);
    const rt = L.retweeted_status_result && L.retweeted_status_result.result;
    if (rt && !depth) {
      const p = tweetToPost(rt, null, 1);
      if (p) p.social = t("xReposted", { name: user.name || user.handle });
      return p;
    }
    const m = mediaOf(L);
    const c = cardOf(r);
    const q = !depth && r.quoted_status_result && r.quoted_status_result.result;
    const quote = q ? tweetToPost(q, null, 1) : null;
    return {
      id: String(r.rest_id || L.id_str),
      handle: user.handle,
      name: user.name || user.handle,
      avatar: user.avatar,
      profile: profileOf(user),
      time: L.created_at ? new Date(L.created_at).toISOString() : "",
      social: (social && social.text) || "",
      text: textOf(r),
      links: linksOf(r),
      tr: translationOf(r),
      // 沒附譯文、但 X 說可以翻的（is_translatable）：卡片畫出來時再向 Grok 要（requestTr）。tco：譯文裡的 t.co 換回畫面上的網址
      canTr: !!r.is_translatable,
      lang: typeof L.lang === "string" ? L.lang : "",
      tco: urlEntities(r)
        .filter((u) => u.url && u.display_url)
        .map((u) => [u.url, u.display_url]),
      photos: m.photos,
      video: m.video || !!c.video,
      link: !!c.link,
      poll: !!c.poll,
      media: m.items,
      card: c.card && (c.card.img || c.card.title) ? c.card : null,
      // 回覆、轉推、喜歡的數字（作者那一行顯示，content.js 的 countsOf；引用的貼文不顯示）
      counts: { reply: L.reply_count || 0, repost: L.retweet_count || 0, like: L.favorite_count || 0 },
      quote: quote
        ? {
            name: quote.name,
            handle: quote.handle,
            avatar: quote.avatar,
            profile: quote.profile,
            id: quote.id,
            text: quote.text,
            links: quote.links,
            tr: quote.tr,
            canTr: quote.canTr,
            lang: quote.lang,
            tco: quote.tco,
            photos: quote.photos,
            video: quote.video,
            link: quote.link,
            media: quote.media,
            card: quote.card,
          }
        : null,
    };
  }
  // instructions → { posts（依 X 的順序；推廣貼文、推薦追蹤等不要）, bottom（下一頁的 cursor） }
  function parseTimeline(json) {
    const out = { posts: [], bottom: null };
    const pinned = [];
    const addItem = (ic, into) => {
      if (!ic || ic.promotedMetadata) return;
      if (ic.itemType !== "TimelineTweet" && !ic.tweet_results) return;
      const p = tweetToPost(ic.tweet_results && ic.tweet_results.result, ic.socialContext);
      if (p) into.push(p);
    };
    const addEntry = (e, into) => {
      const id = (e && e.entryId) || "";
      const c = (e && e.content) || {};
      if (/^promoted-/.test(id)) return;
      if (/^cursor-bottom/.test(id) || c.cursorType === "Bottom") {
        out.bottom = c.value || out.bottom;
        return;
      }
      if (/^cursor-/.test(id) || c.cursorType) return;
      if (c.itemContent) addItem(c.itemContent, into);
      // 對話串（一則貼文加上它的回覆）是一組，依序都放進來
      if (Array.isArray(c.items)) for (const it of c.items) addItem(it.item && it.item.itemContent, into);
    };
    for (const ins of findInstructions(json, 0) || []) {
      if (Array.isArray(ins.entries)) for (const e of ins.entries) addEntry(e, out.posts);
      if (ins.type === "TimelinePinEntry") addEntry(ins.entry, pinned);
      else if (ins.entry) addEntry(ins.entry, out.posts); // TimelineReplaceEntry（換掉 cursor）
      if (Array.isArray(ins.moduleItems)) for (const it of ins.moduleItems) addItem(it.item && it.item.itemContent, out.posts);
    }
    out.posts = pinned.concat(out.posts);
    return out;
  }

  // ---------- 自己的貼文清單：在哪些地方、用 X 的哪一種時間軸 ----------
  // 個人頁：網址是 /帳號 或 /帳號/with_replies 等，而且頁面上有個人頁的名稱區塊（/explore、/notifications 等沒有）。/帳號/media 是圖片格狀，不換
  // Global Trending（Explore 的 Trending 分頁最上面那張卡片）：/i/jf/global-trending/home。上面的分類卡（News、Technology…）和
  // 主題按鈕是在同一頁換清單，網址不變、畫面上也沒有標示選了哪個（2026-12-02 量的），清單是 GenericTimelineById，
  // 所以用 X 最近一次沒有 cursor 的請求的 timelineId 分辨（globalTid：網址 → timelineId，onXResponse 記下）
  const GLOBAL_RE = /^\/i\/jf\/global-trending\//;
  const globalTid = new Map();
  const PROFILE_RE = /^\/[A-Za-z0-9_]{1,15}(\/(with_replies|reposts|highlights|articles|superfollows))?\/?$/;
  function viewInfo() {
    const u = pageUrl();
    const p = u.pathname;
    if (p === "/home") {
      const list = tabList();
      if (!list) return null;
      const tabs = [...list.querySelectorAll('[role="tab"]')];
      const i = tabs.findIndex((x) => x.getAttribute("aria-selected") === "true");
      if (i < 0) return null;
      if (i === 0) return noAlgo ? null : { key: "home|foryou", kind: "foryou" }; // 關掉演算法推薦：update() 會切到「追蹤中」
      if (i === 1) return { key: "home|following", kind: "following" };
      if (homeTabKind(tabs[i]) === "curated") return { key: "home|" + (topicKey(tabs[i]) || "topic:?"), kind: "curated" };
      return { key: "home|tab" + i, kind: "homelist" };
    }
    const sid = storyId();
    if (sid) return { key: "story|" + sid, kind: "story" };
    if (GLOBAL_RE.test(p)) {
      // 剛按了分類卡、主題按鈕，X 已經換上新的清單（section 換了一個），但它的回應比畫面晚到（2026-12-02 量：約 0.1～0.2 秒）：
      // 這時的 timelineId 還是舊分類的，先等，不然舊分類的卡片會又閃出來
      if (pendingGlobal && timelineSection() !== pendingGlobalSec) return null;
      const tid = globalTid.get(p);
      return tid ? { key: "global|" + p + "|" + tid, kind: "global" } : null; // X 的第一批還沒來：先等（xc-feed-wait）
    }
    if (p === "/search") {
      const f = u.searchParams.get("f") || "";
      if (/^(user|media|lists)$/.test(f)) return null; // 帳號、圖片、列表的搜尋結果不是貼文清單
      return { key: "search|" + (u.searchParams.get("q") || "") + "|" + f, kind: "search" };
    }
    if (/^\/i\/lists\/\d+\/?$/.test(p)) return { key: "list|" + p, kind: "list" };
    const col = column();
    if (PROFILE_RE.test(p) && col && col.querySelector('[data-testid="UserName"]'))
      return { key: "profile|" + p.replace(/\/$/, "").toLowerCase(), kind: "profile" };
    return null;
  }
  // 這一種地方的第一批資料是 X 的哪個請求（2026-12-02 量的）
  function opMatches(kind, op, vars, key) {
    switch (kind) {
      case "global":
        return op === "GenericTimelineById" && !!vars.timelineId && key.endsWith("|" + vars.timelineId);
      case "foryou":
        return op === "HomeTimeline" && !vars.tag;
      case "curated":
        return op === "HomeTimeline" && !!vars.tag; // 釘選的主題也是 HomeTimeline，多一個 tag
      case "following":
        return op === "HomeLatestTimeline";
      case "homelist":
      case "list":
        return op === "ListLatestTweetsTimeline";
      case "search":
        return op === "SearchTimeline";
      case "story":
        return op === "GenericTimelineById";
      case "profile":
        return /^User/.test(op); // UserOriginalsTimeline、UserTweetsAndReplies 等
    }
    return false;
  }
  // 可能會換成自己的清單的網址：一開始先把 X 的清單藏起來（等 Doomn't 的清單出來，或 FEED_WAIT_MS 到了再決定），不讓它先閃一下。
  // 個人頁的網址跟 /explore、/notifications 等長得一樣，排除 X 自己的頁面
  const NOT_PROFILE = /^\/(explore|notifications|messages|i|settings|compose|search|home|bookmarks|jobs|lists|communities|premium|login|logout|signup|account|hashtag|intent|share|tos|privacy)(\/|$)/;
  const maybeFeedPath = (p) => /^\/(home|search|i\/lists\/\d+|i\/trending\/\d+)\/?$/.test(p) || GLOBAL_RE.test(p) || (PROFILE_RE.test(p) && !NOT_PROFILE.test(p));
  let waitPath = location.pathname;
  let pendingTab = null; // 按了、X 還沒切過去的首頁分頁
  let pendingGlobal = 0; // Global Trending 按了分類卡或主題按鈕的時間（X 的新清單還沒來）
  let pendingGlobalSec = null; // 按下去那時 X 的清單（section）：X 沒有換清單（例如按了國家選單）就照常顯示
  let waitSince = Date.now();
  if (maybeFeedPath(location.pathname)) root.classList.add("xc-feed-wait");
  function stopWaiting(force) {
    const p = pageUrl().pathname;
    if (p !== waitPath) {
      waitPath = p;
      waitSince = Date.now();
    }
    // 剛按了首頁的另一個分頁、X 還沒換過去（aria-selected 還沒變）：畫出來的還是舊分頁的清單，繼續等
    if (pendingTab && (pendingTab.getAttribute("aria-selected") === "true" || !pendingTab.isConnected || Date.now() - waitSince > FEED_WAIT_MS)) pendingTab = null;
    if (pendingGlobal && (!GLOBAL_RE.test(p) || Date.now() - pendingGlobal > FEED_WAIT_MS)) pendingGlobal = 0;
    // 頁面還在畫（還認不出是哪一種地方）：最多等 FEED_WAIT_MS
    const keep = (!force || !!pendingTab || !!pendingGlobal) && maybeFeedPath(p) && Date.now() - waitSince < FEED_WAIT_MS;
    setClass(root, "xc-feed-wait", keep);
  }

  // 每個地方一份狀態（只在這個分頁的記憶體裡；點進貼文再回來還在）
  //   { key, kind, req: X 的請求樣板, items: [拿到的貼文], ids, cursor, done, page, fetching, failed, empty,
  //     cached: items 是存著的舊的那一頁, fresh: 顯示存著的那頁時 X 送來的新資料（先不換，按「顯示最新貼文」才換）,
  //     seenAt: 最近一次在看, waitSince, scrollY: 點進貼文前的捲動位置, fallback: 等不到資料、照常顯示 X 的清單 }
  const views = new Map();
  function viewOf(info) {
    let v = views.get(info.key);
    if (!v) {
      v = { key: info.key, kind: info.kind, req: null, items: [], ids: new Set(), cursor: null, done: false, page: 0, fetching: false };
      Object.assign(v, { failed: 0, empty: 0, cached: false, fresh: null, seenAt: 0, waitSince: Date.now(), scrollY: null, fallback: false });
      applyCache(v);
      views.set(info.key, v);
    }
    return v;
  }
  function addItems(v, posts) {
    let added = 0;
    for (const p of posts) {
      if (v.ids.has(p.id)) continue;
      v.ids.add(p.id);
      v.items.push(p);
      added++;
    }
    return added;
  }
  function setItems(v, parsed, req) {
    v.req = req;
    v.items = [];
    v.ids = new Set();
    addItems(v, parsed.posts);
    v.cursor = parsed.bottom;
    v.done = !parsed.bottom;
    v.page = 0;
    v.failed = 0;
    v.empty = 0;
    v.cached = false;
    v.fresh = null;
    v.fallback = false;
  }
  // X 自己要過的下一頁：請求的 cursor → 內容（x/hook.js 放行的、或是開始扣住之前 X 自己先要的）
  const xPages = new Map();
  const waitingPage = new Map(); // cursor → 等它的 resolve
  function onXResponse(d) {
    if (!d.json) return;
    if (d.op === "TweetDetail") {
      onDetailResponse(d);
      return;
    }
    if (d.vars && d.vars.cursor) {
      const parsedPage = parseTimeline(d.json);
      xPages.set(d.vars.cursor, parsedPage);
      if (xPages.size > 40) xPages.delete(xPages.keys().next().value);
      const w = waitingPage.get(d.vars.cursor);
      if (w) {
        waitingPage.delete(d.vars.cursor);
        w(parsedPage);
      }
      return;
    }
    const parsed = parseTimeline(d.json);
    if (!parsed.posts.length) return; // Explore 的新聞列表等，沒有貼文
    // Global Trending 換了分類：記下新的 timelineId（viewInfo 的 key 跟著換，清單換成新分類的）
    const gp = location.pathname;
    if (d.op === "GenericTimelineById" && GLOBAL_RE.test(gp) && d.vars && d.vars.timelineId) {
      globalTid.set(gp, String(d.vars.timelineId));
      pendingGlobal = 0;
    }
    xResps.push({ op: d.op, vars: d.vars || {}, req: Object.assign({}, d.req, { op: d.op }), parsed });
    if (xResps.length > 8) xResps.shift();
    schedule();
  }
  // 目前的地方有沒有對得上的 X 回應（最新的優先）
  function takeXResponse(v) {
    for (let i = xResps.length - 1; i >= 0; i--) {
      const r = xResps[i];
      if (!opMatches(v.kind, r.op, r.vars, v.key)) continue;
      xResps.splice(i, 1);
      if (v.cached) {
        // 正在看存著的那一頁、已經往下捲了：先不換（畫面不會突然變），第 1 頁最上面的「顯示最新貼文」才換
        if (v.page === 0 && window.scrollY > 300) v.fresh = r;
        else {
          const page = v.page;
          setItems(v, r.parsed, r.req);
          v.page = page;
        }
      } else if (v.items.length && Date.now() - v.seenAt < VISIT_GAP_MS) v.req = r.req;
      // 已經有內容、而且最近還在看（例如從貼文回來）：只更新請求樣板（翻頁用），內容不換
      else setItems(v, r.parsed, r.req);
      return true;
    }
    return false;
  }
  // 下一頁：請 x/hook.js 把 X 自己扣住的那個請求放行（cursor 要對得上），等它回來
  function xPage(cursor, waitMs) {
    if (xPages.has(cursor)) return Promise.resolve(xPages.get(cursor));
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        waitingPage.delete(cursor);
        resolve(null);
      }, waitMs);
      waitingPage.set(cursor, (p) => {
        clearTimeout(timer);
        resolve(p);
      });
      window.postMessage({ dx: "release", cursor }, location.origin);
    });
  }
  // X 接不接受照樣板重發（2026-12-02 量：HomeTimeline、HomeLatestTimeline、UserOriginalsTimeline 是 GET，重發 200；
  // SearchTimeline 重發 404——少了 X 自己算的 x-client-transaction-id，Doomn't 不破解、不重用它）
  const replayable = (v) => !!v.req && v.req.op !== "SearchTimeline";
  const nudgeX = () => window.dispatchEvent(new Event("resize"));
  // 再拿一批（fresh = 重新拿第一批）
  // 背景正在拿下一頁時按「顯示最新貼文」：照樣重新拿，晚回來的下一頁丟掉（v.gen 對不上）
  async function fetchMore(v, fresh) {
    if ((v.fetching && !fresh) || !v.req) return;
    const gen = (v.gen = (v.gen || 0) + (fresh ? 1 : 0));
    v.fetching = true;
    let parsed = null;
    // 照樣板重發 X 也接受的（首頁各分頁、個人頁、列表），X 自己的請求有時要等好幾秒才發（2026-12-02 量：4 秒），所以只等一下就自己發；
    // 搜尋重發會被 X 拒絕（404），要等 X 自己發
    const canReplay = replayable(v);
    // 搜尋：X 的清單裁切著的時候 X 不會自己要下一頁，這幾秒先改成 display: none，拿到再改回來（v.pulling，renderFeed 套用）
    // 光是 display: none，X 不會動（2026-12-02 量：等 16 秒都沒發）；還要收到 resize 才會重新量、發現清單到底了去要下一頁，所以等的時候每 3 秒推一次
    let nudger = null;
    if (!canReplay && !fresh) {
      v.pulling = true;
      nudger = setInterval(nudgeX, 2000);
      schedule();
    }
    if (!fresh && v.cursor) parsed = await xPage(v.cursor, canReplay ? 1200 : PULL_WAIT_MS);
    clearInterval(nudger);
    v.pulling = false;
    if (!parsed && (fresh || canReplay)) {
      const res = await bridgeFetch(v.req, fresh ? null : v.cursor);
      if (res && res.status === 200 && res.json) parsed = parseTimeline(res.json);
    }
    if (!parsed && !fresh && v.cursor && canReplay) parsed = await xPage(v.cursor, PAGE_WAIT_MS);
    if (gen !== v.gen) return; // 這中間按了「顯示最新貼文」：這一批不要了
    v.fetching = false;
    if (!parsed) {
      v.failed++;
      schedule();
      return;
    }
    v.failed = 0;
    if (fresh) setItems(v, parsed, v.req);
    else {
      const added = addItems(v, parsed.posts);
      v.cursor = parsed.bottom;
      // 沒有下一頁，或是連續 3 次拿不到新的貼文（為你推薦偶爾整批都是重複的）：到底了
      v.empty = added ? 0 : v.empty + 1;
      if (!parsed.bottom || v.empty >= 3) v.done = true;
    }
    schedule();
  }

  // ---------- 畫卡片 ----------
  // 一則 = 作者那一行（小頭像、名稱、@帳號 · 時間、小圖示）、文字、引用的貼文。沒有圖片、影片。
  // 小標籤的文字（以前是 🖼️ 🎬 🔗 📊，2026-12-02 照使用者的意思換成文字，外面一圈細框，見 style.css）
  const EMOJI_PHOTO = "img";
  const EMOJI_VIDEO = "vid";
  const EMOJI_LINK = "link";
  const EMOJI_POLL = "poll";
  // 作者那一行最後的小標籤。圖片影片（img vid）和連結（link）各是一塊（一個框），滑鼠停上去跳出預覽（pv = 預覽小視窗的內容）
  function emojiOf(p) {
    const box = el("span", "xc-post-emoji");
    const part = (text, pv) => {
      const s = el("span", "", text);
      if (pv) {
        s.setAttribute("data-xc-pv", "");
        s.xcPv = pv;
      }
      if (box.firstChild) box.append(" ");
      box.appendChild(s);
    };
    const media = [];
    if (p.photos) media.push(EMOJI_PHOTO + (p.photos > 1 ? "×" + p.photos : ""));
    if (p.video) media.push(EMOJI_VIDEO);
    const items = Array.isArray(p.media) ? p.media : [];
    // 影片卡（YouTube 等）的 vid：沒有貼文自己的影片時，預覽連結卡的大圖
    if (media.length) part(media.join(" "), items.length ? { items } : p.video && p.card ? { card: p.card } : null);
    if (p.link) part(EMOJI_LINK, p.card ? { card: p.card } : null);
    if (p.poll) part(EMOJI_POLL, null);
    return box.firstChild ? box : null;
  }
  function headLine(p) {
    const head = el("div", "xc-post-head");
    // 小頭像（18px，跟 YouTube 清單一樣放在名稱前面）；舊的快取沒有網址就畫空的圓
    const av = el("img", "xc-post-avatar");
    av.alt = "";
    av.loading = "lazy";
    av.decoding = "async";
    if (p.avatar) av.src = p.avatar;
    // 頭像和名稱：點了開個人頁、滑鼠停上去跳出個人預覽（跟 X 一樣）。卡片本身是 <a>，所以自己處理點擊、不往外傳
    const who = el("a", "xc-post-who");
    who.append(av, el("span", "xc-post-name", p.name));
    if (p.handle) {
      const href = "/" + p.handle;
      who.href = href;
      who.setAttribute("data-xc-pv", "");
      who.xcPv = { user: { name: p.name, handle: p.handle, avatar: p.avatar, ...(p.profile || {}) } };
      who.addEventListener("click", (e) => {
        e.stopPropagation();
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        hidePreview();
        openHref(href);
      });
    }
    head.append(who, el("span", "xc-post-meta", "@" + p.handle + (p.time ? " · " + ago(p.time) : "")));
    const e = emojiOf(p);
    if (e) head.appendChild(e);
    const c = countsOf(p);
    if (c) head.appendChild(c);
    return head;
  }
  // 回覆、轉推、喜歡的數字：作者那一行的最右邊，小灰圖示加縮寫的數字（1.2K），0 也顯示（每一則對得齊）。
  // 只是看的，不能按（要互動就點進貼文用 X 自己的按鈕）。舊的快取沒有數字就不畫（2026-12-05 使用者要的）
  const COUNT_ICONS = {
    reply: '<path d="M3 3.5h10a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1H8.2L5 13.5V11H3a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z"/>',
    repost: '<path d="M2.5 7V5.5a1 1 0 0 1 1-1h9M10.5 2.5l2 2-2 2M13.5 9v1.5a1 1 0 0 1-1 1h-9M5.5 13.5l-2-2 2-2"/>',
    like: '<path d="M8 13.5S2.5 10.4 2.5 6.4A2.9 2.9 0 0 1 8 5.1a2.9 2.9 0 0 1 5.5 1.3c0 4-5.5 7.1-5.5 7.1z"/>',
  };
  function countsOf(p) {
    if (!p.counts) return null;
    const box = el("span", "xc-post-counts");
    for (const k of ["reply", "repost", "like"]) {
      const n = p.counts[k] || 0;
      const item = el("span", "xc-post-count");
      item.title = t(k === "reply" ? "xCountReplies" : k === "repost" ? "xCountReposts" : "xCountLikes", { n: n.toLocaleString() });
      item.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true">' + COUNT_ICONS[k] + "</svg>";
      item.appendChild(document.createTextNode(countText(n)));
      box.appendChild(item);
    }
    return box;
  }
  // X 的網址：站內換頁（不重新載入整頁），Doomn't 的清單狀態才留得住；按著 Cmd／Ctrl 等照瀏覽器原本的方式開新分頁
  // X 的路由每一筆歷史都有 state.key（{ key: "6 碼" }）；沒有 key 的話，在那一頁打開回覆視窗（/compose/post）時，
  // 視窗後面的背景會畫錯成首頁（2026-12-02 量到；X 自己換頁、或帶 key 就正常）
  // X 把這個 popstate 當成「上一頁／下一頁」，不算站內點進來的：在那一頁按 X 左上角的返回（app-bar-back），X 以為前面沒有站內的頁面，
  // 就換成首頁（例如搜尋 → 貼文 → 返回 跑到首頁，2026-12-02 使用者回報、量到）。所以記下這一頁，按 X 的返回時改成瀏覽器的上一頁
  let goToHref = null;
  function goTo(href) {
    history.pushState({ key: Math.random().toString(36).slice(2, 8) }, "", href);
    goToHref = location.href;
    window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }
  const postHref = (p) => (p.handle ? "/" + p.handle : "/i") + "/status/" + p.id;
  // 打開貼文（或卡片裡的 #標籤、@提及）：記下捲動位置，回來時捲回去
  function openHref(href) {
    const v = views.get(shownKey);
    if (v) v.scrollY = window.scrollY;
    goTo(href);
  }
  const openPost = (p) => openHref(postHref(p));
  // 內文：#標籤、@提及、$代號、連結畫成藍色、可以點（跟 X 一樣：#標籤 → 搜尋、@提及 → 個人頁、連結 → 新分頁開真正的網址）。
  // 卡片本身是 <a>，裡面的 <a> 自己處理點擊、不往外傳，卡片才不會跟著打開貼文；按著 Cmd／Ctrl 照瀏覽器原本的方式開新分頁。
  // #標籤、@提及用文字比對（存著的舊資料也有）：前面不能接著字母數字（email、網址裡的 # 不算），#標籤至少要有一個字母
  // $股票代號（cashtag，例如 $BTC）也一樣是藍色、點了搜尋
  const TAG_RE =
    /(^|[^\p{L}\p{N}_&\/@#＠＃$])(?:[#＃]([\p{L}\p{M}\p{N}_]*\p{L}[\p{L}\p{M}\p{N}_]*)|[@＠]([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_@])|\$([A-Za-z]{1,6}(?:[._][A-Za-z]{1,2})?)(?![A-Za-z0-9_]))/gu;
  function textLink(text, href, external) {
    const a = el("a", "xc-link", text);
    a.href = href;
    if (external) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    a.addEventListener("click", (e) => {
      e.stopPropagation();
      if (external || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      openHref(href);
    });
    return a;
  }
  function appendTags(box, text) {
    let last = 0;
    for (const m of text.matchAll(TAG_RE)) {
      const start = m.index + m[1].length;
      box.append(text.slice(last, start));
      const word = text.slice(start, m.index + m[0].length);
      if (m[2]) box.append(textLink(word, "/search?q=" + encodeURIComponent("#" + m[2]) + "&src=hashtag_click", false));
      else if (m[3]) box.append(textLink(word, "/" + m[3], false));
      else box.append(textLink(word, "/search?q=" + encodeURIComponent("$" + m[4]) + "&src=cashtag_click", false));
      last = m.index + m[0].length;
    }
    box.append(text.slice(last));
  }
  function richText(text, links) {
    const box = el("div", "xc-post-text");
    // 先切出連結（連結的文字裡可能有 #、@，不再比對），剩下的再找 #標籤、@提及
    let parts = [text];
    for (const [shown, href] of links || []) {
      const next = [];
      for (const part of parts) {
        if (typeof part !== "string" || !part.includes(shown)) {
          next.push(part);
          continue;
        }
        part.split(shown).forEach((s, i) => {
          if (i) next.push({ shown, href });
          next.push(s);
        });
      }
      parts = next;
    }
    for (const part of parts) {
      if (typeof part === "string") appendTags(box, part);
      else box.append(textLink(part.shown, part.href, true));
    }
    return box;
  }
  // 內文：有譯文的預設顯示譯文，底下一行「由日文翻譯 · 顯示原文」可以切換（切過的貼文 ID 記在 showOriginal，重畫時照樣）
  const showOriginal = new Set();
  function langName(code) {
    try {
      return new Intl.DisplayNames([doomntI18n.lang === "en" ? "en" : "zh-TW"], { type: "language" }).of(code) || code;
    } catch {
      return code;
    }
  }
  // X 自己附的譯文是 X 介面的語言；存著的譯文要跟這則現在要的語言一樣。
  // 簡體 → 繁體在本機轉（x/s2t.js 的 doomntS2T；2026-12-09 使用者要的），不向 Grok 要
  const s2tMemo = new WeakMap();
  function trOf(p) {
    const to = trTarget(p);
    if (!to) return null;
    if (to === "zh-TW" && typeof window.doomntS2T === "function") {
      let c = s2tMemo.get(p);
      if (!c) s2tMemo.set(p, (c = { text: window.doomntS2T(p.text), links: p.links || [], from: "zh-Hans", to }));
      return c;
    }
    if (p.tr && to === trLang()) return p.tr;
    const c = trCache.get(p.id);
    return c && (c.to || trLang()) === to ? c : null;
  }
  const trBoxes = new WeakMap(); // 內文的 div → { p, card }：譯文晚到時（requestTr）換掉
  function postText(p, into, card) {
    const tr = trOf(p);
    const orig = !tr || showOriginal.has(p.id);
    const box = orig ? richText(p.text, p.links) : richText(tr.text, tr.links);
    into.appendChild(box);
    if (!tr) {
      if (wantTr(p) && requestTr(p)) {
        box.dataset.xcTrq = p.id;
        trBoxes.set(box, { p, card });
      }
      return;
    }
    const sw = el("button", "xc-post-tr");
    sw.type = "button";
    sw.textContent = orig ? t("xShowTranslation") : t("xTranslated", { lang: langName(tr.from) }) + " · " + t("xShowOriginal");
    sw.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (showOriginal.has(p.id)) showOriginal.delete(p.id);
      else showOriginal.add(p.id);
      redrawText(box, p, card);
    });
    into.appendChild(sw);
  }
  // 換掉一則的內文（和底下的切換按鈕），再重新量要不要收起來
  function redrawText(box, p, card) {
    const sw = box.nextElementSibling && box.nextElementSibling.classList.contains("xc-post-tr") ? box.nextElementSibling : null;
    const tmp = document.createDocumentFragment();
    postText(p, tmp, card);
    if (sw) sw.remove();
    box.replaceWith(tmp);
    clampCard(card);
  }

  // ---------- Grok 翻譯：X 沒附譯文、但說可以翻的貼文（2026-12-09 使用者要的） ----------
  // 用 X 的「翻譯貼文」按鈕同一個 API（hook.js 的 translate；不帶 x-client-transaction-id，2026-12-09 試過 X 接受）。
  // 只翻畫出來的卡片（一頁 10／30 則、貼文頁的回覆），一次 2 個；翻好的存起來（xTrCache，最多 TR_KEEP 則），不重複要。
  // X 拒絕（不是 200）連續 TR_FAIL_MAX 次就這次不再要，不一直重試
  const TR_KEEP = 400;
  const TR_VERSION = 2; // 1 的譯文可能只有串流的第一段
  const TR_PARALLEL = 2;
  const TR_FAIL_MAX = 3;
  const trLang = () => (/^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/.test(document.documentElement.lang) ? document.documentElement.lang : "en");
  const trCache = new Map(); // 貼文 ID → { text, links, from, to }
  const trQueue = [];
  const trWaiting = new Set();
  let trBusy = 0;
  let trFails = 0;
  // 要翻的：語言不在 Doomn't 設定的「看得懂的語言」（xKnownLangs）裡的貼文。
  // X 設定裡的語言（App and post languages）勾了也不影響 is_translatable（2026-12-09 使用者試過），所以 Doomn't 自己設。
  // und（判斷不出）、zxx（沒有文字）、q**（只有網址、提及等）不翻。X 會把一些中文短句判成日文：沒有假名的「日文」當中文。
  // 中文分繁體（zh-Hant）、簡體（zh-Hans）：X 都標 zh，看字分（zhScript）。看得懂另一種中文的，譯成那一種（Grok 的 dst_lang 用
  // zh-TW／zh-CN，2026-12-09 試過 zh-TW 是台灣用語的繁體）；其他的譯成 X 介面的語言（trLang）
  const NO_TR_LANG = /^(und|zxx|q[a-z]{2}|art)$/;
  const langBase = (l) => String(l || "").toLowerCase().split("-")[0];
  const zhOf = (l) => (/^zh-(cn|sg|hans)/i.test(l) ? "zh-Hans" : "zh-Hant");
  const defaultKnown = () => {
    const l = navigator.language || "en";
    return [...new Set([langBase(l) === "zh" ? zhOf(l) : langBase(l), "en"])];
  };
  let knownLangs = new Set(defaultKnown());
  // 只有一種寫法才有的常用字（約 480 對；著／着、范／範這種兩邊都會用的不算）：簡體字比繁體字多就是簡體
  const ZH_HANS = /[们这说为国会时来对发经过还没让话见门东车长马问关题间认实现学点开个么后里几头电体听写边钱亿给样从将进总应该产业党军龙气华动无义乐书买卖习块语读错脸帮钟鸡鱼鸟爱亲觉视记谁难带网络热节报纸际级组织结终绝线练红绿蓝黄园图团围圆场坏声处备复夺奋妇妈孙宝宽寻导层岁岛币师广庄庆库废异张弹强归当录彻忆怀态恶恋悬惊惯戏战户扑执扩扫扬护担拥挤换据摆摇携敌数斗断旧显晒术机杀杂权条杨极构枪柜标树桥梦检楼欢残毁毕汇汉汤沟沪泪泽洁浅测济浑浓涛润涨渐温湾湿满滚灭灯灵炉炼烟烦烧爷牵犹狮独猎献环玛琐疗疯痒盖监盘众矿码砖础确碍离种积称稳穷竞笔筑简签类粮紧纠约纪纯纲纳纵纷细绍绑绕绘统继绩续维绵综缓编缘缩罚罗职联肃胜脑脏腾舰艺芦苏荣药获莱营萝虑虚虫虽蚁蛮补袭观规览触计订讨训议讯讲许论设访证评识诉诊词译试诗诚诞询详误请诸课调谈谊谋谎谜谢谨贝负贡财责败货质购贯贴贵费贸资赋赌赏赔赚赛赞赢赶趋跃践踪轮软转轰轻载较辅辆辈辉输辞辩达迁运远违连迟选逊递逻遗邓邮邻郑释针钓钢钥铁铃铜银铺链销锁锅锦锋键镇镜闪闭闲闹闻阅阔队阳阴阵阶陆陈险随隐雾须顶项顺顾顿预领频颗颜额风飞饭饮饰饱饿馆驱驶驾验骂骑骗鲁鲜鸭鸿麦齐齿龟]/g;
  const ZH_HANT = /[們這說為國會時來對發經過還沒讓話見門東車長馬問關題間認實現學點開個麼後裡幾頭電體聽寫邊錢億給樣從將進總應該產業黨軍龍氣華動無義樂書買賣習塊語讀錯臉幫鐘雞魚鳥愛親覺視記誰難帶網絡熱節報紙際級組織結終絕線練紅綠藍黃園圖團圍圓場壞聲處備復奪奮婦媽孫寶寬尋導層歲島幣師廣莊慶庫廢異張彈強歸當錄徹憶懷態惡戀懸驚慣戲戰戶撲執擴掃揚護擔擁擠換據擺搖攜敵數鬥斷舊顯曬術機殺雜權條楊極構槍櫃標樹橋夢檢樓歡殘毀畢匯漢湯溝滬淚澤潔淺測濟渾濃濤潤漲漸溫灣濕滿滾滅燈靈爐煉煙煩燒爺牽猶獅獨獵獻環瑪瑣療瘋癢蓋監盤眾礦碼磚礎確礙離種積稱穩窮競筆築簡簽類糧緊糾約紀純綱納縱紛細紹綁繞繪統繼績續維綿綜緩編緣縮罰羅職聯肅勝腦髒騰艦藝蘆蘇榮藥獲萊營蘿慮虛蟲雖蟻蠻補襲觀規覽觸計訂討訓議訊講許論設訪證評識訴診詞譯試詩誠誕詢詳誤請諸課調談誼謀謊謎謝謹貝負貢財責敗貨質購貫貼貴費貿資賦賭賞賠賺賽贊贏趕趨躍踐蹤輪軟轉轟輕載較輔輛輩輝輸辭辯達遷運遠違連遲選遜遞邏遺鄧郵鄰鄭釋針釣鋼鑰鐵鈴銅銀鋪鏈銷鎖鍋錦鋒鍵鎮鏡閃閉閒鬧聞閱闊隊陽陰陣階陸陳險隨隱霧須頂項順顧頓預領頻顆顏額風飛飯飲飾飽餓館驅駛駕驗罵騎騙魯鮮鴨鴻麥齊齒龜]/g;
  const zhScript = (text) => ((text.match(ZH_HANS) || []).length > (text.match(ZH_HANT) || []).length ? "zh-Hans" : "zh-Hant");
  function postLang(p) {
    const l = langBase(p.lang);
    if (l === "zh" || (l === "ja" && !/[\u3040-\u30ff]/.test(p.text))) return zhScript(p.text);
    return l;
  }
  // 這則要譯成什麼（X 的 dst_lang）；不用翻是 null
  function trTarget(p) {
    if (!p.id || !p.text) return null;
    const l = postLang(p);
    if (!l || NO_TR_LANG.test(l) || knownLangs.has(l)) return null;
    if (l === "zh-Hans" && knownLangs.has("zh-Hant")) return "zh-TW";
    if (l === "zh-Hant" && knownLangs.has("zh-Hans")) return "zh-CN";
    const ui = trLang();
    return langBase(l) === langBase(ui) ? null : ui;
  }
  const wantTr = (p) => !!trTarget(p);
  function setKnownLangs(v) {
    // 2.78 的 zh（不分繁簡）當繁體
    const list = Array.isArray(v) ? v.filter((x) => typeof x === "string").map((x) => (x === "zh" ? "zh-Hant" : x)) : defaultKnown();
    const next = new Set(list);
    if ([...next].sort().join() === [...knownLangs].sort().join()) return false;
    knownLangs = next;
    return true;
  }
  function requestTr(p) {
    if (trFails >= TR_FAIL_MAX || !p.text) return false;
    if (!trWaiting.has(p.id)) {
      trWaiting.add(p.id);
      trQueue.push(p);
      pumpTr();
    }
    return true;
  }
  // 用量上限：每 15 分鐘 100 次（2026-12-09 量，x-rate-limit-*）。429 或用完了就停到 X 說的 reset（存在 xTrPause，其他分頁、重新整理後也照著等），
  // 沒翻到的留在佇列，時間到了接著翻；429 不算失敗
  const TR_PAUSE_FALLBACK_MS = 15 * 60 * 1000;
  let trPauseUntil = 0;
  let trPauseTimer = 0;
  function pauseTr(until, save) {
    if (!(until > Date.now())) return;
    trPauseUntil = Math.max(trPauseUntil, until);
    if (save) store({ xTrPause: trPauseUntil });
    clearTimeout(trPauseTimer);
    trPauseTimer = setTimeout(pumpTr, trPauseUntil - Date.now() + 1000);
  }
  function pumpTr() {
    if (Date.now() < trPauseUntil) return;
    while (trBusy < TR_PARALLEL && trQueue.length && trFails < TR_FAIL_MAX && Date.now() >= trPauseUntil) {
      const p = trQueue.shift();
      trBusy++;
      const to = trTarget(p) || trLang();
      bridgeTranslate(p.id, to).then((d) => {
        trBusy--;
        const rl = d && d.rl;
        const resetAt = rl && rl.reset ? rl.reset * 1000 : Date.now() + TR_PAUSE_FALLBACK_MS;
        if (d && d.status === 429) {
          trQueue.unshift(p); // 還在等（trWaiting 不拿掉），時間到了再翻
          pauseTr(resetAt, true);
          return;
        }
        if (rl && rl.remaining === 0) pauseTr(resetAt, true);
        trWaiting.delete(p.id);
        // 第一次翻的貼文是一行一段串流回來（每段接在前一段後面，2026-12-09 量），翻過的一次一整段
        const parts = d && d.status === 200 && Array.isArray(d.json) ? d.json.map((x) => x && x.result && x.result.text).filter((x) => typeof x === "string") : [];
        let text = parts.length ? parts.join("") : null;
        if (text === null) {
          if (!d || d.status !== 200) trFails++;
        } else {
          trFails = 0;
          for (const [u, shown] of p.tco || []) text = text.split(u).join(shown);
          text = text.replace(/(\s*https:\/\/t\.co\/\w+)+\s*$/, "").trim();
          if (text) gotTr(p.id, { text, links: p.links || [], from: postLang(p), to });
        }
        pumpTr();
      });
    }
  }
  function gotTr(id, tr) {
    trCache.set(id, tr);
    for (const box of document.querySelectorAll('.xc-post-text[data-xc-trq="' + id + '"]')) {
      const b = trBoxes.get(box);
      if (b && b.card.isConnected) redrawText(box, b.p, b.card);
    }
    saveTr();
  }
  let trSaveTimer = 0;
  function saveTr() {
    clearTimeout(trSaveTimer);
    trSaveTimer = setTimeout(() => {
      while (trCache.size > TR_KEEP) trCache.delete(trCache.keys().next().value);
      store({ xTrCache: { v: TR_VERSION, lang: trLang(), items: Object.fromEntries(trCache) } });
    }, 1000);
  }
  function loadTr(v) {
    if (!v || typeof v !== "object" || v.v !== TR_VERSION || v.lang !== trLang() || !v.items || typeof v.items !== "object") return;
    for (const [id, tr] of Object.entries(v.items)) if (tr && typeof tr.text === "string" && !trCache.has(id)) trCache.set(id, tr);
  }
  function postCard(p) {
    const a = el("a", "xc-post");
    a.href = postHref(p);
    a.dataset.id = p.id;
    a.addEventListener("click", (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      openPost(p);
    });
    if (p.social) a.appendChild(el("div", "xc-post-social", p.social));
    a.appendChild(headLine(p));
    if (p.text) postText(p, a, a);
    if (p.quote) {
      const q = el("div", "xc-post-quote");
      q.appendChild(headLine(p.quote));
      if (p.quote.text) postText(p.quote, q, a);
      a.appendChild(q);
    }
    const more = el("button", "xc-post-more");
    more.type = "button";
    more.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (expanded.has(p.id)) expanded.delete(p.id);
      else expanded.add(p.id);
      clampCard(a);
    });
    a.appendChild(more);
    return a;
  }
  // 太長的貼文收起來：主文超過 8 行只顯示 6 行、引用的超過 4 行只顯示 3 行，卡片最後一個「展開／收起」（兩塊一起）。
  // 行數要等畫上去才量得到（renderFeed 畫完、視窗大小變了再量一次）；收起時 scrollHeight 照樣是全文的高度。
  const CLAMP = [
    [".xc-post > .xc-post-text", 8, 6],
    [".xc-post-quote > .xc-post-text", 4, 3],
  ];
  const expanded = new Set(); // 按過「展開」的貼文 ID（換頁、重畫時照樣展開）
  function clampCard(card) {
    let long = false;
    for (const [sel, over, keep] of CLAMP) {
      const text = card.querySelector(sel);
      if (!text) continue;
      const lh = parseFloat(getComputedStyle(text).lineHeight) || 1;
      const isLong = text.scrollHeight / lh > over + 0.5;
      text.style.setProperty("--xc-keep", String(keep));
      text.toggleAttribute("data-xc-long", isLong);
      long = long || isLong;
    }
    const open = expanded.has(card.dataset.id);
    card.toggleAttribute("data-xc-open", long && open);
    const more = card.querySelector(":scope > .xc-post-more");
    if (more) {
      more.hidden = !long;
      more.textContent = t(open ? "xCollapse" : "xExpand");
    }
  }
  const clampFeed = () => {
    if (feedEl) for (const card of feedEl.querySelectorAll(".xc-post")) clampCard(card);
  };
  window.addEventListener("resize", () => requestAnimationFrame(clampFeed));

  // ---------- 圖片、影片、連結的預覽小視窗：滑鼠停在小圖示上 ----------
  // 內容 pv = { items: [{ img, w, h, video }], card: { img, title, domain, w, h } }。影片靜音自動播放、重複播；
  // 沒有 mp4 網址的（X 自己清單裡的影片是 blob:）只放封面加 ▶。小視窗不接滑鼠（pointer-events: none），移開就關。
  // Doomn't 的卡片：小圖示的 span 上有 xcPv；X 自己的清單（回覆、通知）：User-Name 的 ::after，從藏起來的那幾塊拿網址（mediaPv）
  const PV_DELAY_MS = 200;
  let pvEl = null;
  let pvAnchor = null;
  let pvTimer = 0;
  function pvMedia(it) {
    if (it.video) {
      const v = document.createElement("video");
      v.muted = true;
      v.autoplay = true;
      v.loop = true;
      v.playsInline = true;
      v.preload = "auto";
      if (it.img) v.poster = it.img;
      v.src = it.video;
      return v;
    }
    const img = el("img");
    img.alt = "";
    img.decoding = "async";
    // X 的圖片：?name=small 是 680px 寬的版本（原本的網址沒有參數時才加）
    img.src = /\/media\//.test(it.img) && !it.img.includes("?") ? it.img + "?name=small" : it.img;
    return img;
  }
  // 認證的小勾勾（Doomn't 自己畫的圓形打勾；藍：付費認證、金：企業、灰：政府）
  function badgeEl(kind) {
    const span = el("span", "xc-pv-badge");
    span.dataset.kind = kind;
    span.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="8" fill="currentColor"/><path d="M4.6 8.3l2.2 2.2 4.6-4.8" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    return span;
  }
  // 人數：跟 X 一樣縮寫（1.2K、92 萬）
  function countText(n) {
    try {
      return new Intl.NumberFormat(doomntI18n.lang === "en" ? "en" : "zh-TW", { notation: "compact", maximumFractionDigits: 1 }).format(n);
    } catch {
      return String(n);
    }
  }
  // 個人預覽：大頭像、名稱、認證、@帳號、自我介紹、正在跟隨／跟隨者（沒有追蹤按鈕）。舊的快取沒有自我介紹和人數就只有名稱
  function profilePreview(box, u) {
    box.classList.add("xc-pv-user");
    const av = el("img", "xc-pv-avatar");
    av.alt = "";
    if (u.avatar) av.src = u.avatar.replace(/_normal(\.\w+)$/, "_200x200$1");
    box.appendChild(av);
    const name = el("div", "xc-pv-name");
    name.appendChild(el("span", "", u.name || u.handle));
    if (u.badge) name.appendChild(badgeEl(u.badge));
    box.append(name, el("div", "xc-pv-handle", "@" + u.handle));
    if (u.bio) box.appendChild(el("div", "xc-pv-bio", u.bio));
    if (u.following != null || u.followers != null) {
      const counts = el("div", "xc-pv-counts");
      for (const [n, key] of [
        [u.following, "xFollowingCount"],
        [u.followers, "xFollowersCount"],
      ]) {
        if (n == null) continue;
        const c = el("span");
        c.append(el("b", "", countText(n)), " " + t(key));
        counts.appendChild(c);
      }
      box.appendChild(counts);
    }
  }
  function buildPreview(pv) {
    const box = el("div");
    box.id = "xc-preview";
    if (pv.user) {
      profilePreview(box, pv.user);
      return box;
    }
    const items = (pv.items || []).slice(0, 4);
    if (items.length) {
      const grid = el("div", "xc-pv-grid");
      grid.dataset.n = String(items.length);
      for (const it of items) {
        const cell = el("div", "xc-pv-cell");
        if (items.length === 1 && it.w && it.h) cell.style.aspectRatio = String(Math.min(2, Math.max(0.6, it.w / it.h)));
        cell.appendChild(pvMedia(it));
        if (it.poster) cell.appendChild(el("span", "xc-pv-play", "▶"));
        grid.appendChild(cell);
      }
      box.appendChild(grid);
    } else if (pv.card) {
      const c = pv.card;
      if (c.img) {
        const cell = el("div", "xc-pv-cell");
        cell.style.aspectRatio = c.w && c.h ? String(Math.min(2, Math.max(0.6, c.w / c.h))) : "1.91";
        cell.appendChild(pvMedia({ img: c.img }));
        box.appendChild(cell);
      }
      if (c.title) box.appendChild(el("div", "xc-pv-title", c.title));
      if (c.domain) box.appendChild(el("div", "xc-pv-domain", c.domain));
    }
    return box.firstChild ? box : null;
  }
  function hidePreview() {
    clearTimeout(pvTimer);
    pvAnchor = null;
    if (pvEl) pvEl.remove();
    pvEl = null;
  }
  // rect = 小圖示的位置（X 清單的 ::after 沒有元素，所以傳位置）
  function showPreview(anchor, pv, rect) {
    if (pvAnchor === anchor) return;
    hidePreview();
    pvAnchor = anchor;
    pvTimer = setTimeout(() => {
      if (pvAnchor !== anchor || !anchor.isConnected) return;
      const box = buildPreview(pv);
      if (!box) return;
      pvEl = box;
      document.body.appendChild(box);
      // 放在小圖示下面，下面放不下就放上面；左右不超出視窗
      const w = box.offsetWidth;
      const h = box.offsetHeight;
      const gap = 8;
      let top = rect.bottom + gap;
      if (top + h > innerHeight - gap && rect.top - gap - h > gap) top = rect.top - gap - h;
      const left = Math.max(gap, Math.min(rect.left, innerWidth - w - gap));
      box.style.top = Math.max(gap, top) + "px";
      box.style.left = left + "px";
    }, PV_DELAY_MS);
  }
  document.addEventListener(
    "mouseover",
    (e) => {
      const s = e.target.closest && e.target.closest("[data-xc-pv]");
      if (s && s.xcPv) showPreview(s, s.xcPv, s.getBoundingClientRect());
    },
    true,
  );
  document.addEventListener(
    "mouseout",
    (e) => {
      if (!pvAnchor || pvAnchor.nodeType !== 1 || !pvAnchor.hasAttribute("data-xc-pv")) return;
      if (e.relatedTarget && pvAnchor.contains(e.relatedTarget)) return;
      if (e.target === pvAnchor || pvAnchor.contains(e.target)) hidePreview();
    },
    true,
  );
  // X 自己的清單：User-Name 最後面的 ::after 是小圖示（[data-xc-emoji]），滑鼠超過最後一個子元素的右邊就算停在上面
  document.addEventListener(
    "mousemove",
    (e) => {
      const line = e.target.closest && e.target.closest("[data-xc-emoji]");
      if (!line) {
        if (pvAnchor && pvAnchor.hasAttribute && pvAnchor.hasAttribute("data-xc-emoji")) hidePreview();
        return;
      }
      const last = line.lastElementChild;
      const lr = line.getBoundingClientRect();
      const x0 = last ? last.getBoundingClientRect().right : lr.left;
      if (e.clientX < x0) {
        if (pvAnchor === line) hidePreview();
        return;
      }
      if (pvAnchor === line) return;
      const pv = mediaPv(emojiBoxes.get(line) || []);
      if (pv) showPreview(line, pv, { left: x0, right: lr.right, top: lr.top, bottom: lr.bottom });
    },
    true,
  );
  window.addEventListener("scroll", () => pvEl && hidePreview(), { passive: true });

  // ---------- 畫整個清單：一頁 pageSize 則，有幾則先顯示幾則，最後是分頁按鈕 ----------
  let pageSize = PAGE_SIZE;
  function normPageSize(v) {
    const n = Math.round(+v) || PAGE_SIZE;
    return n > 20 ? PAGE_SIZES[1] : PAGE_SIZES[0];
  }
  let feedEl = null;
  let feedSig = "";
  let shownKey = null; // 目前畫著的地方
  let hiddenList = null; // 藏起來的 X 原本的清單（section）
  // X 原本的清單用「高度 0 + 裁切」藏（style.css 的 [data-xc-xlist]），不用 display: none：
  // display: none 時 X 的虛擬清單以為畫面沒填滿，一直在背後重畫，故事頁、個人頁、搜尋整頁卡住（2026-12-02 量到；2026-11-27 也遇過）
  function hideXList(section) {
    if (hiddenList && hiddenList !== section) {
      hiddenList.removeAttribute("data-xc-xlist");
      hiddenList.removeAttribute("data-xc-pull");
    }
    hiddenList = section;
    if (section && !section.hasAttribute("data-xc-xlist")) section.setAttribute("data-xc-xlist", "");
  }
  function clearFeed() {
    hideXList(null);
    if (feedEl && feedEl.parentElement) feedEl.remove();
    feedSig = "";
    shownKey = null;
    observeCards([]);
  }
  // 新聞故事頁：X 的貼文清單在故事容器（[data-xc-story]，renderStory 標的）裡
  function storySection() {
    const box = document.querySelector("[data-xc-story]");
    return box && box.querySelector("section");
  }
  function feedMessage(text, buttonText, onClick) {
    const box = el("div", "xc-feed-msg");
    if (text) box.appendChild(el("div", "", text));
    if (buttonText) {
      const b = el("button", "", buttonText);
      b.type = "button";
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      });
      box.appendChild(b);
    }
    return box;
  }
  function pagerEl(v, nextOk) {
    const nav = el("nav");
    nav.id = "xc-pager";
    const go = (d) => {
      v.page = Math.max(0, v.page + d);
      // 正在看存著的那一頁時往下翻：換成 X 的新資料（存著的那頁接不上 X 的下一頁）
      if (d > 0 && v.cached && v.fresh) {
        const page = v.page;
        setItems(v, v.fresh.parsed, v.fresh.req);
        v.page = page;
      }
      feedSig = "";
      update();
      window.scrollTo({ top: 0, behavior: "instant" });
    };
    // 第一頁：馬上跳回去（不用等），在第 1 頁時不能按（2026-12-05 使用者要的）
    const first = el("button", "", t("first"));
    first.type = "button";
    first.dataset.go = "0";
    first.disabled = v.page === 0;
    first.addEventListener("click", () => {
      clearNextWait();
      go(-v.page);
    });
    const prev = el("button", "", t("prev"));
    prev.type = "button";
    prev.dataset.go = "-1";
    prev.disabled = v.page === 0;
    prev.addEventListener("click", () => go(-1));
    const next = el("button", "", t("next"));
    next.type = "button";
    next.dataset.go = "1";
    next.disabled = !nextOk;
    // 下一頁要等 NEXT_WAIT_S 秒：按鈕倒數，數完才換頁；倒數中再按一次取消。清單重畫（X 的新資料到了）時倒數照舊
    const waiting = () => nextWait && nextWait.key === v.key && nextWait.page === v.page;
    const label = () => {
      if (!waiting()) {
        next.textContent = t("next");
        next.removeAttribute("data-xc-wait");
        next.title = "";
        return;
      }
      next.textContent = t("nextWait", { n: Math.max(1, Math.ceil((nextWait.until - Date.now()) / 1000)) });
      next.setAttribute("data-xc-wait", "");
      next.title = t("nextCancel");
    };
    label();
    next.addEventListener("click", () => {
      if (waiting()) {
        clearNextWait();
        label();
        return;
      }
      clearNextWait();
      const w = { key: v.key, page: v.page, until: Date.now() + NEXT_WAIT_S * 1000 };
      nextWait = w;
      w.timer = setInterval(() => {
        if (nextWait !== w) return;
        // 換到別的地方或別頁了：取消
        if (shownKey !== w.key || v.page !== w.page) {
          clearNextWait();
          return;
        }
        const btn = document.querySelector('#xc-pager [data-go="1"]');
        if (Date.now() < w.until) {
          if (btn) btn.textContent = t("nextWait", { n: Math.max(1, Math.ceil((w.until - Date.now()) / 1000)) });
          return;
        }
        clearNextWait();
        go(1);
      }, 200);
      label();
    });
    nav.append(first, prev, el("span", "", t("page", { n: v.page + 1 })), next);
    return nav;
  }
  let nextWait = null; // 倒數中的下一頁：{ key, page, until, timer }
  function clearNextWait() {
    if (nextWait) clearInterval(nextWait.timer);
    nextWait = null;
  }
  let userScrolled = 0;
  // mousedown：拖捲軸、按「下一頁」等（之後的捲動是使用者要的，不要捲回去）
  for (const ev of ["wheel", "touchmove", "keydown", "mousedown"]) window.addEventListener(ev, () => (userScrolled = Date.now()), { passive: true, capture: true });
  // 從貼文回來：捲回原本的位置。X 自己會把捲動位置設回它記的（藏起來的清單的）位置，而且時間不一定，
  // 所以在 1.5 秒內多捲幾次；使用者自己動了就停（2026-12-02：只捲一次的話會被 X 捲回最上面）
  // 先在同一個畫面更新裡捲過去（清單剛換上，不會先在最上面閃一下再跳）；之後 2.5 秒內 X 再捲走（故事頁量到 1 秒後才捲），
  // 在 scroll 事件裡馬上捲回來（scroll 事件在畫面更新之前，看不到跳動），計時器是保險
  let restoreTo = null; // { y, start, until }
  function restoreScroll(y) {
    const start = Date.now();
    restoreTo = { y, start, until: start + 2500 };
    if (Math.abs(window.scrollY - y) > 20) window.scrollTo(0, y);
    for (const ms of [100, 300, 600, 1000, 1500, 2500]) {
      setTimeout(() => {
        if (userScrolled > start) return;
        if (Math.abs(window.scrollY - y) > 20) window.scrollTo(0, y);
      }, ms);
    }
  }
  // Vimium 等鍵盤捲動外掛會把 j／k 的 keydown 攔下來，上面的 keydown 收不到（2026-12-05 使用者回報：從貼文回首頁後 j／k 捲不動，
  // 量到頁面一個 keydown 都沒收到，捲下去 2.5 秒內被拉回來）。所以也看捲動本身：一次只動一點（平滑捲動、方向鍵）是使用者在捲；
  // X 把位置設回它記的那種是一次跳很遠
  const SMALL_STEP = 150;
  let lastScrollY = window.scrollY;
  window.addEventListener(
    "scroll",
    () => {
      const dy = Math.abs(window.scrollY - lastScrollY);
      lastScrollY = window.scrollY;
      const r = restoreTo;
      if (!r) return;
      if (dy > 0 && dy < SMALL_STEP && Math.abs(window.scrollY - r.y) > 1) userScrolled = Date.now();
      if (Date.now() > r.until || userScrolled > r.start || (!shownKey && !tShown)) {
        restoreTo = null;
        return;
      }
      if (Math.abs(window.scrollY - r.y) > 20) window.scrollTo(0, r.y);
    },
    { passive: true },
  );
  function renderFeed() {
    const info = viewInfo();
    const section = info ? (info.kind === "story" ? storySection() : timelineSection()) : null;
    if (!info || !section) {
      clearFeed();
      setBlock(false);
      stopWaiting(false);
      return null;
    }
    const v = viewOf(info);
    takeXResponse(v);
    const now = Date.now();
    if (shownKey !== v.key && !v.fallback) v.waitSince = now;
    // 還沒有任何資料：等 X 自己的第一批；等太久（例如擴充功能重新載入後 X 用快取、沒有再要）就照常顯示 X 原本的清單，
    // 直到 X 的資料來了（v.fallback：不要每 6 秒又藏起來等一次）
    if (!v.items.length && (v.fallback || (now - v.waitSince > FEED_WAIT_MS && !v.fetching))) {
      v.fallback = true;
      clearFeed();
      setBlock(false);
      stopWaiting(true);
      return null;
    }
    // 故事頁：藏故事容器裡包著清單的那一整塊（只藏 section 的話外層還留著約 600px 的空白，2026-12-02 量到）
    const box = info.kind === "story" ? document.querySelector("[data-xc-story]") : null;
    const holder = box && [...box.children].find((c) => c !== feedEl && c.contains(section));
    setBlock(true);
    hideXList(holder || section);
    if (hiddenList.hasAttribute("data-xc-pull") !== !!v.pulling) {
      hiddenList.toggleAttribute("data-xc-pull", !!v.pulling);
      if (v.pulling) setTimeout(nudgeX, 50); // 搜尋要下一頁：清單剛改成 display: none，推 X 一下（見 fetchMore）
    }
    stopWaiting(true);
    v.seenAt = now;
    if (!feedEl) {
      feedEl = el("div", "xc-own");
      feedEl.id = "xc-feed";
    }
    // 放在 X 原本的清單前面（故事頁：故事容器的最後面）
    if (box) {
      if (feedEl.parentElement !== box || feedEl.nextSibling) box.appendChild(feedEl);
    } else if (feedEl.nextElementSibling !== section) section.before(feedEl);
    feedEl.toggleAttribute("data-xc-following", v.kind === "following");

    const list = v.items;
    const n = pageSize;
    // 頁數超過已經有的範圍（例如每頁的則數調大了）：退回最後一頁
    while (v.page > 0 && list.length <= v.page * n && v.done) v.page--;
    const start = v.page * n;
    const pageItems = list.slice(start, start + n);
    const full = pageItems.length >= n;
    const lastPage = v.done && list.length <= start + n;
    // 這一頁還不滿就去拿；滿了就先拿好下一頁，按「下一頁」時馬上有（一次只發一個請求）
    if (v.failed && v.cursor && xPages.has(v.cursor)) v.failed = 0; // 等不到之後 X 才送來的那一頁：接著用
    if (!v.done && !v.fetching && v.req && v.failed < 3 && list.length < start + 2 * n) fetchMore(v);
    // 「追蹤中」：第一則「上次以前看過」的貼文上面畫線，線下的變淡
    const lineAt = v.kind === "following" && prevSeen && prevSeen.size ? list.findIndex((p) => prevSeen.has(p.id)) : -1;
    const loading = !full && !v.done;
    const failed = loading && (v.failed >= 3 || (!v.req && !v.fetching && now - v.waitSince > FEED_WAIT_MS * 2));

    // 有變才重畫（畫面上的東西不會一直被換掉）
    // 「顯示最新貼文」看地方的種類決定（搜尋以外都有），不等 X 的請求樣板：不然卡片先畫出來、樣板到了才多一列，整排往下推（2026-12-02 量到）
    const newest = v.kind !== "search" || !!v.fresh;
    const sig = [v.key, v.page, lastPage, loading, failed, lineAt, newest, doomntI18n.lang, pageItems.map((p) => p.id).join(",")].join("|");
    if (sig !== feedSig) {
      feedSig = sig;
      const parts = [];
      // 第 1 頁最上面：重新載入最新的貼文（取代 X 的「顯示 N 則新貼文」）。搜尋要重新整理頁面（照樣板重發會被 X 拒絕）
      if (v.page === 0 && newest)
        parts.push(
          feedMessage("", t("xFeedNewest"), () => {
            if (v.fresh) setItems(v, v.fresh.parsed, v.fresh.req);
            else if (replayable(v)) fetchMore(v, true);
            feedSig = "";
            update();
            window.scrollTo({ top: 0, behavior: "instant" });
          }),
        );
      const cards = pageItems.map((p, k) => {
        const card = postCard(p);
        const i = start + k;
        if (lineAt >= 0 && i >= lineAt) card.classList.add("xc-old");
        if (i === lineAt) parts.push(el("div", "xc-feed-line", t("xLastRead")));
        parts.push(card);
        return card;
      });
      if (failed)
        parts.push(
          feedMessage(t("xFeedFailed"), v.req ? t("xRetry") : "", () => {
            v.failed = 0;
            feedSig = "";
            update();
          }),
        );
      else if (loading) parts.push(feedMessage(t("xFeedLoading")));
      else if (!pageItems.length) parts.push(feedMessage(t("xFeedEmpty")));
      if (v.page > 0 || !lastPage) parts.push(pagerEl(v, full && !lastPage));
      feedEl.replaceChildren(...parts);
      clampFeed();
      observeCards(v.kind === "following" ? cards : []);
      if (v.scrollY != null) restoreScroll(v.scrollY);
      v.scrollY = null;
    }
    // X 給的新資料：存第 1 頁，下次打開先顯示
    if (!v.cached && v.req && list.length) saveCache(v);
    shownKey = v.key;
    return v;
  }

  // ---------- 裁掉清單後半段（貼文頁的推薦貼文） ----------
  // X 的清單每一格都是絕對定位（translateY），藏起來會留下一大片空白，所以把容器高度裁到某一格的底部（style.css 的 [data-xc-cut]）。
  // 要求可以是：最後一格（裁到它的底部）、或 null（那一格暫時不在頁面上，維持上次的高度）
  let cutsWanted = new Map(); // 容器 → [要求, …]
  function wantCut(list, lastCell) {
    if (!cutsWanted.has(list)) cutsWanted.set(list, []);
    cutsWanted.get(list).push(lastCell);
  }
  function applyCuts() {
    for (const el of document.querySelectorAll("[data-xc-cut]")) {
      if (cutsWanted.has(el)) continue;
      el.removeAttribute("data-xc-cut");
      el.style.removeProperty("--xc-cut");
    }
    for (const [list, wants] of cutsWanted) {
      if (!list.hasAttribute("data-xc-cut")) list.setAttribute("data-xc-cut", "");
      const px = wants.filter((w) => w !== null).map((w) => Math.ceil(cellTop(w) + w.offsetHeight));
      if (!px.length) continue; // 只有 null：維持上次的高度
      const cut = Math.min(...px) + "px";
      if (list.style.getPropertyValue("--xc-cut") !== cut) list.style.setProperty("--xc-cut", cut);
    }
    cutsWanted = new Map();
  }

  // ---------- 貼文頁 ----------
  // 1. 回覆下面的推薦貼文（「Discover more／Sourced from across X」）拿掉。
  //    清單裡先是貼文本身和回覆（都是 article），接著一格只有 h2[role="heading"] 的標題（沒有 article），後面全是推薦貼文。
  //    不比對文字：以第一個「有標題、沒有 article」的格子為界，從那一格開始裁掉（X 也就不會再往下載入推薦貼文）。2026-11-28 量的。
  const isPostPage = () => /^\/[^/]+\/status\/\d+\/?$/.test(pageUrl().pathname);
  let discoverPage = null; // 找到過標題的那一頁：往上捲很遠、標題那一格被虛擬清單拿掉時，維持上次的裁切
  let discoverList = null;
  function renderPostPage() {
    const col = column();
    const path = pageUrl().pathname;
    const sec = isPostPage() && col && col.querySelector("section");
    const head = sec ? cellsInOrder(sec).find((c) => !c.querySelector("article") && c.querySelector('h2[role="heading"]')) : null;
    for (const el of document.querySelectorAll("[data-xc-discover]")) if (el !== head) el.removeAttribute("data-xc-discover");
    if (head) {
      if (!head.hasAttribute("data-xc-discover")) head.setAttribute("data-xc-discover", "");
      discoverPage = path;
      discoverList = head.parentElement;
      wantCut(discoverList, head);
    } else if (sec && discoverPage === path && discoverList && discoverList.isConnected) wantCut(discoverList, null);
  }

  // ---------- 貼文頁：回覆畫成樹狀（像 Reddit，2026-12-04 使用者要的） ----------
  // 貼文本身照 X 原本的（按讚、回覆框都在它那一格裡）；上層貼文串和回覆都換成 Doomn't 的卡片，每一層往右縮一格，
  // 回覆一層包一層畫成卡片（style.css）。點卡片左邊的空白收起那一則底下的全部，再點展開。
  // 資料：X 的 TweetDetail（x/hook.js 轉過來）。每則都有 in_reply_to_status_id_str（上一層）和 reply_count。X 一次只給每串一兩層，
  // 更深的按「顯示 N 則回覆」：照 X 的請求樣板、把 focalTweetId 換成那一則再要一次（不帶 x-client-transaction-id，X 照樣回 200，2026-12-04 量的）。
  // X 原本的清單：除了貼文本身那一格（data-xc-focal）全部藏起來（html.xc-thread，style.css），在 MutationObserver 裡標，畫出來之前就藏好。
  const TMAX = 8; // 最多縮幾層：再深的改成「繼續看這串」，打開那一則自己的頁面
  const TANC_MAX = 6; // 上層貼文最多畫幾則，更早的放一個「更早的 N 則」連結
  const tNodes = new Map(); // 貼文 ID → { id, p, parent, replies, kids: [ID], cursor, fetched, loading, failed }
  const tCollapsed = new Set(); // 收起來的貼文 ID
  const tGaveUp = new Set(); // 等不到資料、照常顯示 X 原本清單的貼文頁
  let tVersion = 0;
  let detailReq = null; // X 自己發過的 TweetDetail 請求（樣板）
  function tNode(id) {
    let n = tNodes.get(id);
    if (!n) {
      n = { id, p: null, parent: null, replies: 0, kids: [], cursor: null, fetched: false, loading: false, failed: false };
      tNodes.set(id, n);
    }
    return n;
  }
  // 一次 TweetDetail 的回應存進 tNodes。focal 是這次要的那一則：沒有 cursor 時 X 依序給上層貼文、它自己、一串串回覆（conversationthread），
  // 最後是「更多回覆」的 cursor（cursor-bottom）；有 cursor 時只有下一批回覆
  function ingestDetail(json, focal) {
    let bottom = null;
    const take = (ic) => {
      if (!ic) return;
      if (ic.cursorType) {
        if (ic.cursorType === "Bottom") bottom = ic.value || bottom;
        return;
      }
      let r = ic.tweet_results && ic.tweet_results.result;
      if (r && r.tweet && !r.legacy) r = r.tweet;
      if (!r || !r.legacy || ic.promotedMetadata) return;
      const p = tweetToPost(r, null);
      if (!p) return;
      const n = tNode(p.id);
      n.p = p;
      n.parent = r.legacy.in_reply_to_status_id_str || null;
      n.replies = r.legacy.reply_count || 0;
      if (n.parent) {
        const up = tNode(n.parent);
        if (!up.kids.includes(p.id)) up.kids.push(p.id);
      }
    };
    for (const ins of findInstructions(json, 0) || []) {
      for (const e of ins.entries || []) {
        const id = e.entryId || "";
        if (/^(tweetdetailrelatedtweets|promoted)/.test(id)) continue; // 回覆下面的推薦貼文、廣告
        const c = e.content || {};
        if (c.cursorType === "Bottom") bottom = c.value || bottom;
        take(c.itemContent);
        if (Array.isArray(c.items)) for (const it of c.items) take(it.item && it.item.itemContent);
      }
    }
    const f = tNode(focal);
    f.fetched = true;
    f.cursor = bottom;
    tVersion++;
  }
  function onDetailResponse(d) {
    const focal = d.vars && String(d.vars.focalTweetId || "");
    if (!/^\d+$/.test(focal)) return;
    detailReq = Object.assign({}, d.req, { op: d.op });
    const n = tNode(focal);
    if (d.vars.cursor && n.cursor !== d.vars.cursor) return; // X 自己要的其他批（藏起來的清單），用不到
    ingestDetail(d.json, focal);
    scheduleNow();
  }
  // 要某一則底下的回覆（第一次、或下一批）
  function tFetch(n) {
    if (n.loading) return;
    if (!detailReq) {
      if (n.p) openPost(n.p);
      return;
    }
    n.loading = true;
    n.failed = false;
    tVersion++;
    bridgeFetch(detailReq, n.fetched ? n.cursor : null, n.id).then((d) => {
      n.loading = false;
      if (d && d.status === 200 && d.json) ingestDetail(d.json, n.id);
      else {
        n.failed = true;
        tVersion++;
      }
      update();
    });
    scheduleNow();
  }
  // 這則底下已經載入的全部（收起來時顯示幾則）
  function tCount(n, seen) {
    let c = 0;
    for (const id of n.kids) {
      const k = tNodes.get(id);
      if (!k || !k.p || seen.has(id)) continue;
      seen.add(id);
      c += 1 + tCount(k, seen);
    }
    return c;
  }
  // 「顯示 N 則回覆」「顯示更多回覆」「繼續看這串」：一列小字，左邊一樣接線
  function tMoreRow(text, onClick) {
    const b = el("button", "xc-tmore", text);
    b.type = "button";
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return b;
  }
  // 還有沒載入的回覆：比 X 的回覆數；載入過的還要有下一批的 cursor（X 每次都給 cursor-bottom，就算已經沒有回覆了，2026-12-04 量到）
  function tHasMore(n, shown) {
    return n.replies > shown && (!n.fetched || !!n.cursor);
  }
  // waiting：貼文頁的貼文本身還在等 X 的資料（X 自己會要），先寫「載入中」
  function tKidsBox(n, depth, waiting) {
    const box = el("div", "xc-tkids");
    const line = el("button", "xc-tline");
    line.type = "button";
    line.title = t("xCollapse");
    line.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      tCollapsed.add(n.id);
      tVersion++;
      update();
    });
    box.appendChild(line);
    const kids = n.kids.map((id) => tNodes.get(id)).filter((k) => k && k.p);
    for (const k of kids) box.appendChild(tNodeEl(k, depth));
    if (n.loading || waiting) box.appendChild(el("div", "xc-tmore xc-tloading", t("xFeedLoading")));
    else if (n.failed) box.appendChild(tMoreRow(t("xRepliesOpen"), () => openPost(n.p)));
    else if (tHasMore(n, kids.length))
      box.appendChild(
        tMoreRow(n.fetched || kids.length ? t("xMoreReplies") : t("xShowReplies", { n: n.replies }), () => tFetch(n)),
      );
    return box;
  }
  // 一則回覆和它底下的全部。depth：往右縮了幾層（貼文頁的貼文本身是上層貼文的數量）
  function tNodeEl(n, depth) {
    const box = el("div", "xc-tnode");
    box.dataset.id = n.id;
    const card = postCard(n.p);
    box.appendChild(card);
    const kids = n.kids.filter((id) => tNodes.has(id) && tNodes.get(id).p);
    const more = n.loading || n.failed || tHasMore(n, kids.length);
    if (!kids.length && !more) return box;
    if (tCollapsed.has(n.id)) {
      // 收起來：只剩作者那一行，後面寫收起了幾則；點了展開（不是打開貼文）
      box.setAttribute("data-xc-shut", "");
      const c = tCount(n, new Set());
      card.querySelector(".xc-post-head").appendChild(el("span", "xc-tcount", t("xHiddenReplies", { n: c || n.replies })));
      box.addEventListener(
        "click",
        (e) => {
          if (e.target.closest(".xc-post-who, .xc-link")) return;
          e.preventDefault();
          e.stopPropagation();
          tCollapsed.delete(n.id);
          tVersion++;
          update();
        },
        true,
      );
      return box;
    }
    box.setAttribute("data-xc-kids", "");
    if (depth + 1 >= TMAX) {
      // 太深了：不再往右縮，改成打開這一則自己的頁面（Reddit 的「繼續看這串」）
      const wrap = el("div", "xc-tkids");
      wrap.appendChild(tMoreRow(t("xContinueThread"), () => openPost(n.p)));
      box.appendChild(wrap);
      return box;
    }
    box.appendChild(tKidsBox(n, depth + 1));
    return box;
  }
  let tAnc = null; // 上層貼文串（X 的清單前面）
  let tRep = null; // 回覆（X 的清單後面）
  let tSig = "";
  let tShown = null; // 畫面上的樹是哪一則的
  let tList = null; // 裁切過的 X 清單容器
  let tFocal = null;
  // 貼文本身那一格的高度會變（X 晚一點才畫回覆框等：按上一頁回來時從 197 變 302px，2026-12-04 量到），
  // 裁切要馬上跟著變，不然回覆蓋在貼文下半部約 0.8 秒。ResizeObserver 在畫面畫出來之前通知，同一格畫面就改好
  let tCell = null;
  const tResize = new ResizeObserver(() => {
    if (!tCell || !tCell.isConnected || !tList || !tList.isConnected || !tList.hasAttribute("data-xc-cut")) return;
    const cut = Math.ceil(cellTop(tCell) + tCell.offsetHeight) + "px";
    if (tList.style.getPropertyValue("--xc-cut") !== cut) tList.style.setProperty("--xc-cut", cut);
  });
  let tSince = 0;
  // 每一則貼文頁捲到哪裡：使用者自己捲的才記（X 換頁時自己捲的不算）。回到那一頁時只有按上一頁／下一頁（瀏覽器的 popstate）才捲回去，
  // 點進去的（X 的 pushState、Doomn't 的 goTo 自己發的 popstate 不是 isTrusted）照常從最上面開始。
  // 不用 history.state.key：X 按返回回來、畫好那一頁的時候，history.state 有時還是前一頁的（2026-12-04 量到）
  const tPos = new Map();
  const histKey = () => location.pathname;
  let tPopAt = 0;
  window.addEventListener("popstate", (e) => {
    if (e.isTrusted) tPopAt = Date.now();
  });
  window.addEventListener(
    "scroll",
    () => {
      if (restoreTo || !tShown || tShown !== tWanted() || Date.now() - userScrolled > 1000) return;
      tPos.set(histKey(), window.scrollY);
      if (tPos.size > 200) tPos.delete(tPos.keys().next().value);
    },
    { passive: true },
  );
  const tWanted = () => {
    const id = focalId();
    return id && !tGaveUp.has(id) ? id : null;
  };
  // X 的清單裡貼文本身那一格標上 data-xc-focal（其他格子在 html.xc-thread 時都藏起來）。MutationObserver 裡也會叫，要快。
  // 新的那一格還沒出來就不動：點了一則回覆，網址先變、X 要再花約 1 秒才畫出新的一頁，這段時間舊的貼文本身照樣顯示（2026-12-04 量到）
  const tChecked = new WeakMap(); // 格子 → { id: 看的時候的貼文頁, art, match }
  function tMark(id) {
    const col = column();
    if (!col) return null;
    const cells = col.querySelectorAll('section [data-testid="cellInnerDiv"]');
    let found = null;
    for (const cell of cells) {
      const art = cell.querySelector("article");
      let c = tChecked.get(cell);
      if (!c || c.id !== id || c.art !== art) tChecked.set(cell, (c = { id, art, match: !!art && postId(art) === id }));
      if (c.match) found = cell;
    }
    if (!found) return null;
    for (const cell of cells) if (cell.hasAttribute("data-xc-focal") !== (cell === found)) cell.toggleAttribute("data-xc-focal", cell === found);
    return found;
  }
  // 換了一則（或 X 換了一份清單）：在 MutationObserver 裡馬上畫好，X 畫出新的一頁的同一個畫面就有上層貼文和回覆，
  // 不然晚一步補上，位置會跳好幾下（2026-12-04 量到：約 0.2 秒、跳 4 次）
  function tSync() {
    const id = tWanted();
    setClass(root, "xc-thread", !!id);
    if (!id) return;
    const cell = tMark(id);
    if (!cell) {
      // 換到另一則、X 還在畫新的一頁：X 自己已經清掉舊的格子，舊的回覆也先拿掉（不然舊的回覆單獨留在畫面上約 0.7 秒，2026-12-04 量到）
      if (tShown && tShown !== id) tClear();
      return;
    }
    const sec = cell.closest("section");
    if (tFocal === id && tRep && tRep.previousElementSibling === sec && tAnc.nextElementSibling === sec) return;
    if (renderThread()) applyCuts();
  }
  function tClear() {
    if (tAnc) tAnc.remove();
    if (tRep) tRep.remove();
    tResize.disconnect();
    tCell = null;
    tSig = "";
    tShown = null;
  }
  function renderThread() {
    const id = tWanted();
    setClass(root, "xc-thread", !!id);
    if (!id) {
      tFocal = null;
      tClear();
      return false;
    }
    if (tFocal !== id) {
      tFocal = id;
      tSince = Date.now();
      tSig = "";
    }
    const f = tNode(id);
    // 等多久從 X 畫出貼文本身那一格才開始算：X 自己還在載入（新分頁量到 8 秒）時資料本來就還沒來，
    // 從網址變了就開始算的話會等不到、改回 X 原本的清單（2026-12-05 量到）
    if (!f.fetched && !tMark(id)) tSince = Date.now();
    if (!f.fetched && !f.loading) {
      // X 沒有要（例如按上一頁回來，X 用自己的快取）：等一下還沒有就自己要；沒有樣板可用、等太久就照常顯示 X 原本的清單
      const waited = Date.now() - tSince;
      if (detailReq && !f.failed && waited > 800) tFetch(f);
      else if ((!detailReq && waited > FEED_WAIT_MS) || f.failed) {
        tGaveUp.add(id);
        setClass(root, "xc-thread", false);
        tClear();
        return false;
      }
    }
    const fcell = tMark(id);
    // 貼文本身那一格還沒出來（換到另一則、X 還在畫）：先不畫，等它出來（tSync 會馬上畫）。
    // 同一則的話是捲得很遠、X 的虛擬清單把畫面外的那一格拿掉了：裁切照舊，樹照樣重畫（在下面按「顯示更多回覆」、展開、收起；
    // 原本這時不重畫，按了沒反應，2026-12-04 量到）
    let sec = fcell && fcell.closest("section");
    if (!sec) {
      if (tShown !== id) {
        tClear();
        return true;
      }
      if (tList && tList.isConnected) wantCut(tList, null); // 維持上次的裁切
      const prev = tRep && tRep.isConnected ? tRep.previousElementSibling : null;
      if (!prev || prev.tagName !== "SECTION") return true;
      sec = prev;
    }
    if (!tAnc) {
      tAnc = el("div", "xc-own");
      tAnc.id = "xc-tanc";
      tRep = el("div", "xc-own");
      tRep.id = "xc-treplies";
    }
    if (tAnc.nextElementSibling !== sec) sec.before(tAnc);
    if (sec.nextElementSibling !== tRep) sec.after(tRep);
    // 上層貼文串：從上一層一路往上找（存著的就有，不用等 X）
    const chain = [];
    for (let pid = f.parent; pid && chain.length < 200; ) {
      const a = tNodes.get(pid);
      if (!a || !a.p) break;
      chain.unshift(a);
      pid = a.parent;
    }
    const shown = chain.slice(-TANC_MAX);
    const depth = shown.length;
    // X 的清單容器照舊寫著原本的總高度（min-height，回覆藏起來也不會變小）：裁到貼文本身那一格的底，回覆才會緊接在下面（2026-12-04 量到）
    if (fcell) {
      tList = fcell.parentElement;
      wantCut(tList, fcell);
      if (tCell !== fcell) {
        tResize.disconnect();
        tCell = fcell;
        tResize.observe(fcell);
      }
    }
    const sig = [id, tVersion, chain.length, doomntI18n.lang].join("|");
    if (sig === tSig) return true;
    tSig = sig;
    const arrived = tShown !== id;
    tShown = id;
    // 上層貼文：一層包一層，每一則只接下一則（不畫其他回覆）
    tAnc.replaceChildren();
    if (chain.length > shown.length) {
      const first = shown[0];
      const up = tNodes.get(first.parent);
      tAnc.appendChild(tMoreRow(t("xEarlierPosts", { n: chain.length - shown.length }), () => openPost((up && up.p) || chain[0].p)));
    }
    let host = tAnc;
    for (const a of shown) {
      const box = el("div", "xc-tnode");
      box.setAttribute("data-xc-kids", "");
      box.appendChild(postCard(a.p));
      const wrap = el("div", "xc-tkids");
      box.appendChild(wrap);
      host.appendChild(box);
      host = wrap;
    }
    // 回覆：最上面一層接在貼文本身的頭像下面
    tRep.replaceChildren();
    const top = tKidsBox(f, depth + 1, !f.fetched);
    top.classList.add("xc-ttop");
    top.querySelector(".xc-tline").remove(); // 貼文本身不收起
    tRep.appendChild(top);
    for (const card of document.querySelectorAll("#xc-tanc .xc-post, #xc-treplies .xc-post")) clampCard(card);
    // 按上一頁／下一頁回到這一頁：捲回上次看到的地方（X 只會還原它自己的格子，那些都藏起來了：
    // 量到回來時落在別的位置，而且每來回一次多跑 77px，2026-12-04）
    if (arrived && Date.now() - tPopAt < 5000) {
      const y = tPos.get(histKey());
      if (y != null) restoreScroll(y);
    }
    return true;
  }

  // ---------- 新聞故事頁：故事容器標起來，底下的貼文換成自己的清單 ----------
  function renderStory() {
    const id = storyId();
    const col = column();
    const nav = id && col && col.querySelector('nav[role="navigation"]');
    const box = nav && nav.parentElement;
    for (const el of document.querySelectorAll("[data-xc-story]")) if (el !== box) el.removeAttribute("data-xc-story");
    if (box && !box.hasAttribute("data-xc-story")) box.setAttribute("data-xc-story", "");
  }

  // ---------- X 其他的清單（回覆、通知等）不顯示圖片、影片、連結預覽圖（點進貼文才看得到） ----------
  // 每一則貼文（article）裡的圖片、影片、GIF、連結卡片的大圖都藏起來，作者那一行的時間後面加小標籤（img vid link）。
  // 例外：貼文頁上那則貼文本身（ID 跟網址一樣）照常顯示，包含它引用的貼文的圖。
  // 找要藏的範圍：從圖片元素往上爬，爬到「再上一層就會包含文字、作者、按鈕列或引用的貼文」為止。
  // 小的連結卡片（左邊小圖、右邊文字）只藏小圖；大的連結卡片標題疊在圖上，整張藏起來（link）。
  // 2026-12-01 量的：照片 [data-testid="tweetPhoto"]、影片 videoComponent／videoPlayer、連結卡片 card.wrapper（大圖 card.layoutLarge.media、小圖 card.layoutSmall.media）。
  const MEDIA_SEL = '[data-testid="tweetPhoto"], [data-testid="videoComponent"], [data-testid="videoPlayer"]';
  const STOP_SEL = '[data-testid="tweetText"], [data-testid="User-Name"], [role="group"], [data-testid="card.wrapper"]';
  function mediaBox(media, art) {
    let box = media;
    for (let p = box.parentElement; p && p !== art; p = p.parentElement) {
      if (p.querySelector(STOP_SEL)) break;
      // 外面是引用的貼文（div[role="link"]）但自己不在裡面：不能再往上
      const q = p.querySelector('div[role="link"]');
      if (q && !q.contains(media)) break;
      box = p;
    }
    return box;
  }
  function mediaEmoji(box) {
    const video = box.querySelector('[data-testid="videoComponent"], [data-testid="videoPlayer"]');
    const photos = [...box.querySelectorAll('[data-testid="tweetPhoto"]')].filter(
      (ph) => !ph.querySelector('[data-testid="videoComponent"], [data-testid="videoPlayer"], video'),
    ).length;
    const parts = [];
    if (photos) parts.push(EMOJI_PHOTO + (photos > 1 ? "×" + photos : ""));
    if (video) parts.push(EMOJI_VIDEO);
    return parts.length ? parts : [EMOJI_PHOTO];
  }
  // 這一塊屬於哪一行作者：在引用的貼文（div[role="link"]）裡就是引用的那一行，不然是貼文自己的
  function nameLineOf(box, art) {
    const quote = box.closest('div[role="link"]');
    if (quote && art.contains(quote)) return quote.querySelector('[data-testid="User-Name"]');
    return own(art, '[data-testid="User-Name"]')[0] || null;
  }
  // X 自己清單的預覽：User-Name → 藏起來的那幾塊（hideMedia 記下），從裡面拿圖片和影片的網址
  const emojiBoxes = new WeakMap();
  function videoItem(v) {
    const img = pbsUrl(v.getAttribute("poster") || "");
    const video = vidUrl(v.getAttribute("src") || ""); // GIF 是 mp4 網址；一般影片是 blob:（X 自己的播放器），只能放封面
    return video ? { img, video } : img ? { img, poster: true } : null;
  }
  function mediaPv(boxes) {
    const items = [];
    let card = null;
    for (const box of boxes) {
      if (!box.isConnected) continue;
      const cw = box.closest('[data-testid="card.wrapper"]') || (box.matches('[data-testid="card.wrapper"]') ? box : null);
      if (cw) {
        const v = cw.querySelector("video");
        const img = cw.querySelector('img[src^="https://pbs.twimg.com/"]');
        if (v) items.push(videoItem(v));
        else if (img && !card) card = { img: img.src };
        continue;
      }
      const photos = box.querySelectorAll('[data-testid="tweetPhoto"]');
      for (const ph of photos) {
        const v = ph.querySelector("video");
        const img = ph.querySelector('img[src^="https://pbs.twimg.com/"]');
        items.push(v ? videoItem(v) : img ? { img: img.src } : null);
      }
      if (!photos.length) for (const v of box.querySelectorAll("video")) items.push(videoItem(v));
    }
    const ok = items.filter(Boolean);
    return ok.length ? { items: ok } : card ? { card } : null;
  }
  function scanArticle(art, add) {
    for (const card of art.querySelectorAll('[data-testid="card.wrapper"]')) {
      const small = card.querySelector('[data-testid="card.layoutSmall.media"]');
      if (small) {
        add(small, []); // 小卡片：只藏左邊的小圖（標題本來就在旁邊），不加圖示
        continue;
      }
      if (card.querySelector('[data-testid="videoComponent"], [data-testid="videoPlayer"]')) add(card, [EMOJI_VIDEO]);
      else if (card.querySelector('[data-testid="card.layoutLarge.media"]')) add(card, [EMOJI_LINK]);
    }
    const seen = new Set();
    for (const m of art.querySelectorAll(MEDIA_SEL)) {
      if (m.closest('[data-testid="card.wrapper"]')) continue;
      const box = mediaBox(m, art);
      if (seen.has(box)) continue;
      seen.add(box);
      add(box, mediaEmoji(box));
    }
  }
  const focalId = () => (isPostPage() ? (pageUrl().pathname.match(/\/status\/(\d+)/) || [])[1] : null);
  // 新加進頁面的貼文：在 MutationObserver 裡馬上藏（瀏覽器畫出來之前），不然貼文會先帶著圖片畫出來再變矮、畫面跳（2026-12-02 量到）
  function hideMediaNow(records) {
    if (dead) return;
    const arts = new Set();
    for (const r of records) {
      for (const node of r.addedNodes) {
        if (node.nodeType !== 1) continue;
        const up = node.closest && node.closest('article[data-testid="tweet"]');
        if (up) arts.add(up);
        else if (node.querySelectorAll) for (const a of node.querySelectorAll('article[data-testid="tweet"]')) arts.add(a);
      }
    }
    if (!arts.size) return;
    const focal = focalId();
    for (const art of arts) {
      if ((focal && postId(art) === focal) || art.closest("[data-xc-xlist]")) continue; // 藏起來的 X 清單不用管
      const lines = new Map();
      const lineBoxes = new Map();
      scanArticle(art, (box, list) => {
        if (!box.hasAttribute("data-xc-media")) box.setAttribute("data-xc-media", "");
        const line = list.length && nameLineOf(box, art);
        if (line) {
          lines.set(line, (lines.get(line) || []).concat(list));
          lineBoxes.set(line, (lineBoxes.get(line) || []).concat([box]));
        }
      });
      for (const [line, boxes] of lineBoxes) emojiBoxes.set(line, boxes);
      for (const [line, list] of lines) {
        const v = list.join(" ");
        if (line.getAttribute("data-xc-emoji") !== v) line.setAttribute("data-xc-emoji", v);
      }
    }
  }
  // 整頁檢查（update() 裡）：補上漏掉的、拿掉不再需要的（例如變成貼文頁的那則本身）
  function hideMedia() {
    const focal = focalId();
    const boxes = new Set();
    const emojis = new Map(); // User-Name → [圖示, …]
    const lineBoxes = new Map(); // User-Name → 藏起來的那幾塊（預覽小視窗用）
    for (const art of document.querySelectorAll('article[data-testid="tweet"]')) {
      if ((focal && postId(art) === focal) || art.closest("[data-xc-xlist]")) continue; // 藏起來的 X 清單不用管
      scanArticle(art, (box, list) => {
        boxes.add(box);
        if (!box.hasAttribute("data-xc-media")) box.setAttribute("data-xc-media", "");
        const line = list.length && nameLineOf(box, art);
        if (line) {
          emojis.set(line, (emojis.get(line) || []).concat(list));
          lineBoxes.set(line, (lineBoxes.get(line) || []).concat([box]));
        }
      });
    }
    for (const el of document.querySelectorAll("[data-xc-media]")) if (!boxes.has(el)) el.removeAttribute("data-xc-media");
    for (const el of document.querySelectorAll("[data-xc-emoji]")) if (!emojis.has(el)) el.removeAttribute("data-xc-emoji");
    for (const [line, boxes] of lineBoxes) emojiBoxes.set(line, boxes);
    for (const [line, list] of emojis) {
      const v = list.join(" ");
      if (line.getAttribute("data-xc-emoji") !== v) line.setAttribute("data-xc-emoji", v);
    }
  }

  // ---------- 外觀：舊版 Twitter 主題（彈出視窗的一個開關，預設關閉） ----------
  // xClassic：配色換回舊 Twitter 的深藍 Dim、左上角的 X 換成藍鳥（Doomn't 自己畫的，不是 Twitter 的商標）、
  // 表情符號改用 Twemoji 字型（fonts/）、字型換回 Helvetica Neue。以前 Twemoji 是另一個開關，2026-12-02 照使用者的意思合併。
  // 字型、表情符號、標誌只靠 CSS（style.css 的 html.xc-classic），分頁的小圖示見 setFavicon。
  // 顏色：整套換成舊 Twitter 的深藍 Dim 配色（背景 #15202B、分隔線 #38444D、次要文字 #8899A6、強調色 #1DA1F2）。
  //   X 的顏色大多寫在它自己的樣式表裡（一個顏色一條 class 規則，例如 .r-1cvl2hr { color: … }），
  //   所以把含這些顏色的規則複製一份、換成對應的顏色，加上 html.xc-classic 前綴放進自己的 <style>；
  //   <body> 的背景、貼文裡的連結等則是直接寫在元素的 style 上，掃到就改（關掉時改回原本的值）。
  //   背景、文字的對應表是 X「純黑」模式的顏色（2026-11 量的）；X 的「Dim」本來就是舊 Twitter 的深藍，
  //   「預設」白底模式不換背景（顏色對不上），只換藍色。
  //   強調色只換藍色：X 的其他強調色選項（黃、粉紅、紫、橘、綠）和按讚的粉紅、轉推的綠是同一組顏色，換了會改到它們。
  const LOCAL_LOOK = "doomntXLook";
  const RGB_RE = /rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(\s*,\s*[\d.]+)?\s*\)/g;
  const TEXT_PROPS = /^(color|fill|stroke|caret-color|-webkit-text-fill-color|text-decoration-color)$/;
  // X 純黑模式的顏色 → 舊 Twitter Dim；text: false 表示文字顏色不換（黑色字只出現在白色按鈕上）
  const PALETTE = {
    "29,155,240": { to: "29, 161, 242", all: true }, // 強調色（各種模式都換）
    "0,0,0": { to: "21, 32, 43", text: false }, // 背景
    "20,20,20": { to: "21, 32, 43", text: false }, // 發文畫面的背景（.r-cl2sl0，2026-12-03 量到）
    "22,24,28": { to: "25, 39, 52" }, // 次一層的背景（捲軸軌道等）
    "32,35,39": { to: "37, 51, 65" }, // 搜尋框
    "47,51,54": { to: "56, 68, 77" }, // 分隔線
    "51,54,57": { to: "56, 68, 77" },
    "62,65,68": { to: "61, 84, 102" }, // 捲軸
    "89,93,98": { to: "91, 112, 131" }, // 停用的文字
    "113,118,123": { to: "136, 153, 166" }, // 次要文字、圖示
    "231,233,234": { to: "255, 255, 255" }, // 主要文字
  };
  // 目前是不是深色模式（純黑或 Dim）：白底模式只換強調色
  function darkMode() {
    const bg = document.body && document.body.style.backgroundColor;
    return !bg || /^rgb\((0, 0, 0|21, 32, 43)\)$/.test(bg);
  }
  function mapColors(prop, v, dark) {
    const text = TEXT_PROPS.test(prop);
    return v.replace(RGB_RE, (m, r, g, b, a) => {
      const e = PALETTE[r + "," + g + "," + b];
      if (!e || (!e.all && !dark) || (text && e.text === false)) return m;
      if (a && parseFloat(a.replace(",", "")) === 0) return m; // 完全透明的不用換
      return a ? "rgba(" + e.to + a + ")" : "rgb(" + e.to + ")";
    });
  }
  let look = { classic: false };
  function setLook(next) {
    look = next;
    setClass(root, "xc-classic", look.classic);
    setFavicon();
    try {
      if (look.classic) localStorage.setItem(LOCAL_LOOK, "classic");
      else localStorage.removeItem(LOCAL_LOOK);
    } catch {}
  }
  // 藍鳥（Doomn't 自己畫的圓胖小鳥：身體＋頭、翅膀、兩隻腳，24×24）：左上角的標誌（style.css 用 --xc-bird）和分頁的小圖示
  const BIRD_BODY =
    "M1.5 12.5L5.6 11.6C6.6 9.6 8.8 8.6 11.4 8.9C11.6 6 13.4 3.8 15.8 3.8C18.2 3.8 19.8 5.6 19.9 7.4L22.6 8.4L19.8 9.6C19.6 15 16.4 19 11.2 19C8 19 6 17.6 5.2 15.4Z" +
    "M16.6 6.3a.9.9 0 1 0 .01 0Z"; // 眼睛是挖空的
  const BIRD_WING = "M7.6 12.2C10.2 11 13.6 11.8 15 14.4C12.8 13.8 10.2 14.2 7.8 15.8C8.8 14.6 8.8 13.2 7.6 12.2Z";
  const BIRD_LEGS = "M10.2 19v2.2M12.8 18.8v2.3";
  // 分頁的小圖示：開著主題時在 <head> 最後面加一個藍鳥的 icon（瀏覽器用最後一個），X 之後加的東西排到它後面就再移到最後
  const BIRD_ICON =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#1DA1F2" fill-rule="evenodd" d="' +
        BIRD_BODY +
        '"/><path fill="#0E7CC1" d="' +
        BIRD_WING +
        '"/><path stroke="#0E7CC1" stroke-width="1.1" stroke-linecap="round" d="' +
        BIRD_LEGS +
        '"/></svg>',
    );
  root.style.setProperty("--xc-bird", 'url("' + BIRD_ICON + '")');
  let favicon = null;
  function setFavicon() {
    if (!look.classic) {
      if (favicon) favicon.remove();
      return;
    }
    if (!document.head) return;
    if (!favicon) {
      favicon = document.createElement("link");
      favicon.id = "xc-favicon";
      favicon.rel = "icon";
      favicon.type = "image/svg+xml";
      favicon.href = BIRD_ICON;
    }
    if (document.head.lastElementChild !== favicon) document.head.appendChild(favicon);
  }
  try {
    setLook({ classic: (localStorage.getItem(LOCAL_LOOK) || "").includes("classic") });
  } catch {}
  try {
    chrome.storage.local.get({ xClassic: false }, (r) => {
      if (chrome.runtime.lastError) return;
      setLook({ classic: !!r.xClassic });
      update();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.xClassic) return;
      setLook({ classic: !!changes.xClassic.newValue });
      update();
    });
  } catch {
    dead = true;
  }

  // 自己的 <style>：換過顏色的規則。規則寫在文字內容裡，不用 insertRule：
  // <style> 元素被移動或重新插入時瀏覽器會重建它的樣式表，insertRule 加的規則會全部不見。
  // 不需要排在 X 的樣式後面：選擇器多了 html.xc-classic、又有 !important，本來就比 X 的優先
  let blueSheet = null;
  const blueRules = [];
  // X 的樣式表 → 上次看到的規則數。X（react-native-web）會一直加新規則，而且是插在中間（照優先順序分組），
  // 不一定在最後面，所以規則數變了就整份重看一遍，用 doneSelectors 跳過已經處理過的
  const sheetSize = new WeakMap();
  const doneSelectors = new Set();
  function recolorSheets() {
    if (!document.head || !document.body) return;
    if (!blueSheet) {
      blueSheet = document.createElement("style");
      blueSheet.id = "xc-classic-colors";
    }
    if (!blueSheet.isConnected) document.head.appendChild(blueSheet);
    const dark = darkMode();
    const before = blueRules.length;
    for (const sheet of document.styleSheets) {
      if (sheet.ownerNode === blueSheet) continue;
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue; // 別的網域的樣式表讀不到
      }
      if (sheetSize.get(sheet) === rules.length) continue;
      sheetSize.set(sheet, rules.length);
      for (const r of rules) {
        if (!(r instanceof CSSStyleRule) || doneSelectors.has(r.selectorText)) continue;
        doneSelectors.add(r.selectorText);
        if (!r.style.cssText.includes("rgb")) continue;
        let decl = "";
        for (const prop of r.style) {
          const v = r.style.getPropertyValue(prop);
          const nv = mapColors(prop, v, dark);
          if (nv !== v) decl += prop + ":" + nv + " !important;";
        }
        if (!decl) continue;
        const sel = r.selectorText
          .split(",")
          .map((x) => "html.xc-classic " + x.trim())
          .join(",");
        blueRules.push(sel + "{" + decl + "}");
      }
    }
    if (blueRules.length !== before) blueSheet.textContent = blueRules.join("\n");
  }
  // 直接寫在元素上的顏色：改之前記下原本的值，關掉開關時改回去
  const inlineOrig = new Map(); // 元素 → Map(屬性 → 原本的值)
  function recolorInline() {
    const dark = darkMode();
    for (const el of document.querySelectorAll('body[style*="rgb"], body [style*="rgb"]')) {
      // 對話框（例如發文框）後面的遮罩：X 是黑色半透明（rgba(0, 0, 0, 0.5)，寫在元素上），換成深藍的話跟底下的頁面同色，
      // 背景不會變暗，對話框像浮在動態上；而且這裡比 X 晚一步（約 0.5 秒），畫面會先變暗再亮回來（2026-12-03 量到）。不換
      const next = el.nextElementSibling;
      if (next && next.getAttribute("aria-modal") === "true") continue;
      for (const prop of [...el.style]) {
        const v = el.style.getPropertyValue(prop);
        const nv = mapColors(prop, v, dark);
        if (nv === v) continue;
        let orig = inlineOrig.get(el);
        if (!orig) inlineOrig.set(el, (orig = new Map()));
        if (!orig.has(prop)) orig.set(prop, v);
        el.style.setProperty(prop, nv, el.style.getPropertyPriority(prop));
      }
    }
    for (const el of inlineOrig.keys()) if (!el.isConnected) inlineOrig.delete(el);
  }
  function restoreInline() {
    for (const [el, orig] of inlineOrig) {
      for (const [prop, v] of orig) el.style.setProperty(prop, v);
    }
    inlineOrig.clear();
  }
  function applyLook() {
    if (!look.classic) {
      if (inlineOrig.size) restoreInline();
      return;
    }
    recolorSheets();
    recolorInline();
    setFavicon();
  }

  // ---------- 中間那欄加寬：裡面還有一層 max-width 600px 的容器（class 是亂碼） ----------
  // 2026-12-02 量：primaryColumn 本身 max-width 600px，首頁往下第 2 層、個人頁第 4 層的 div 也是；只拿掉 primaryColumn 的話，清單還是 600px 置中。
  // 所以掃 primaryColumn 往下 5 層，computed max-width 是 600px 的加上 data-xc-wide（style.css 拿掉上限）。看過的元素記著，不重複算。
  const widthChecked = new WeakSet();
  function widenColumn() {
    if (!root.classList.contains("xc-wide")) return;
    const col = column();
    if (!col) return;
    const walk = (el, depth) => {
      for (const c of el.children) {
        if (!widthChecked.has(c)) {
          widthChecked.add(c);
          if (getComputedStyle(c).maxWidth === "600px") c.setAttribute("data-xc-wide", "");
        }
        if (depth < 5) walk(c, depth + 1);
      }
    };
    walk(col, 1);
  }

  // ---------- 主檢查 ----------
  let surface = null; // 目前所在的首頁分頁（"foryou"、"following"…），不在首頁是 null
  let lastSurface = null;
  function update() {
    if (dead) return;
    if (pvAnchor && !pvAnchor.isConnected) hidePreview(); // 小圖示被換掉了（換頁、重畫）：預覽一起關
    if (leaveAlgoPage()) return;
    const home = isHome();
    const surf = (surface = home ? currentTab() : null);
    setClass(root, "xc-home", home);
    setClass(root, "xc-explore", isExplore(pageUrl().pathname));
    if (noAlgo && home && surf === "foryou") toFollowing();
    setClass(root, "xc-wide", isWide());
    widenColumn();
    // 進入「追蹤中」（整頁載入、從別的分頁或頁面切過來）：拍一張「上次看過」的快照
    const inFollowing = surf === "following";
    if (inFollowing && lastSurface !== "following") enterFollowing();
    lastSurface = surf;
    // 停在「追蹤中」：記下最近還在看，這一次才不會因為一直沒有新貼文而被當成結束
    const now = Date.now();
    if (inFollowing && following && document.visibilityState === "visible" && now - following.lastAt > HEARTBEAT_MS) {
      following.lastAt = now;
      saveFollowingSoon();
    }
    // 文字顏色跟著 X 的「顯示」設定（預設／暗色／純黑）：直接借 <body> 的前景、背景色
    if (document.body) {
      const cs = getComputedStyle(document.body);
      if (root.style.getPropertyValue("--xc-fg") !== cs.color) root.style.setProperty("--xc-fg", cs.color);
      if (root.style.getPropertyValue("--xc-bg") !== cs.backgroundColor) root.style.setProperty("--xc-bg", cs.backgroundColor);
    }
    renderStory();
    let v = null;
    try {
      v = renderFeed();
    } catch (err) {
      console.error("[Doomn't] feed", err);
    }
    setClass(root, "xc-feed-on", !!v);
    let thread = false;
    try {
      thread = renderThread();
    } catch (err) {
      console.error("[Doomn't] thread", err);
    }
    sendBlock(feedBlock || thread);
    if (!thread) renderPostPage();
    hideMedia();
    applyCuts();
    applyLook();
    kMark();
    try {
      convertNative();
    } catch (err) {
      console.error("[Doomn't] s2t", err);
    }
  }

  // ---------- X 自己畫的貼文：簡體在本機轉成繁體（2026-12-09 使用者要的） ----------
  // 貼文頁最上面那則、通知等不是 Doomn't 的卡片：直接改 [data-testid="tweetText"] 裡的字（X 有給 lang）。
  // 每個文字節點記住原文和轉好的（nativeS2T）：X 重畫把字換回原文就再轉一次；「看得懂的語言」改了、不用轉了就換回原文。
  // 只換字，不加切換原文的按鈕（不在 X 的 React 畫面裡插東西）；詞跨過連結、表情符號的邊界時只照單字轉
  const nativeS2T = new WeakMap(); // 文字節點 → { orig, conv }
  const nativeText = new WeakMap(); // tweetText → 轉之前的全文（轉過以後 textContent 是繁體，判斷簡繁要用原文）
  function convertNative() {
    if (typeof window.doomntS2T !== "function") return;
    for (const el of document.querySelectorAll('[data-testid="tweetText"]')) {
      const done = el.dataset.xcS2t === "1";
      if (!done && !el.checkVisibility()) continue; // 藏起來的 X 原本的清單不用轉
      const text = (done && nativeText.get(el)) || el.textContent;
      const want = trTarget({ id: "native", text, lang: el.getAttribute("lang") || "" }) === "zh-TW";
      if (want && !done) nativeText.set(el, text);
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const rec = nativeS2T.get(n);
        if (want) {
          if (rec && n.nodeValue === rec.conv) continue;
          const orig = n.nodeValue;
          const conv = window.doomntS2T(orig);
          nativeS2T.set(n, { orig, conv });
          if (conv !== orig) n.nodeValue = conv;
        } else if (rec && n.nodeValue === rec.conv) {
          n.nodeValue = rec.orig;
          nativeS2T.delete(n);
        }
      }
      if (want) el.dataset.xcS2t = "1";
      else delete el.dataset.xcS2t;
    }
  }

  // ---------- 關掉演算法推薦（noAlgo） ----------
  // 首頁停在「為你推薦」：按一下「追蹤中」（跟使用者自己按一樣：click 監聽會先把 X 的清單藏起來等）。X 會記住選的分頁，之後打開首頁就是「追蹤中」
  function toFollowing() {
    const list = tabList();
    const tabs = list ? [...list.querySelectorAll('[role="tab"]')] : [];
    const f = tabs[1];
    if (f && pendingTab !== f) f.click();
  }
  // 趨勢的新聞故事頁、Global Trending：換成 Explore（只剩搜尋框）。用 replaceState，按上一頁不會又回到這裡
  function leaveAlgoPage() {
    if (!noAlgo) return false;
    const p = location.pathname;
    if (!/^\/i\/trending\/\d+/.test(p) && !GLOBAL_RE.test(p)) return false;
    history.replaceState({ key: Math.random().toString(36).slice(2, 8) }, "", "/explore");
    window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
    return true;
  }

  // X 的畫面一直在變：合併成每 150ms 最多檢查一次
  let pending = 0;
  function schedule() {
    if (pending) return;
    pending = setTimeout(() => {
      pending = 0;
      update();
    }, 150);
  }
  // 站內換頁到可能是清單的地方（例如從貼文按上一頁回到首頁）：X 先把它自己的清單畫出來，等 150ms 的話會先露出 X 的清單、
  // 再換成 Doomn't 的（2026-12-02 量：約 0.5 秒）。所以網址一變就先把 X 的清單藏起來（xc-feed-wait），
  // 等待中每次畫面更新前都檢查一次（requestAnimationFrame），清單一出來就換上
  // 比的是路徑加查詢字串：搜尋換關鍵字（例如點了卡片裡的 #標籤再按返回）路徑都是 /search，只看路徑的話
  // 舊關鍵字的卡片會多停約 0.17 秒（2026-12-02 量到）。
  // 只換了查詢字串（同一個路徑）就在這裡（MutationObserver，X 改畫面的同一個工作裡）馬上更新一次，不等下一格：
  // X 換頁時接著有一段 70～150ms 的長工作，下一格要等它跑完，這段時間畫面停在舊關鍵字的卡片（2026-12-02 量到）。
  // 換了路徑的不這樣做：那時 X 可能還沒換掉上一頁的畫面（例如個人頁也有分頁列，會被當成首頁的），照樣等下一格
  let moPath = location.pathname + location.search;
  let rafPending = 0;
  function startWait() {
    root.classList.add("xc-feed-wait");
    waitPath = location.pathname;
    waitSince = Date.now();
  }
  function urgent() {
    if (leaveAlgoPage()) return false;
    const p = location.pathname + location.search;
    if (p !== moPath) {
      const samePath = moPath.split("?")[0] === location.pathname;
      moPath = p;
      if (maybeFeedPath(location.pathname)) {
        startWait();
        if (samePath) {
          clearTimeout(pending);
          pending = 0;
          update();
        }
      }
    }
    return root.classList.contains("xc-feed-wait");
  }
  // 首頁換分頁（為你推薦、追蹤中、主題）：網址不變，X 一樣先畫它自己的清單（2026-12-02 量：0.3～0.7 秒），按下去就先藏
  document.addEventListener(
    "click",
    (e) => {
      // Doomn't 打開的貼文頁（見 goTo）：X 的返回改成瀏覽器的上一頁，回到原本的清單
      if (goToHref && location.href === goToHref && e.button === 0 && e.target.closest && e.target.closest('[data-testid="app-bar-back"]')) {
        e.preventDefault();
        e.stopPropagation();
        history.back();
        return;
      }
      const tab = e.target.closest && e.target.closest('[role="tab"]');
      if (tab && isHome() && tab.getAttribute("aria-selected") !== "true" && tabList() && tabList().contains(tab)) {
        startWait();
        pendingTab = tab;
        scheduleNow();
        return;
      }
      // Global Trending 的分類卡、主題按鈕（X 的清單外面的按鈕）：網址不變、X 先畫它自己的新清單（量到 0.7 秒），按下去就先藏
      const btn = e.target.closest && e.target.closest('button, [role="button"]');
      const col = column();
      const sec = timelineSection();
      if (btn && GLOBAL_RE.test(location.pathname) && col && col.contains(btn) && !(sec && sec.contains(btn)) && !(feedEl && feedEl.contains(btn))) {
        startWait();
        pendingGlobal = Date.now();
        pendingGlobalSec = sec;
        scheduleNow();
      }
    },
    true,
  );
  function scheduleNow() {
    if (rafPending) return;
    rafPending = requestAnimationFrame(() => {
      rafPending = 0;
      clearTimeout(pending);
      pending = 0;
      update();
    });
  }
  new MutationObserver((records) => {
    try {
      hideMediaNow(records);
    } catch (err) {
      console.error("[Doomn't] hideMediaNow", err);
    }
    // 貼文頁的樹狀回覆：X 畫出格子的同一個工作裡就標好貼文本身、藏起其他格子，X 原本的回覆不會先閃出來
    try {
      tSync();
    } catch (err) {
      console.error("[Doomn't] thread", err);
    }
    if (urgent()) scheduleNow();
    else schedule();
  }).observe(document, { childList: true, subtree: true });
  // 站內換頁（網址變了）、點分頁（aria-selected 變了不會有 childList 變動）、回到前景、視窗大小改變
  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      schedule();
    }
    if (surface || look.classic || shownKey) schedule(); // 心跳、分頁切換的保險；舊 Twitter 主題：滑鼠移過時 X 會改元素上的顏色
  }, 1000);
  document.addEventListener("click", schedule, true);
  document.addEventListener("visibilitychange", schedule);
  window.addEventListener("resize", schedule);
  // ---------- X 的鍵盤快速鍵用在 Doomn't 的卡片上（2026-12-10 使用者要的） ----------
  // X 的 j／k／Enter、l／r／t／b／s／u／x／o、. 都是對「X 自己清單裡選中的貼文」做的，清單藏起來就沒反應，所以這裡自己接。
  // h 是 Doomn't 自己加的：上一頁（使用者 2026-12-10 要的；X 沒有單獨用 h）。
  // 其他鍵（n、/、?、g 開頭的換頁）不碰，X 照常處理。Vimium 開著時要先按 i（insert mode），不然按鍵到不了頁面。
  // - j／k：選下一則／上一則（data-xc-sel，外框），捲到分頁列下面。貼文頁：上層貼文、貼文本身、回覆排成一列。
  // - 卡片沒有按讚等按鈕：l 等先打開那則貼文，等 X 畫出「那一則」（編號要對）再按 X 自己的按鈕（kRun）。
  //   從卡片按 l／b 時已經按過讚／存過就不動（不會變成收回）；已經在那則貼文上就跟 X 一樣是切換。
  //   t、s、u、x 只打開 X 的選單或視窗，最後一步使用者自己按。
  // - 只在沒有游標在輸入框、沒有視窗或選單開著、沒有按 Cmd／Ctrl／Alt 時動作；g、a 之後 1 秒內的下一個鍵留給 X（g l 是「喜歡的內容」）。
  const K_TOP = 65; // 分頁列的高度加一點
  const K_WAIT_MS = 10000; // 等 X 畫出貼文最多這麼久
  const kSel = new Map(); // 哪裡（kPlace）→ 選中的貼文 ID
  const kPlace = () => focalId() || shownKey || "";
  const kFocal = () => {
    const id = focalId();
    return (id && [...document.querySelectorAll('article[data-testid="tweet"]')].find((a) => postId(a) === id && a.checkVisibility())) || null;
  };
  function kItems() {
    const cards = (sel) => [...document.querySelectorAll(sel)].filter((c) => c.checkVisibility()).map((c) => ({ id: c.dataset.id, el: c, card: true }));
    if (focalId()) {
      if (!tShown) return [];
      const f = kFocal();
      return [...cards("#xc-tanc .xc-post"), ...(f ? [{ id: focalId(), el: f, card: false }] : []), ...cards("#xc-treplies .xc-post")];
    }
    return shownKey ? cards("#xc-feed > .xc-post") : [];
  }
  // 選中的那一則：貼文頁還沒選過就是貼文本身
  function kCurrent(items) {
    const id = kSel.get(kPlace());
    return items.find((it) => it.id === id) || (id ? null : items.find((it) => !it.card)) || null;
  }
  // 外框：卡片會重畫、X 的貼文會換掉，每次 update 都重標
  function kMark() {
    const id = kSel.get(kPlace());
    const cur = id ? kItems().find((it) => it.id === id) : null;
    for (const e of document.querySelectorAll("[data-xc-sel]")) if (!cur || e !== cur.el) e.removeAttribute("data-xc-sel");
    if (cur && !cur.el.hasAttribute("data-xc-sel")) cur.el.setAttribute("data-xc-sel", "");
  }
  function kScroll(y) {
    userScrolled = Date.now(); // 從貼文回來還在捲回原位的話，停
    restoreTo = null;
    window.scrollTo({ top: Math.max(0, y), behavior: "instant" });
  }
  function kMove(items, dir) {
    const top = (it) => it.el.getBoundingClientRect().top;
    const cur = kCurrent(items);
    const r = cur && cur.el.getBoundingClientRect();
    let next;
    if (cur && r.bottom > 0 && r.top < window.innerHeight) next = items[items.indexOf(cur) + dir];
    else next = dir > 0 ? items.find((it) => top(it) >= K_TOP - 5) || items[items.length - 1] : items.filter((it) => top(it) < K_TOP - 5).pop() || items[0];
    // 到頭了：往上捲到最上面、往下捲到最下面（上一頁／下一頁按鈕）
    if (!next) return kScroll(dir > 0 ? document.documentElement.scrollHeight : 0);
    kSel.set(kPlace(), next.id);
    const a = document.activeElement;
    if (a && a !== document.body) a.blur(); // 焦點還在別的連結、按鈕上的話，Enter 會按到它
    kMark();
    kScroll(window.scrollY + top(next) - K_TOP);
  }
  // X 自己的按鈕：art 是貼文頁的貼文本身，same 是使用者本來就在這則上。回傳要按的、"done"（不用按）或 null（還沒畫出來）
  function kButton(art, key, same) {
    const bar = own(art, '[role="group"]').find((g) => g.querySelector('[data-testid="reply"]'));
    if (key === "o") return own(art, 'a[href*="/photo/1"]')[0] || null;
    if (key === "u" || key === "x") return own(art, '[data-testid="caret"]')[0] || null;
    if (!bar) return null;
    const one = (id) => bar.querySelector('[data-testid="' + id + '"]');
    if (key === "l" || key === "b") {
      const [on, off] = key === "l" ? ["like", "unlike"] : ["bookmark", "removeBookmark"];
      return one(on) || (one(off) ? (same ? one(off) : "done") : null);
    }
    if (key === "t") return one("retweet") || one("unretweet");
    if (key === "r") return one("reply");
    // 分享：這一排最後一顆，X 沒給 data-testid
    const last = [...bar.querySelectorAll("button")].pop();
    return last && !last.dataset.testid ? last : null;
  }
  let kJob = null; // 等著按的：{ id, key, same, until, timer }
  function kCancel() {
    if (kJob) clearInterval(kJob.timer);
    kJob = null;
  }
  function kRun() {
    const j = kJob;
    if (!j) return;
    if (Date.now() > j.until || focalId() !== j.id) return kCancel(); // 太久，或已經換到別的地方
    const art = kFocal();
    const b = art && kButton(art, j.key, j.same);
    if (!b) return;
    kCancel();
    if (b !== "done") b.click();
  }
  function kAct(it, key) {
    kCancel();
    if (it.card) openHref(it.el.getAttribute("href"));
    kJob = { id: it.id, key, same: !it.card, until: Date.now() + K_WAIT_MS, timer: setInterval(kRun, 100) };
    if (!it.card) kRun();
  }
  // 使用者自己按了別的地方：不要再替他按
  window.addEventListener("mousedown", kCancel, true);
  // ---------- 快速鍵清單：按 ?（取代 X 自己的 ?，那張沒有 h） ----------
  let kHelp = null;
  let kHelpFocus = null;
  function kHelpClose() {
    if (!kHelp) return;
    kHelp.remove();
    kHelp = null;
    if (kHelpFocus && kHelpFocus.isConnected && kHelpFocus !== document.body) kHelpFocus.focus({ preventScroll: true });
    kHelpFocus = null;
  }
  function kHelpOpen() {
    const box = el("div", "xc-keys");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", doomntI18n.t("xKeysTitle"));
    box.tabIndex = -1;
    const list = doomntI18n.xKeyList();
    box.append(el("h2", "", doomntI18n.t("xKeysTitle")), list, el("p", "", doomntI18n.t("xKeysVimium")));
    kHelp = el("div", "xc-own");
    kHelp.id = "xc-keys";
    kHelp.appendChild(box);
    kHelp.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.target === kHelp) kHelpClose();
    });
    kHelpFocus = document.activeElement;
    document.body.appendChild(kHelp);
    box.focus({ preventScroll: true });
  }
  const K_TYPING = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]';
  let kPrefix = 0;
  window.addEventListener(
    "keydown",
    (e) => {
      if (dead || !e.isTrusted || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.shiftKey && e.key !== "?") return;
      const tgt = e.composedPath()[0];
      if (tgt && tgt.closest && tgt.closest(K_TYPING)) return;
      const key = e.key;
      // 快速鍵清單：開著時 ? 或 Esc 關掉；捲動的鍵留著捲清單；其他鍵關掉清單、照常動作
      if (kHelp) {
        if (/^(Arrow(Up|Down)|Page(Up|Down)|Home|End| |Shift|Tab)$/.test(key)) return;
        kHelpClose();
        if (key === "?" || key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
      }
      const photo = /\/(photo|video)\/\d+/.test(location.pathname); // X 的圖片檢視也是 aria-modal，h 可以關掉它
      if (document.querySelector('[role="menu"]') || (document.querySelector('[aria-modal="true"]') && !(photo && key === "h"))) return;
      const afterPrefix = Date.now() - kPrefix < 1000;
      kPrefix = !afterPrefix && (key === "g" || key === "a") ? Date.now() : 0;
      if (key === "?") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) kHelpOpen();
        return;
      }
      if (afterPrefix || kPrefix || !/^([hjkolrtbsux.]|Enter)$/.test(key)) return;
      // h：上一頁（X 的每一頁都可以）。首頁不動，才不會離開 X；新分頁直接開的沒有上一頁，就回首頁
      if (key === "h") {
        if (isHome()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        kCancel();
        if (history.length > 1) history.back();
        else goTo("/home");
        return;
      }
      const items = kItems();
      if (!items.length) return; // 不是 Doomn't 畫的頁面（通知等）：照 X 原本的
      const cur = kCurrent(items);
      const take = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      if (key === "j" || key === "k") {
        take();
        kMove(items, key === "j" ? 1 : -1);
        return;
      }
      if (key === ".") {
        const b = shownKey && (document.querySelector('#xc-pager [data-go="0"]:not(:disabled)') || document.querySelector("#xc-feed > .xc-feed-msg:first-child button"));
        if (!b || e.repeat) return;
        take();
        b.click();
        return;
      }
      if (!cur) return;
      if (key === "Enter") {
        // 焦點在別的連結、按鈕上（用 Tab 移過去的）：Enter 是按它
        const a = document.activeElement;
        if (!cur.card || (a && a !== document.body && a !== document.documentElement)) return;
        take();
        if (!e.repeat) openHref(cur.el.getAttribute("href"));
        return;
      }
      take();
      if (!e.repeat) kAct(cur, key);
    },
    true,
  );

  doomntI18n.onChange(() => {
    kHelpClose();
    feedSig = "";
    update();
  });
  update();
})();
