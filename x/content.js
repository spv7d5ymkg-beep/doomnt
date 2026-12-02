// X（x.com）：
// 1. 演算法貼文額度：「為你推薦」（預設 100 則）、每個 X 策劃的主題時間軸（各 50 則）、趨勢和新聞故事底下的貼文（合計 50 則）
//    各自計算；載入滿額度後 COOLDOWN_MS 內那裡不再顯示新的貼文（已經載入的照常顯示）。上限可以在工具列小視窗用滑桿調整。
// 2. 「追蹤中」紅線：上次看過的貼文上方畫一條紅線，紅線以下藏起來，顯示「你已經看完了」。
// 3. Explore：只留搜尋框，下面收在「顯示趨勢」後面；展開後趨勢只留標題、最多 TREND_HEADLINES 個。右側欄的新聞和趨勢也一樣收起來。
// 4. 新聞故事：每 NEWS_WINDOW_MS 最多打開 NEWS_STORY_CAP 則；故事底下的貼文收在「顯示貼文」後面，看到的算進共用額度。
// 詳細的 DOM 觀察記錄在 docs/x-notes.md。
//
// 選擇器原則：X 的 class 都是亂碼，只用 data-testid、role、aria-selected、href，不比對畫面上的文字（介面可能是中文）。
//   - 時間軸：[data-testid="primaryColumn"] section（/home 只有這一個 section）
//       section > div（時間軸容器）> div（position: relative、min-height 是全部貼文的高度）> [data-testid="cellInnerDiv"]（每一則，absolute + translateY）
//   - 分頁：primaryColumn 裡第一個有 [role="tab"] 的 [role="tablist"]；第 0 個是為你推薦、第 1 個是追蹤中，後面可能是釘選的列表。
//     分頁是 div，不是連結（沒有 href），切換分頁網址都是 /home，只能看 aria-selected。
//   - 貼文 ID：貼文自己的 <time> 外面那個 /status/<id> 連結。引用的貼文的 <time> 不在連結裡（在 div[role="link"] 裡），
//     所以只認「在 /status/ 連結裡、而且不在 div[role="link"] 裡」的 <time>。
//   - 推廣貼文沒有自己的 <time> 永久連結、推薦追蹤是 UserCell 沒有 article，兩種都拿不到 ID，自然不會被算進去。
//   - 趨勢的貼文頁是搜尋頁：/search?q=…&src=trend_click（切到「最新」等分頁時 src 會保留）；自己打字搜尋的 src 不一樣，不算。
//   - 新聞故事頁：/i/trending/<id>。容器的子元素依序是：上方工具列、摘要、nav（熱門／最新分頁）、貼文清單。
//   - Explore 的新聞和趨勢都是 [data-testid="trend"]（div role="link"，沒有 href）：趨勢有「⋯」（[data-testid="caret"]），新聞沒有。
(function () {
  const { t } = doomntI18n; // 介面語言（common/i18n.js）

  // ---------- 可調整的數值 ----------
  // 每一輪最多幾則的預設值（工具列小視窗的滑桿可以改，存在 chrome.storage.local 的 xLimits，範圍 LIMIT_MIN～LIMIT_MAX）
  const FORYOU_BUDGET = 100; // 為你推薦
  const TOPIC_BUDGET = 50; // 每一個釘選的 X 主題時間軸（各自計算）
  const NEWS_BUDGET = 50; // 趨勢的貼文和新聞故事底下的貼文（合計）
  const LIMIT_MIN = 10;
  const LIMIT_MAX = 200;
  const COOLDOWN_MS = 2 * 60 * 60 * 1000; // 用完後鎖多久（從算到最後一則的那一刻開始）
  const IDLE_RESET_MS = 2 * 60 * 60 * 1000; // 這麼久沒看演算法貼文，額度重新開始（早上沒用完的不會留到晚上）
  const NEWS_STORY_CAP = 10; // 每個時段最多打開幾則新聞故事
  const NEWS_WINDOW_MS = 2 * 60 * 60 * 1000; // 時段長度：從打開第一則開始算
  const TREND_HEADLINES = 10; // Explore 展開後最多顯示幾個趨勢
  const PAGE_SIZE = 50; // 貼文清單每頁幾則的預設值（工具列小視窗的滑桿可以改，存在 xPageSize，範圍 PAGE_MIN～PAGE_MAX）
  const PAGE_MIN = 10;
  const PAGE_MAX = 100;
  const VISIBLE_RATIO = 0.5; // 「追蹤中」：貼文至少這個比例在畫面裡才算看過（紅線用；共用額度是載入就算）
  const DWELL_MS = 1000; // 而且要停留這麼久
  const SEEN_ID_CAP = 500; // 「追蹤中」最多記住幾則看過的貼文
  const COUNTED_ID_CAP = 300; // 每一份額度最多記住幾則算過的貼文（保險用；上限最大 LIMIT_MAX，一輪不會超過）
  const VISIT_GAP_MS = 30 * 60 * 1000; // 「追蹤中」隔這麼久沒看才算新的一次（重新整理、點進貼文再回來都還是同一次）
  const HEARTBEAT_MS = 30 * 1000; // 停在算額度的地方時多久記一次「最近還在看」

  const root = document.documentElement;
  // 一開始就加：等第一次檢查才加的話，右欄會先閃一下（判斷同 isWide）
  if (!/^\/(messages|i\/chat)(\/|$)/.test(location.pathname)) root.classList.add("xc-wide");
  const setClass = (el, name, on) => {
    if (el.classList.contains(name) !== on) el.classList.toggle(name, on);
  };
  const setText = (el, s) => {
    if (el.textContent !== s) el.textContent = s;
  };

  let dead = false; // 擴充功能重新載入後，舊分頁裡的這份腳本不能再用 chrome.*
  function store(obj) {
    if (dead) return;
    try {
      chrome.storage.local.set(obj);
    } catch {
      dead = true;
    }
  }

  // ---------- 額度狀態（chrome.storage.local 的 xBudgets，所有分頁共用） ----------
  //   xBudgets = { foryou: {…}, "topic:<圖示代碼>": {…}（每個釘選主題，見 topicKey）, …, news: {…}（趨勢和新聞貼文） }
  //   每一份 = { count: 這一輪算了幾則, ids: [這一輪算過的貼文 ID（依順序）], lockedUntil, lastAt: 最近一次在看的時間 }
  // ID 只記這一輪的：同一輪裡重複出現不重算；上一輪算過的，下一輪再出現就照算。
  // （原本跨輪保留，結果主題的動態更新慢、同樣的貼文一直回來，每一輪都能免費多看很多：2026-11-28 Stocks 顯示了 75 則才截斷）
  // 主題分頁用它的圖示分辨（見 topicKey），調整釘選順序、換介面語言都還是同一份。
  // 舊版只有一份 xBudget（大家共用）：第一次讀到時搬成 foryou。
  // 另外把各份的 lockedUntil 記在 x.com 自己的 localStorage：chrome.storage 是非同步的，
  // 等它回來之前時間軸可能已經畫出來了，所以一開始先照這份上鎖（跟 common/gray.js 同一個做法）
  const LOCAL_LOCK = "doomntXLocks";
  let budgets = null; // null = 還沒讀到
  let budget = null; // 目前所在的地方用的那一份（update() 一開始設定，見 useBudget）
  let budgetKey = null;
  // 工具列小視窗的「貼文額度」開關（chrome.storage.local 的 xLimitsOn，預設開）。
  // 關掉時：哪裡都不用額度（budget 一律是 null）→ 不計數、不鎖、不截斷、不顯示計數器和看過的貼文；新聞故事也不限則數、貼文不收起來。
  // 已經記下的數字留著，重新打開時照原本的規則接著算（冷卻結束、或 2 小時沒看就是新的一輪）。
  // 另外記在 localStorage（doomntXNoLimits），整頁載入時才不會照舊的鎖先把時間軸蓋住
  const LOCAL_NO_LIMITS = "doomntXNoLimits";
  let limitsOn = true;
  try {
    limitsOn = localStorage.getItem(LOCAL_NO_LIMITS) !== "1";
  } catch {}
  if (!limitsOn) root.classList.add("xc-nolimit");
  function setLimitsOn(on) {
    limitsOn = on;
    try {
      if (on) localStorage.removeItem(LOCAL_NO_LIMITS);
      else localStorage.setItem(LOCAL_NO_LIMITS, "1");
    } catch {}
    setClass(root, "xc-nolimit", !on);
    if (!on) root.classList.remove("xc-news-full");
  }
  let limits = { foryou: FORYOU_BUDGET, topic: TOPIC_BUDGET, news: NEWS_BUDGET };
  function normLimits(l) {
    l = l && typeof l === "object" ? l : {};
    const n = (v, d) => Math.min(LIMIT_MAX, Math.max(LIMIT_MIN, Math.round(+v) || d));
    return { foryou: n(l.foryou, FORYOU_BUDGET), topic: n(l.topic, TOPIC_BUDGET), news: n(l.news, NEWS_BUDGET) };
  }
  // 每一份額度的上限
  const capOf = (key) => (key === "foryou" ? limits.foryou : key === "news" ? limits.news : limits.topic);
  const cap = () => capOf(budgetKey);
  // 地方 → 用哪一份額度
  function keyOfSurface(surf) {
    if (surf === "foryou") return "foryou";
    if (surf === "curated") return sourceKey(surf);
    if (surf === "trend" || surf === "story") return "news";
    return null;
  }
  // 副本的來源（sourceKey 的結果）→ 哪一份額度
  const keyOfSource = (src) => (!src || src === "foryou" ? "foryou" : /^(trend|story):/.test(src) ? "news" : src);
  function useBudget(key) {
    budgetKey = key;
    if (!budgets || !key || !limitsOn) {
      budget = null;
      return;
    }
    budgets[key] = normBudget(budgets[key], Date.now());
    budget = budgets[key];
  }
  const fresh = () => ({ count: 0, ids: [], lockedUntil: 0, lastAt: 0 });
  function normBudget(b, now) {
    b = b && typeof b === "object" ? b : fresh();
    b = {
      count: +b.count || 0,
      ids: Array.isArray(b.ids) ? b.ids : [],
      lockedUntil: +b.lockedUntil || 0,
      lastAt: +b.lastAt || 0,
    };
    // 冷卻結束，或是很久沒看：新的一輪
    if (b.lockedUntil ? now >= b.lockedUntil : b.lastAt && now - b.lastAt > IDLE_RESET_MS) return fresh();
    // 舊版跨輪保留的 ID：只留這一輪的（最後 count 個）
    if (b.ids.length > b.count) b.ids = b.count ? b.ids.slice(-b.count) : [];
    return b;
  }
  const locked = () => !!budget && budget.lockedUntil > Date.now();
  function saveBudget() {
    if (!budgets) return;
    if (budgetKey && budget) budgets[budgetKey] = budget;
    store({ xBudgets: budgets });
    try {
      const locks = {};
      for (const k in budgets) if (budgets[k].lockedUntil) locks[k] = budgets[k].lockedUntil;
      localStorage.setItem(LOCAL_LOCK, JSON.stringify(locks));
    } catch {}
  }
  // 整頁載入時：首頁預設通常是「為你推薦」，它在冷卻中就先上鎖
  try {
    localStorage.removeItem("doomntXLockedUntil"); // 舊版的鍵
  } catch {}

  // ---------- 「追蹤中」看過的貼文（chrome.storage.local 的 xFollowing） ----------
  //   xFollowing = { seen: [[ID, 第一次看到的時間], …]（舊到新，最多 SEEN_ID_CAP 則）, visitStart, lastAt }
  // 用 ID 的集合，不用「最大的 ID」：轉推帶的是原貼文比較舊的 ID，ID 大小不等於時間順序。
  // 「上次看過」= 第一次看到的時間早於這一次開始的時間（visitStart）。
  // 這樣重新整理、點進貼文再回來時紅線不會跳到剛剛才看過的貼文上；隔 VISIT_GAP_MS 沒看才算新的一次。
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
      if (following && followingDirty) {
        followingDirty = false;
        store({ xFollowing: following });
      }
    }, 2000);
  }

  // ---------- 新聞故事的上限（chrome.storage.local 的 xNews，所有分頁共用） ----------
  //   xNews = { windowStart: 這個時段打開第一則的時間, ids: [這個時段打開過的故事 ID] }
  // 同一則在同一個時段裡只算一次（重新整理、回上一頁再進來都不扣）。時段結束（windowStart + NEWS_WINDOW_MS）就重新開始。
  // 用完時另外記在 localStorage（doomntXNewsFull = 重新開放的時間），整頁載入故事頁時一開始就先蓋住
  const LOCAL_NEWS_FULL = "doomntXNewsFull";
  let news = null;
  function normNews(n, now) {
    n = n && typeof n === "object" ? n : {};
    n = { windowStart: +n.windowStart || 0, ids: Array.isArray(n.ids) ? n.ids : [] };
    if (n.windowStart && now - n.windowStart >= NEWS_WINDOW_MS) return { windowStart: 0, ids: [] };
    return n;
  }
  const newsResetAt = () => (news && news.windowStart ? news.windowStart + NEWS_WINDOW_MS : 0);
  const newsLeft = () => (news && limitsOn ? Math.max(0, NEWS_STORY_CAP - news.ids.length) : NEWS_STORY_CAP);
  function saveNews() {
    store({ xNews: news });
    try {
      if (newsLeft() === 0) localStorage.setItem(LOCAL_NEWS_FULL, String(newsResetAt()));
      else localStorage.removeItem(LOCAL_NEWS_FULL);
    } catch {}
  }
  // 打開一則故事：還有額度（或這個時段已經打開過）就讓它看，回傳 true
  function openStory(id) {
    if (!news || !limitsOn) return true; // 還沒讀到設定：先讓 update() 等一下（見 renderStory）；額度關掉：不限
    news = normNews(news, Date.now());
    if (news.ids.includes(id)) return true;
    if (news.ids.length >= NEWS_STORY_CAP) return false;
    if (!news.windowStart) news.windowStart = Date.now();
    news.ids.push(id);
    saveNews();
    return true;
  }
  try {
    if (limitsOn && +localStorage.getItem(LOCAL_NEWS_FULL) > Date.now()) root.classList.add("xc-news-full");
  } catch {}

  // ---------- 讀取設定，並跟著其他分頁的變動 ----------
  try {
    chrome.storage.local.get({ xBudgets: null, xBudget: null, xLimits: null, xLimitsOn: true, xFollowing: null, xNews: null, xRead: null, xPageSize: PAGE_SIZE }, (r) => {
      if (chrome.runtime.lastError) return;
      pageSize = normPageSize(r.xPageSize);
      setLimitsOn(r.xLimitsOn !== false);
      readPosts = normRead(r.xRead);
      limits = normLimits(r.xLimits);
      budgets = r.xBudgets && typeof r.xBudgets === "object" ? r.xBudgets : {};
      if (!r.xBudgets && r.xBudget) budgets.foryou = r.xBudget; // 舊版的單一額度搬成為你推薦
      for (const k in budgets) {
        if (/^tab\d+$/.test(k)) delete budgets[k]; // 2.51.0 用分頁位置分的主題額度：作廢
        else budgets[k] = normBudget(budgets[k], Date.now());
      }
      useBudget(keyOfSurface(currentSurface()));
      following = normFollowing(r.xFollowing);
      news = normNews(r.xNews, Date.now());
      saveBudget(); // 同步 localStorage，順便把過期的狀態寫回去
      saveNews();
      if (surface === "following") enterFollowing();
      update();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.xBudgets && changes.xBudgets.newValue) {
        budgets = changes.xBudgets.newValue;
        useBudget(budgetKey);
        update();
      }
      if (changes.xLimits) {
        limits = normLimits(changes.xLimits.newValue);
        update();
      }
      if (changes.xPageSize) {
        pageSize = normPageSize(changes.xPageSize.newValue);
        feedSig = "";
        update();
      }
      if (changes.xLimitsOn) {
        setLimitsOn(changes.xLimitsOn.newValue !== false);
        useBudget(budgetKey);
        update();
      }
      if (changes.xNews) {
        news = normNews(changes.xNews.newValue, Date.now());
        update();
      }
      if (changes.xRead && !readDirty) {
        readPosts = normRead(changes.xRead.newValue);
        feedSig = "";
        update();
      }
      if (changes.xFollowing && !followingDirty) following = normFollowing(changes.xFollowing.newValue);
    });
  } catch {
    dead = true;
  }

  // ---------- 找到頁面上的東西 ----------
  // 對話框（發文 /compose/post、看圖 /status/…/photo/1 等）開著時網址會變，但底下原本的頁面還在：
  // 這時沿用開對話框之前的網址，不然首頁的封鎖規則會失效，被蓋住的貼文就從對話框後面露出來（2026-11-27 量到）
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
  const isExplore = () => /^\/explore(\/|$)/.test(pageUrl().pathname);
  const storyId = () => (pageUrl().pathname.match(/^\/i\/trending\/(\d+)/) || [])[1] || null;
  const isTrendFeed = () => {
    const u = pageUrl();
    return u.pathname === "/search" && u.searchParams.get("src") === "trend_click";
  };
  // 目前在哪裡：
  //   "foryou"（首頁為你推薦）、"curated"（首頁 X 策劃的主題時間軸）、"following"、"list"（首頁釘選的自己的列表）、
  //   "trend"（趨勢的貼文）、"story"（新聞故事頁）、"explore"，其他頁面是 null。
  // 首頁的分頁要等分頁列畫出來才知道；還不知道時當成「為你推薦」（整頁載入時預設通常是它，封鎖時才不會先閃出貼文）
  function currentSurface() {
    if (isHome()) {
      const tab = currentTab();
      return tab === "following" ? "following" : tab === "list" ? "list" : tab === "curated" ? "curated" : "foryou";
    }
    if (isTrendFeed()) return "trend";
    if (storyId()) return "story";
    if (isExplore()) return "explore";
    return null;
  }
  // 算額度的地方（故事頁要按了「顯示貼文」才算，見 dwelled）
  const BUDGET_SURFACES = new Set(["foryou", "curated", "trend", "story"]);
  const column = () => document.querySelector('[data-testid="primaryColumn"]');
  function timelineSection() {
    const col = column();
    return col && col.querySelector("section");
  }
  // 首頁目前選的分頁："foryou"、"following"、"curated"／"list"（第 2 個以後的釘選分頁，見 homeTabKind），找不到分頁列就是 null
  function tabList() {
    const col = column();
    return col && [...col.querySelectorAll('[role="tablist"]')].find((l) => l.querySelector('[role="tab"]'));
  }
  function currentTab() {
    const list = tabList();
    if (!list) return null;
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const i = tabs.findIndex((el) => el.getAttribute("aria-selected") === "true");
    return i === 0 ? "foryou" : i === 1 ? "following" : i > 1 ? homeTabKind(tabs[i]) : null;
  }
  // 主題分頁的識別碼：被選取時名稱前的圖示（svg 的路徑資料）算出來的代碼。
  // 分頁本身沒有任何 ID；位置會因為調整釘選順序而變、名稱會跟著介面語言變，只有圖示跟著主題走
  // （2026-11-28 量：Politics、Stocks、Business、AI、News 五個主題的圖示都不一樣）。
  // 兩個主題剛好用同一個圖示的話會共用一份額度（只會更嚴格）。
  function topicKey(tabEl) {
    const svg = tabEl && tabEl.querySelector("svg");
    if (!svg) return null;
    let h = 0;
    for (const path of svg.querySelectorAll("path")) {
      for (const ch of path.getAttribute("d") || "") h = (h * 31 + ch.charCodeAt(0)) | 0;
    }
    return "topic:" + (h >>> 0).toString(36);
  }
  // 目前所在的地方，給副本記來源、分額度用：為你推薦、哪個主題、哪個趨勢、哪則新聞
  function sourceKey(surf) {
    if (surf === "foryou") return "foryou";
    if (surf === "curated") {
      const list = tabList();
      const sel = list && [...list.querySelectorAll('[role="tab"]')].find((el) => el.getAttribute("aria-selected") === "true");
      return topicKey(sel) || "topic:?";
    }
    if (surf === "trend") return "trend:" + (pageUrl().searchParams.get("q") || "");
    if (surf === "story") return "story:" + storyId();
    return "";
  }
  // 首頁釘選的分頁是 X 策劃的主題時間軸（算額度）還是自己的列表（不算）。
  // 2026-11-27 量過（釘了主題「Politics」和列表「Official NVIDIA」）：分頁本身、時間軸內容、初始資料、history.state、
  // localStorage、React 屬性都一樣；唯一的差別是主題分頁被選取時名稱前面會出現一個圖示（<svg>），列表沒有
  // （為你推薦、追蹤中被選取時也沒有）。所以：選取中的釘選分頁有 svg = 主題。只看到各一個樣本：如果有主題沒有圖示，會被當成列表。
  // 列表自己的頁面（/i/lists/<id>）本來就不算額度。
  function homeTabKind(tabEl) {
    return tabEl.querySelector("svg") ? "curated" : "list";
  }

  // 清單裡的格子，依畫面上的位置（translateY）由上往下排。
  // 不能直接用 DOM 順序：X 在最上面插入新格子（例如「顯示 N 則貼文」）時會放在 DOM 的最後面，只靠 translateY 排到最上面（2026-11-28 量到）
  function cellTop(cell) {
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

  // ---------- 「追蹤中」看到一則貼文：Doomn't 自己的卡片至少一半在畫面裡、停留 1 秒（紅線用） ----------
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
  // 「追蹤中」的卡片才需要看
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

  // ---------- 這一輪看過的貼文（chrome.storage.local 的 xRead） ----------
  //   xRead = { posts: [貼文（格式同 tweetToPost）+ src: 來源（foryou、topic:…、trend:…、story:…）] }
  // 算額度的地方，算過的貼文都存一份：重新整理、隔天再打開時，這一輪看過的照樣列在清單上（X 每次給的都是新的一批）。
  // 新的一輪開始（算第 1 則時）就清掉那一份額度的。同一則在不同來源各存一份（只看 ID 會把其中一邊弄丟）。
  let readPosts = [];
  let readDirty = false;
  let readTimer = 0;
  const srcOf = (p) => p.src || "foryou";
  // 舊版（2.49～2.56）的副本格式也讀得懂：photos 是網址陣列、video 是封面網址、card 是連結卡片
  function normPost(p) {
    if (!p || !p.id) return null;
    const count = (x) => (Array.isArray(x) ? x.length : +x || 0);
    const q = p.quote;
    return {
      id: String(p.id),
      handle: p.handle || "",
      name: p.name || p.handle || "",
      avatar: p.avatar || "",
      time: p.time || "",
      social: p.social || "",
      text: p.text || "",
      photos: count(p.photos),
      video: !!p.video,
      link: !!(p.link || (p.card && (p.card.img || p.card.title || p.card.href))),
      poll: !!p.poll,
      quote: q ? { name: q.name || "", handle: q.handle || "", text: q.text || "", photos: q.photo ? 1 : count(q.photos), video: !!q.video, link: !!q.link } : null,
      counts: p.counts && typeof p.counts === "object" ? p.counts : null,
      liked: !!p.liked,
      reposted: !!p.reposted,
      bookmarked: !!p.bookmarked,
      src: p.src,
    };
  }
  function normRead(r) {
    const out = [];
    const seen = new Set();
    for (const raw of r && Array.isArray(r.posts) ? r.posts : []) {
      const p = normPost(raw);
      if (!p) continue;
      const k = srcOf(p) + "|" + p.id;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(p);
    }
    return out;
  }
  function saveReadSoon() {
    readDirty = true;
    if (readTimer) return;
    readTimer = setTimeout(() => {
      readTimer = 0;
      readDirty = false;
      store({ xRead: { posts: readPosts } });
    }, 1000);
  }
  // 一則貼文裡「它自己的」部分（不在引用的貼文 div[role="link"] 裡）
  const own = (art, sel) => [...art.querySelectorAll(sel)].filter((el) => !el.closest('div[role="link"]'));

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
  function timeText(ms) {
    return new Date(ms).toLocaleTimeString(doomntI18n.lang === "en" ? "en-US" : "zh-TW", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  }
  function countdown(until) {
    const sec = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s2 = sec % 60;
    const p2 = (n) => String(n).padStart(2, "0");
    return h + ":" + p2(m) + ":" + p2(s2);
  }
  // 1234 → 1.2K、56789 → 57K、1234567 → 1.2M
  function shortNum(v) {
    const n = +v || 0;
    if (n < 1000) return String(n);
    const fmt = (x, unit) => (x < 10 ? x.toFixed(1).replace(/\.0$/, "") : String(Math.round(x))) + unit;
    return n < 1e6 ? fmt(n / 1e3, "K") : fmt(n / 1e6, "M");
  }
  // 冷卻結束時自己解鎖（不用等使用者動）
  let unlockTimer = 0;
  function scheduleUnlock() {
    clearTimeout(unlockTimer);
    if (!budgets) return;
    const now = Date.now();
    const next = Math.min(...Object.values(budgets).map((b) => (b.lockedUntil > now ? b.lockedUntil : Infinity)));
    if (next === Infinity) return;
    unlockTimer = setTimeout(() => {
      for (const k in budgets) budgets[k] = normBudget(budgets[k], Date.now());
      useBudget(budgetKey);
      saveBudget();
      update();
    }, next - now + 50);
  }

  // ---------- 從 X 拿資料（x/hook.js 在 X 的頁面環境裡幫忙） ----------
  // Doomn't 不再改 X 畫的清單（X 的清單是虛擬清單，藏圖片、分頁、截斷都會讓貼文跳來跳去），
  // 改成把 X 原本的清單整個藏起來，只拿資料、自己畫一份（使用者 2026-12-02：「把 X 當成完全不同的東西，只從它拿資料」）。
  //   - X 自己第一次載入時間軸的回應：x/hook.js 轉過來（{ dx: "resp" }），對上目前所在的地方就拿來畫第一頁。
  //   - 下一頁：請 x/hook.js 照 X 的樣板、換 cursor 再要一次（bridgeFetch）。一次只發一個請求，湊滿一頁才顯示。
  //   - X 自己的「下一頁」請求由 x/hook.js 擋住（setBlock），藏起來的清單不會一直在背景載入。
  const FETCH_COUNT = 40; // 每次跟 X 要幾則（X 自己也是 40，實際回來大約 30 則）
  const FETCH_TIMEOUT_MS = 20000;
  const FEED_WAIT_MS = 6000;
  const PAGE_WAIT_MS = 8000; // 等 X 自己發下一頁的請求最多這麼久 // 等 X 第一批資料最多這麼久，等不到就照常顯示 X 原本的清單
  const STALE_MS = 10 * 60 * 1000; // 算額度的地方：新的一輪開始時，這麼久以前拿的資料不直接用，改成按鈕「載入新貼文」
  const pendingFetch = new Map();
  let fetchSeq = 0;
  const xResps = []; // X 自己發的第一批回應，還沒對上地方的（最多 8 個）
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || typeof e.data !== "object") return;
    const d = e.data;
    if (d.dx === "resp") onXResponse(d);
    else if (d.dx === "fetched") {
      const cb = pendingFetch.get(d.id);
      if (cb) {
        pendingFetch.delete(d.id);
        cb(d);
      }
    }
  });
  window.postMessage({ dx: "hello" }, location.origin);
  function bridgeFetch(req, cursor) {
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
      window.postMessage({ dx: "fetch", id, req, cursor: cursor || null, count: FETCH_COUNT }, location.origin);
    });
  }
  let blockSent = null;
  function setBlock(on) {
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
  function userOf(r) {
    const u = (r.core && r.core.user_results && r.core.user_results.result) || {};
    const c = u.core || {};
    const l = u.legacy || {};
    return {
      name: c.name || l.name || "",
      handle: c.screen_name || l.screen_name || "",
      avatar: (u.avatar && u.avatar.image_url) || l.profile_image_url_https || "",
    };
  }
  function mediaOf(L) {
    const list = (L.extended_entities && L.extended_entities.media) || (L.entities && L.entities.media) || [];
    return { photos: list.filter((m) => m.type === "photo").length, video: list.some((m) => m.type === "video" || m.type === "animated_gif") };
  }
  function cardOf(r) {
    const name = (r.card && r.card.legacy && r.card.legacy.name) || "";
    if (!name) return {};
    if (/^poll/.test(name)) return { poll: true };
    if (/player|video/.test(name)) return { video: true };
    return { link: true };
  }
  function textOf(r) {
    const L = r.legacy;
    const note = r.note_tweet && r.note_tweet.note_tweet_results && r.note_tweet.note_tweet_results.result;
    let text;
    let urls;
    if (note && note.text) {
      text = note.text;
      urls = (note.entity_set && note.entity_set.urls) || [];
    } else {
      const chars = Array.from(L.full_text || "");
      const range = L.display_text_range || [0, chars.length];
      text = chars.slice(range[0], range[1]).join("");
      urls = (L.entities && L.entities.urls) || [];
    }
    for (const u of urls) if (u.url && u.display_url) text = text.split(u.url).join(u.display_url);
    // 最後面剩下的 t.co 短網址（影片、引用的貼文的連結）沒有意義，拿掉
    return unescape(text).replace(/(\s*https:\/\/t\.co\/\w+)+\s*$/, "").trim();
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
      time: L.created_at ? new Date(L.created_at).toISOString() : "",
      social: (social && social.text) || "",
      text: textOf(r),
      photos: m.photos,
      video: m.video || !!c.video,
      link: !!c.link,
      poll: !!c.poll,
      quote: quote
        ? { name: quote.name, handle: quote.handle, text: quote.text, photos: quote.photos, video: quote.video, link: quote.link }
        : null,
      counts: { reply: L.reply_count || 0, repost: (L.retweet_count || 0) + (L.quote_count || 0), like: L.favorite_count || 0, views: (r.views && r.views.count) || "" },
      // 自己按過沒有（按鈕的顏色）
      liked: !!L.favorited,
      reposted: !!L.retweeted,
      bookmarked: !!L.bookmarked,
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
  // 首頁每個分頁、個人頁、列表、搜尋結果（包含點趨勢看到的貼文）、新聞故事底下的貼文（按了「顯示貼文」以後）。
  // 貼文頁、通知、Explore 等照舊用 X 自己的畫面。
  // 個人頁：網址是 /帳號 或 /帳號/with_replies 等，而且頁面上有個人頁的名稱區塊（/explore、/notifications 等沒有）。/帳號/media 是圖片格狀，不換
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
      if (i === 0) return { key: "home|foryou", kind: "foryou", budgetKey: "foryou", src: "foryou" };
      if (i === 1) return { key: "home|following", kind: "following" };
      if (homeTabKind(tabs[i]) === "curated") {
        const k = topicKey(tabs[i]) || "topic:?";
        return { key: "home|" + k, kind: "curated", budgetKey: k, src: k };
      }
      return { key: "home|tab" + i, kind: "homelist" };
    }
    const sid = storyId();
    if (sid) return storyPostsShown || !limitsOn ? { key: "story|" + sid, kind: "story", budgetKey: "news", src: "story:" + sid } : null;
    if (p === "/search") {
      const f = u.searchParams.get("f") || "";
      if (/^(user|media|lists)$/.test(f)) return null; // 帳號、圖片、列表的搜尋結果不是貼文清單
      const q = u.searchParams.get("q") || "";
      const trend = u.searchParams.get("src") === "trend_click";
      return { key: "search|" + q + "|" + f, kind: trend ? "trend" : "search", budgetKey: trend ? "news" : null, src: trend ? "trend:" + q : null };
    }
    if (/^\/i\/lists\/\d+\/?$/.test(p)) return { key: "list|" + p, kind: "list" };
    const col = column();
    if (PROFILE_RE.test(p) && col && col.querySelector('[data-testid="UserName"]'))
      return { key: "profile|" + p.replace(/\/$/, "").toLowerCase(), kind: "profile" };
    return null;
  }
  // 這一種地方的第一批資料是 X 的哪個請求（2026-12-02 量的）
  function opMatches(kind, op, vars) {
    switch (kind) {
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
      case "trend":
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
  const maybeFeedPath = (p) => /^\/(home|search|i\/lists\/\d+)\/?$/.test(p) || (PROFILE_RE.test(p) && !NOT_PROFILE.test(p));
  let waitPath = location.pathname;
  let waitSince = Date.now();
  if (maybeFeedPath(location.pathname)) root.classList.add("xc-feed-wait");
  function stopWaiting(force) {
    const p = pageUrl().pathname;
    if (p !== waitPath) {
      waitPath = p;
      waitSince = Date.now();
    }
    // 頁面還在畫（還認不出是哪一種地方）：最多等 FEED_WAIT_MS
    const keep = !force && maybeFeedPath(p) && Date.now() - waitSince < FEED_WAIT_MS;
    setClass(root, "xc-feed-wait", keep);
  }

  // 每個地方一份狀態（只在這個分頁的記憶體裡；點進貼文再回來還在，重新整理就重新開始）
  //   { key, kind, budgetKey, src, req: X 的請求樣板, items: [拿到的貼文], ids, cursor, done, page, fetching, failed,
  //     loadedAt: 第一批的時間, seenAt: 最近一次在看, waitSince, scrollY: 點進貼文前的捲動位置, showOlder }
  const views = new Map();
  function viewOf(info) {
    let v = views.get(info.key);
    if (!v) {
      v = { key: info.key, kind: info.kind, req: null, items: [], ids: new Set(), cursor: null, done: false, page: 0, fetching: false };
      Object.assign(v, { failed: 0, loadedAt: 0, seenAt: 0, waitSince: Date.now(), scrollY: null, showOlder: false });
      views.set(info.key, v);
    }
    v.budgetKey = info.budgetKey || null;
    v.src = info.src || null;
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
    v.loadedAt = Date.now();
    v.failed = 0;
    v.showOlder = false;
    v.fallback = false;
  }
  // X 自己要過的下一頁：請求的 cursor → 內容（x/hook.js 放行的、或是開始扣住之前 X 自己先要的）
  const xPages = new Map();
  const waitingPage = new Map(); // cursor → 等它的 resolve
  function onXResponse(d) {
    if (!d.json) return;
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
    xResps.push({ op: d.op, vars: d.vars || {}, req: d.req, parsed });
    if (xResps.length > 8) xResps.shift();
    schedule();
  }
  // 目前的地方有沒有對得上的 X 回應（最新的優先）
  function takeXResponse(v) {
    for (let i = xResps.length - 1; i >= 0; i--) {
      const r = xResps[i];
      if (!opMatches(v.kind, r.op, r.vars)) continue;
      xResps.splice(i, 1);
      // 已經有內容、而且最近還在看：只更新請求樣板（翻頁用），內容不換，畫面不會突然變
      if (v.items.length && Date.now() - v.seenAt < VISIT_GAP_MS) v.req = r.req;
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
  async function fetchMore(v, fresh) {
    if (v.fetching || !v.req) return;
    v.fetching = true;
    schedule();
    let parsed = null;
    // 下一頁：先用 X 自己的請求（X 已經要過的、或是扣住的那一個）。
    // POST 的時間軸（首頁的各分頁）照樣板重發 X 也接受，X 自己的請求有時要等好幾秒才發（2026-12-02 量：4 秒），所以只等一下就自己發；
    // GET 的（搜尋、個人頁等）重發會被 X 拒絕（404），要等 X 自己發
    const canReplay = v.req.m === "POST";
    if (!fresh && v.cursor) parsed = await xPage(v.cursor, canReplay ? 1200 : PAGE_WAIT_MS);
    if (!parsed) {
      const res = await bridgeFetch(v.req, fresh ? null : v.cursor);
      if (res && res.status === 200 && res.json) parsed = parseTimeline(res.json);
    }
    if (!parsed && !fresh && v.cursor && canReplay) parsed = await xPage(v.cursor, PAGE_WAIT_MS);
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
      v.empty = added ? 0 : (v.empty || 0) + 1;
      if (!parsed.bottom || v.empty >= 3) v.done = true;
    }
    schedule();
  }

  // ---------- 額度：清單裡顯示到的貼文才算（這一輪的副本存起來） ----------
  // 這一輪在這個來源算過的貼文（依算的順序）
  function roundPosts(src) {
    if (!budget) return [];
    const mine = new Map(readPosts.filter((p) => srcOf(p) === src).map((p) => [p.id, p]));
    return budget.ids.map((id) => mine.get(id)).filter(Boolean);
  }
  // 這個地方要列出的貼文：算額度的地方 = 這一輪看過的 + 還有額度時接上新的（最多到上限）
  function feedList(v) {
    if (!v.budgetKey || !budget) return { list: v.items, atCap: false, stale: false };
    const round = roundPosts(v.src);
    const counted = new Set(budget.ids);
    const room = Math.max(0, cap() - budget.count);
    // 新的一輪剛開始（冷卻結束、或很久沒看），手上的資料是很久以前拿的：不直接接上，改成按鈕「載入新貼文」
    const stale = budget.count === 0 && v.items.length > 0 && Date.now() - v.loadedAt > STALE_MS;
    const fresh = locked() || stale ? [] : v.items.filter((p) => !counted.has(p.id)).slice(0, room);
    return { list: round.concat(fresh), atCap: locked() || fresh.length >= room, stale };
  }
  function countShown(v, shown) {
    if (!v.budgetKey || !budget || locked()) return;
    const now = Date.now();
    let changed = false;
    for (const p of shown) {
      if (budget.ids.includes(p.id) || budget.count >= cap()) continue;
      // 新的一輪：這一份額度上一輪的副本不要了（其他地方的留著）
      if (budget.count === 0) readPosts = readPosts.filter((x) => keyOfSource(x.src) !== budgetKey);
      readPosts.push(Object.assign({}, p, { src: v.src }));
      budget.ids.push(p.id);
      if (budget.ids.length > COUNTED_ID_CAP) budget.ids.splice(0, budget.ids.length - COUNTED_ID_CAP);
      budget.count++;
      budget.lastAt = now;
      if (budget.count >= cap()) budget.lockedUntil = now + COOLDOWN_MS;
      changed = true;
    }
    // 已經到上限卻還沒開始冷卻（例如滑桿調小了）：從現在開始冷卻
    if (budget.count >= cap() && !budget.lockedUntil) {
      budget.lockedUntil = now + COOLDOWN_MS;
      changed = true;
    }
    if (changed) {
      saveReadSoon();
      saveBudget();
    }
  }

  // ---------- 畫卡片（唯讀：點了用 X 自己的方式打開貼文） ----------
  const EMOJI_PHOTO = "\u{1F5BC}️";
  const EMOJI_VIDEO = "\u{1F3AC}";
  const EMOJI_LINK = "\u{1F517}";
  const EMOJI_POLL = "\u{1F4CA}";
  function emojiOf(p) {
    const parts = [];
    if (p.photos) parts.push(EMOJI_PHOTO + (p.photos > 1 ? "×" + p.photos : ""));
    if (p.video) parts.push(EMOJI_VIDEO);
    if (p.link) parts.push(EMOJI_LINK);
    if (p.poll) parts.push(EMOJI_POLL);
    return parts.join(" ");
  }
  // 數字列的小圖示（自己畫的線條，跟著文字顏色）
  const ICONS = {
    reply: "M4 5h16v11H9l-5 4z",
    repost: "M17 3l3 3-3 3M20 6H8a3 3 0 0 0-3 3v2M7 21l-3-3 3-3M4 18h12a3 3 0 0 0 3-3v-2",
    like: "M12 20s-7-4.4-7-9.7A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.3C19 15.6 12 20 12 20z",
    views: "M5 20v-7M10 20V6M15 20v-9M20 20V9",
    bookmark: "M6 4h12v16l-6-4.5L6 20z",
  };
  function icon(name) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", ICONS[name]);
    svg.appendChild(path);
    return svg;
  }
  function headLine(p) {
    const head = el("div", "xc-post-head");
    head.append(el("span", "xc-post-name", p.name), el("span", "xc-post-meta", "@" + p.handle + (p.time ? " · " + ago(p.time) : "")));
    const e = emojiOf(p);
    if (e) head.appendChild(el("span", "xc-post-emoji", e));
    return head;
  }
  // ---------- 卡片下面的按鈕：回覆、轉推（選單：轉推／引用）、喜歡、觀看數、書籤 ----------
  // 回覆、引用：打開 X 自己的發文視窗（/intent/post），發不發由使用者在 X 的視窗裡決定。
  // 喜歡、轉推、書籤：由 X 自己的按鈕送出（X 的請求要帶它自己的程式算的防機器人驗證碼，Doomn't 不自己發）：
  //   - 喜歡、轉推：藏起來的 X 原本的清單裡同一則貼文的按鈕（data-testid="like"／"unlike"、"retweet"／"unretweet"），直接按；
  //     轉推會跳出 X 的選單，再按「轉推」（retweetConfirm／unretweetConfirm）。
  //   - 書籤：X 的清單裡沒有書籤按鈕（在分享選單裡，選項沒有任何 data-testid），只有貼文頁有（data-testid="bookmark"／"removeBookmark"）：
  //     畫面蓋上「處理中…」，用 X 自己的方式打開那則貼文、按它的書籤按鈕，再回到清單。X 的清單裡找不到那一則時，喜歡、轉推也這樣做。
  //   畫面先變，X 的按鈕沒有變成按過的樣子（4 秒內）就變回來並顯示提示。
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const r = fn();
      if (r) return r;
      await sleep(100);
    }
    return null;
  }
  const X_BUTTONS = {
    liked: { on: "like", off: "unlike" },
    reposted: { on: "retweet", off: "unretweet", confirmOn: "retweetConfirm", confirmOff: "unretweetConfirm" },
    bookmarked: { on: "bookmark", off: "removeBookmark" },
  };
  function xArticle(id, within) {
    if (!within) return null;
    for (const a of within.querySelectorAll('article[data-testid="tweet"]')) if (postId(a) === id) return a;
    return null;
  }
  // 按 X 自己的按鈕，等它變成按過的樣子
  async function pressXButton(art, key, on) {
    const spec = X_BUTTONS[key];
    const want = on ? spec.on : spec.off;
    const done = on ? spec.off : spec.on;
    // X 先用快取畫出貼文、拿到最新資料後才改按鈕：看起來「本來就是那個狀態」時多等一下再確定
    // （2026-12-02：移除書籤時貼文頁先顯示「沒有書籤」，Doomn't 以為已經移除、沒有按，結果書籤還在）
    let btn = art.querySelector('[data-testid="' + want + '"]');
    if (!btn) btn = await waitFor(() => art.isConnected && art.querySelector('[data-testid="' + want + '"]'), 2000);
    if (!btn) return !!(art.isConnected && art.querySelector('[data-testid="' + done + '"]')); // 真的本來就是那個狀態
    root.classList.add("xc-acting"); // X 跳出來的選單先不顯示（style.css）
    try {
      btn.click();
      const confirm = on ? spec.confirmOn : spec.confirmOff;
      if (confirm) {
        const c = await waitFor(() => document.querySelector('[data-testid="' + confirm + '"]'), 3000);
        if (!c) return false;
        c.click();
      }
      return !!(await waitFor(() => art.isConnected && art.querySelector('[data-testid="' + done + '"]'), 4000));
    } finally {
      root.classList.remove("xc-acting");
    }
  }
  let busyEl = null;
  let acting = false;
  function busy(on) {
    if (!busyEl) {
      busyEl = el("div", "xc-own");
      busyEl.id = "xc-busy";
    }
    setText(busyEl, t("xBusy"));
    if (on && document.body && !busyEl.isConnected) document.body.appendChild(busyEl);
    if (!on && busyEl.isConnected) busyEl.remove();
  }
  // 打開那則貼文的 X 頁面，按它的按鈕，再回到清單（回來時捲回原本的位置）
  async function pressOnPostPage(p, key, on) {
    const v = views.get(shownKey);
    if (v) v.scrollY = window.scrollY;
    busy(true);
    let ok = false;
    try {
      goTo(postHref(p));
      const art = await waitFor(() => {
        const a = document.querySelector('article[tabindex="-1"]');
        return a && postId(a) === p.id && a.querySelector('[role="group"] [data-testid="' + X_BUTTONS[key].on + '"], [role="group"] [data-testid="' + X_BUTTONS[key].off + '"]') ? a : null;
      }, 8000);
      if (art) {
        await sleep(1200); // 等 X 拿到這則貼文的最新狀態（快取的書籤、喜歡狀態可能是舊的）
        ok = await pressXButton(art, key, on);
      }
    } finally {
      history.back();
      setTimeout(() => busy(false), 1200);
    }
    return ok;
  }
  // 同一則貼文在清單裡、副本裡可能有好幾份：狀態一起改
  function samePosts(id) {
    const out = [];
    for (const v of views.values()) for (const p of v.items) if (p.id === id) out.push(p);
    for (const p of readPosts) if (p.id === id) out.push(p);
    return out;
  }
  function setPostState(id, key, on, countKey) {
    for (const p of samePosts(id)) {
      if (!!p[key] === on) continue;
      p[key] = on;
      if (countKey && p.counts) p.counts[countKey] = Math.max(0, (+p.counts[countKey] || 0) + (on ? 1 : -1));
    }
    saveReadSoon();
  }
  let toastEl = null;
  let toastTimer = 0;
  function toast(text) {
    if (!toastEl) {
      toastEl = el("div", "xc-own");
      toastEl.id = "xc-toast";
    }
    if (!toastEl.isConnected && document.body) document.body.appendChild(toastEl);
    setText(toastEl, text);
    setClass(toastEl, "xc-show", true);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => setClass(toastEl, "xc-show", false), 3000);
  }
  // 發文視窗關掉後回到原本那一頁（X 的 /intent/post 關掉時會回首頁）
  let composeReturn = null;
  function openCompose(href) {
    composeReturn = pageUrl().pathname + pageUrl().search;
    goTo(href);
  }
  function checkComposeReturn() {
    if (!composeReturn || modalOpen() || /^\/(intent|compose)\//.test(location.pathname)) return;
    const back = composeReturn;
    composeReturn = null;
    if (location.pathname + location.search !== back) goTo(back);
  }
  async function toggle(p, key, countKey) {
    if (acting) return;
    acting = true;
    const on = !p[key];
    setPostState(p.id, key, on, countKey);
    feedSig = "";
    update();
    let ok = false;
    try {
      const art = key !== "bookmarked" ? xArticle(p.id, hiddenList) : null;
      ok = art ? await pressXButton(art, key, on) : await pressOnPostPage(p, key, on);
    } catch (err) {
      console.error("[Doomn't] button", err);
    }
    acting = false;
    if (!ok) {
      setPostState(p.id, key, !on, countKey);
      feedSig = "";
      update();
      toast(t("xActFailed"));
    }
  }
  let menuEl = null;
  function closeMenu() {
    if (menuEl && menuEl.parentElement) menuEl.remove();
  }
  document.addEventListener("click", (e) => {
    if (menuEl && menuEl.isConnected && !menuEl.contains(e.target)) closeMenu();
  });
  function repostMenu(p, anchor) {
    closeMenu();
    menuEl = el("div", "xc-own xc-menu");
    const item = (text, fn) => {
      const b = el("button", "", text);
      b.type = "button";
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
        fn();
      });
      menuEl.appendChild(b);
    };
    item(p.reposted ? t("xUndoRepost") : t("xRepost"), () => toggle(p, "reposted", "repost"));
    item(t("xQuote"), () =>
      openCompose("/intent/post?url=" + encodeURIComponent(location.origin + "/" + (p.handle || "i") + "/status/" + p.id)),
    );
    const r = anchor.getBoundingClientRect();
    menuEl.style.left = Math.round(r.left + window.scrollX) + "px";
    menuEl.style.top = Math.round(r.bottom + window.scrollY + 4) + "px";
    document.body.appendChild(menuEl);
  }
  function actionBar(p) {
    const bar = el("div", "xc-post-counts");
    const num = (v) => (v === "" || v == null ? "" : shortNum(v));
    const button = (kind, label, count, active, onClick) => {
      const b = el("button", "xc-act xc-act-" + kind + (active ? " xc-on" : ""));
      b.type = "button";
      b.setAttribute("aria-label", label);
      b.setAttribute("aria-pressed", active ? "true" : "false");
      b.append(icon(kind), document.createTextNode(num(count)));
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick(b);
      });
      return b;
    };
    bar.append(
      button("reply", t("xReply"), p.counts.reply, false, () => openCompose("/intent/post?in_reply_to=" + p.id)),
      button("repost", t("xRepost"), p.counts.repost, p.reposted, (b) => repostMenu(p, b)),
      button("like", t("xLike"), p.counts.like, p.liked, () => toggle(p, "liked", "like")),
    );
    const viewCount = el("span", "xc-act-views");
    viewCount.append(icon("views"), document.createTextNode(num(p.counts.views)));
    bar.appendChild(viewCount);
    bar.appendChild(
      button("bookmark", t("xBookmark"), "", p.bookmarked, () => toggle(p, "bookmarked", null)),
    );
    return bar;
  }

  // X 的網址：站內換頁（不重新載入整頁），Doomn't 的清單狀態才留得住；按著 Cmd／Ctrl 等照瀏覽器原本的方式開新分頁
  function goTo(href) {
    history.pushState({}, "", href);
    window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
  }
  const postHref = (p) => (p.handle ? "/" + p.handle : "/i") + "/status/" + p.id;
  function postCard(p) {
    const a = el("a", "xc-post");
    a.href = postHref(p);
    a.dataset.id = p.id;
    a.addEventListener("click", (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      const v = views.get(shownKey);
      if (v) v.scrollY = window.scrollY;
      goTo(a.getAttribute("href"));
    });
    if (p.social) a.appendChild(el("div", "xc-post-social", p.social));
    const row = el("div", "xc-post-row");
    const avatar = el(p.avatar ? "img" : "div", "xc-post-avatar");
    if (p.avatar) {
      avatar.src = p.avatar;
      avatar.alt = "";
      avatar.loading = "lazy";
    }
    const body = el("div", "xc-post-body");
    body.appendChild(headLine(p));
    if (p.text) body.appendChild(el("div", "xc-post-text", p.text));
    if (p.quote) {
      const q = el("div", "xc-post-quote");
      q.appendChild(headLine(p.quote));
      if (p.quote.text) q.appendChild(el("div", "xc-post-text", p.quote.text));
      body.appendChild(q);
    }
    if (p.counts) body.appendChild(actionBar(p));
    row.append(avatar, body);
    a.appendChild(row);
    return a;
  }

  // ---------- 畫整個清單：一頁 pageSize 則，湊滿一頁才顯示，最後是分頁按鈕 ----------
  let pageSize = PAGE_SIZE;
  function normPageSize(v) {
    return Math.min(PAGE_MAX, Math.max(PAGE_MIN, Math.round(+v) || PAGE_SIZE));
  }
  let feedEl = null;
  let feedSig = "";
  let shownKey = null; // 目前畫著的地方
  let hiddenList = null; // 藏起來的 X 原本的清單（section）
  let counter = null;
  let block = null;
  function hideXList(section) {
    if (hiddenList && hiddenList !== section) hiddenList.removeAttribute("data-xc-xlist");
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
  // 新聞故事頁：X 的貼文清單在故事容器（[data-xc-story]）裡
  function storySection() {
    const box = document.querySelector("[data-xc-story]");
    return box && box.querySelector("section");
  }
  function feedMessage(text, buttonText, onClick) {
    const box = el("div", "xc-feed-msg");
    box.appendChild(el("div", "", text));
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
  function pagerEl(v, last) {
    const nav = el("nav", "", "");
    nav.id = "xc-pager";
    const go = (d) => {
      v.page = Math.max(0, v.page + d);
      feedSig = "";
      update();
      window.scrollTo({ top: 0, behavior: "instant" });
    };
    const prev = el("button", "", t("prev"));
    prev.type = "button";
    prev.dataset.go = "-1";
    prev.disabled = v.page === 0;
    prev.addEventListener("click", () => go(-1));
    const next = el("button", "", t("next"));
    next.type = "button";
    next.dataset.go = "1";
    next.disabled = last;
    next.addEventListener("click", () => go(1));
    nav.append(prev, el("span", "", t("page", { n: v.page + 1 })), next);
    return nav;
  }
  function blockEl() {
    if (!block) {
      block = el("div", "xc-own");
      block.id = "xc-block";
      block.innerHTML =
        '<div class="xc-card"><div class="xc-title"></div><div class="xc-desc"></div>' +
        '<button type="button" class="xc-more" disabled></button><br><a class="xc-link" href="/explore/tabs/news"></a></div>';
      // 從這裡去看頭條：Explore 不用再按一次「顯示趨勢」（整頁載入後由 renderExplore 讀這個標記）
      block.querySelector(".xc-link").addEventListener("click", () => {
        try {
          sessionStorage.setItem(OPEN_EXPLORE, "1");
        } catch {}
      });
    }
    return block;
  }
  let userScrolled = 0;
  for (const ev of ["wheel", "touchmove", "keydown"]) window.addEventListener(ev, () => (userScrolled = Date.now()), { passive: true, capture: true });
  function restoreScroll(y) {
    const start = Date.now();
    for (const ms of [0, 100, 300, 600, 1000, 1500]) {
      setTimeout(() => {
        if (userScrolled > start) return;
        if (Math.abs(window.scrollY - y) > 20) window.scrollTo(0, y);
      }, ms);
    }
  }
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
    const { list, atCap, stale } = feedList(v);
    // 還沒有任何資料：等 X 自己的第一批；等太久（例如擴充功能重新載入後 X 用快取、沒有再要）就照常顯示 X 原本的清單，
    // 直到 X 的資料來了（v.fallback：不要每 6 秒又藏起來等一次）
    if (!list.length && !v.items.length && !stale) {
      if (v.fallback || (now - v.waitSince > FEED_WAIT_MS && !v.fetching)) {
        v.fallback = true;
        clearFeed();
        setBlock(false);
        stopWaiting(true);
        return null;
      }
    }
    setBlock(true);
    hideXList(section);
    stopWaiting(true);
    v.seenAt = now;
    if (!feedEl) {
      feedEl = el("div", "xc-own");
      feedEl.id = "xc-feed";
    }
    // 放在 X 原本的清單前面（故事頁：故事容器的最後面）
    const box = info.kind === "story" ? document.querySelector("[data-xc-story]") : null;
    if (box) {
      if (feedEl.parentElement !== box || feedEl.nextSibling) box.appendChild(feedEl);
    } else if (feedEl.nextElementSibling !== section) section.before(feedEl);
    feedEl.toggleAttribute("data-xc-following", v.kind === "following");

    // 「追蹤中」：第一則「上次以前看過」的貼文上面是紅線；沒按「仍要顯示較舊的貼文」時，紅線以下都不列
    let shownList = list;
    let lineAt = -1;
    if (v.kind === "following" && prevSeen && prevSeen.size) {
      lineAt = list.findIndex((p) => prevSeen.has(p.id));
      if (lineAt >= 0 && !v.showOlder) shownList = list.slice(0, lineAt);
    }
    const caughtUp = lineAt >= 0 && !v.showOlder;
    const n = pageSize;
    // 頁數超過已經有的範圍（例如每頁的則數調大了）：退回最後一頁
    while (v.page > 0 && shownList.length <= v.page * n && (v.done || caughtUp || atCap)) v.page--;
    const need = (v.page + 1) * n;
    // 還在等 X 的第一批（還沒有請求樣板，也還沒有這一輪看過的貼文）
    const waiting = !v.req && !list.length && !stale;
    const enough = !waiting && (shownList.length >= need || v.done || caughtUp || atCap || stale || !v.req || v.failed >= 3);
    if (!enough && !waiting && !v.fetching) fetchMore(v);
    const pageItems = enough ? shownList.slice(v.page * n, need) : [];
    const lastPage = enough && shownList.length <= need && (v.done || caughtUp || atCap || !v.req);
    if (enough) countShown(v, shownList.slice(0, need));

    // 有變才重畫（畫面上的東西不會一直被換掉）
    const state = [v.key, v.page, enough, v.failed, stale, atCap && lastPage, caughtUp && lastPage, lastPage, !!v.req, !!budget, doomntI18n.lang].join("|");
    const sig = state + "|" + pageItems.map((p) => p.id).join(",");
    if (sig !== feedSig) {
      feedSig = sig;
      const parts = [];
      if (stale) parts.push(feedMessage(t("xNewRound"), t("xLoadMore", { max: cap() }), () => fetchMore(v, true)));
      else if (!enough) parts.push(feedMessage(v.failed ? t("xFeedFailed") : t("xFeedLoading")));
      else if (!pageItems.length && !(atCap && lastPage) && !(caughtUp && lastPage)) parts.push(feedMessage(v.failed >= 3 ? t("xFeedFailed") : t("xFeedEmpty")));
      // 第 1 頁最上面：不算額度的地方可以重新載入最新的貼文（取代 X 的「顯示 N 則新貼文」）
      if (enough && v.page === 0 && !(v.budgetKey && budget) && v.req)
        parts.unshift(feedMessage("", t("xFeedNewest"), () => fetchMore(v, true)));
      const cards = pageItems.map(postCard);
      parts.push(...cards);
      if (v.kind === "following" && lineAt >= 0 && v.showOlder) {
        // 仍要顯示較舊的：紅線畫在那一則上面
        const at = cards.find((c) => c.dataset.id === list[lineAt].id);
        if (at) at.classList.add("xc-post-line");
      }
      if (caughtUp && lastPage) {
        const caught = el("div", "xc-caughtup");
        caught.append(el("div", "xc-title", t("xCaughtTitle")), el("div", "xc-desc", t("xCaughtDesc")));
        const b = el("button", "", t("xShowOlder"));
        b.type = "button";
        b.addEventListener("click", (e) => {
          e.preventDefault();
          v.showOlder = true;
          feedSig = "";
          update();
        });
        caught.appendChild(b);
        parts.push(el("div", "xc-feed-line"), caught);
      }
      if (atCap && lastPage && budget) parts.push(blockEl());
      if (enough && (v.page > 0 || !lastPage)) parts.push(pagerEl(v, lastPage));
      feedEl.replaceChildren(...parts);
      observeCards(v.kind === "following" ? cards : []);
      // 從貼文回來：捲回原本的位置。X 自己會把捲動位置設回它記的（藏起來的清單的）位置，而且時間不一定，
      // 所以在 1.5 秒內多捲幾次；使用者自己動了就停（2026-12-02：只捲一次的話會被 X 捲回最上面）
      if (v.scrollY != null && enough) restoreScroll(v.scrollY);
      v.scrollY = null;
    }
    shownKey = v.key;
    // 額度用完的畫面：倒數每秒更新（不用重畫整個清單）
    if (block && block.isConnected && budget) {
      setText(block.querySelector(".xc-title"), t("xBlockTitle"));
      setText(block.querySelector(".xc-desc"), t("xBlockDesc", { max: cap(), time: timeText(budget.lockedUntil) }));
      setText(block.querySelector(".xc-link"), t("xHeadlinesLink", { n: newsLeft() }));
      setText(block.querySelector(".xc-more"), t("xMoreIn", { max: cap(), time: countdown(budget.lockedUntil) }));
    }
    return v;
  }
  // 計數器（「12 / 50」）：首頁在上方分頁列的右端，放不下或其他頁面放在中間那欄的下方正中間
  function renderCounter(v) {
    const show = !!v && !!v.budgetKey && !!budget && !locked() && !!document.body;
    if (show && !counter) {
      counter = el("div");
      counter.id = "xc-counter";
      counter.setAttribute("aria-live", "polite");
      document.body.appendChild(counter);
    }
    if (!counter) return;
    setClass(counter, "xc-show", show);
    if (!show) return;
    setText(counter, t("xCounter", { n: budget.count, max: cap() }));
    const list = tabList();
    const col = column();
    let left = "";
    let top = "";
    let roomy = false;
    if (isHome() && list) {
      const r = list.getBoundingClientRect();
      const x = r.right - counter.offsetWidth - 12;
      // 分頁列放不下、可以左右捲動時（釘了很多分頁）一律放下面；放得下時，看最後一個分頁裡所有文字的最右端
      const tabs = list.querySelectorAll('[role="tab"]');
      const last = tabs[tabs.length - 1];
      const textRight = last ? Math.max(0, ...[...last.querySelectorAll("span")].map((sp) => sp.getBoundingClientRect().right)) : 0;
      roomy = list.scrollWidth <= list.clientWidth + 1 && textRight + 8 <= x;
      if (roomy) {
        left = Math.round(x) + "px";
        top = Math.round(r.top + (r.height - counter.offsetHeight) / 2) + "px";
      }
    }
    if (!roomy && col) {
      const r = col.getBoundingClientRect();
      left = Math.round(r.left + (r.width - counter.offsetWidth) / 2) + "px";
      top = Math.round(window.innerHeight - counter.offsetHeight - 16) + "px";
    }
    if (counter.style.left !== left) counter.style.left = left;
    if (counter.style.top !== top) counter.style.top = top;
  }

  // ---------- 裁掉清單後半段（紅線以下、Explore 第 10 個趨勢以後） ----------
  // X 的清單每一格都是絕對定位（translateY），藏起來會留下一大片空白，所以把容器高度裁到某一格的底部（style.css 的 [data-xc-cut]）。
  // 每次檢查時各功能用 wantCut 登記，最後 applyCuts 一起套用、拿掉不需要的
  // 同一個容器可能同時有好幾個功能要裁（額度、紅線、分頁）：取最上面的那個。
  // 每一個要求可以是：最後一格（裁到它的底部）、一個高度（px）、或 null（那一格暫時不在頁面上，維持上次的高度）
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
      const px = wants
        .filter((w) => w !== null)
        .map((w) => (typeof w === "number" ? w : Math.ceil(cellTop(w) + w.offsetHeight)));
      if (!px.length) continue; // 只有 null：維持上次的高度
      const cut = Math.min(...px) + "px";
      if (list.style.getPropertyValue("--xc-cut") !== cut) list.style.setProperty("--xc-cut", cut);
    }
    cutsWanted = new Map();
  }

  // 自己的按鈕（「顯示趨勢」「顯示貼文」）
  function ownButton(cls, onClick) {
    const box = document.createElement("div");
    box.className = "xc-own " + cls;
    const btn = document.createElement("button");
    btn.type = "button";
    box.appendChild(btn);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
      update();
    });
    box.addEventListener("click", (e) => e.stopPropagation());
    return box;
  }
  // 兩個元素最近的共同祖先
  function commonParent(a, b) {
    let p = a;
    while (p && !p.contains(b)) p = p.parentElement;
    return p;
  }

  // ---------- Explore：只留搜尋框，其餘收在「顯示趨勢」後面 ----------
  // 版面：容器 > [上方固定區（搜尋框 + nav 分頁列）, …, 內容（section）]。收起時藏 nav 和內容，按鈕放在容器最後面。
  // 展開狀態不存起來：每次進入 Explore 都是收起的（在 Explore 的分頁之間切換、點進新聞或趨勢再回來都不算離開）。
  // 展開後：趨勢和新聞只留標題、藏掉推廣卡和其他區塊（style.css），趨勢最多 TREND_HEADLINES 個（裁掉清單後半段）。
  let exploreOpen = false;
  let exploreBtn = null;
  const OPEN_EXPLORE = "doomntXOpenExplore";
  function renderExplore(surf) {
    // 從 Explore 點進新聞故事或趨勢、再回上一頁：還算同一次，維持展開；去其他頁面才重新收起
    if (surf !== "explore" && surf !== "story" && surf !== "trend") exploreOpen = false;
    else if (surf === "explore") {
      try {
        if (sessionStorage.getItem(OPEN_EXPLORE)) {
          sessionStorage.removeItem(OPEN_EXPLORE);
          exploreOpen = true;
        }
      } catch {}
    }
    const col = column();
    const nav = surf === "explore" && col && col.querySelector('nav[role="navigation"]');
    const sec = nav && col.querySelector("section");
    const box = nav && sec ? commonParent(nav, sec) : null;
    for (const el of document.querySelectorAll("[data-xc-explore]")) if (el !== box) el.removeAttribute("data-xc-explore");
    setClass(root, "xc-explore", surf === "explore");
    setClass(root, "xc-explore-closed", surf === "explore" && !exploreOpen);
    if (!box) {
      if (exploreBtn && exploreBtn.parentElement) exploreBtn.remove();
      return;
    }
    if (!box.hasAttribute("data-xc-explore")) box.setAttribute("data-xc-explore", "");
    if (!exploreOpen) {
      if (!exploreBtn) exploreBtn = ownButton("xc-show-trending", () => (exploreOpen = true));
      setText(exploreBtn.firstChild, t("xShowTrending"));
      if (exploreBtn.parentElement !== box) box.appendChild(exploreBtn);
      return;
    }
    if (exploreBtn && exploreBtn.parentElement) exploreBtn.remove();
    // 第 TREND_HEADLINES 個趨勢以後裁掉（也就不會再往下載入）
    const cells = cellsInOrder(sec);
    const trendCells = cells.filter((c) => c.querySelector('[data-testid="trend"] [data-testid="caret"]'));
    if (trendCells.length >= TREND_HEADLINES) wantCut(cells[0].parentElement, trendCells[TREND_HEADLINES - 1]);
  }

  // ---------- 貼文頁：回覆下面的推薦貼文（「Discover more／Sourced from across X」）拿掉 ----------
  // 版面：清單裡先是貼文本身和回覆（都是 article，「顯示回覆」那一格沒有標題），
  // 接著一格只有 h2[role="heading"] 的標題（沒有 article），後面全是推薦貼文。不比對文字：以貼文頁清單裡第一個「有標題、沒有 article」的格子為界，
  // 從那一格開始裁掉（跟紅線一樣的裁切，X 也就不會再往下載入推薦貼文）。2026-11-28 在使用者給的貼文上量的。
  const isPostPage = () => /^\/[^/]+\/status\/\d+\/?$/.test(pageUrl().pathname);
  let discoverPage = null; // 找到過標題的那一頁：往上捲很遠、標題那一格被虛擬清單拿掉時，維持上次的裁切
  let discoverList = null;
  function renderPostPage() {
    const col = column();
    const path = pageUrl().pathname;
    const sec = isPostPage() && col && col.querySelector("section");
    const head = sec
      ? cellsInOrder(sec).find((c) => !c.querySelector("article") && c.querySelector('h2[role="heading"]'))
      : null;
    for (const el of document.querySelectorAll("[data-xc-discover]")) if (el !== head) el.removeAttribute("data-xc-discover");
    if (head) {
      if (!head.hasAttribute("data-xc-discover")) head.setAttribute("data-xc-discover", "");
      discoverPage = path;
      discoverList = head.parentElement;
      wantCut(discoverList, head);
    } else if (sec && discoverPage === path && discoverList && discoverList.isConnected) wantCut(discoverList, null);
  }

  // ---------- 貼文清單不顯示圖片、影片、連結預覽圖（點進貼文才看得到） ----------
  // 每一則貼文（article）裡的圖片、影片、GIF、連結卡片的大圖都藏起來，作者那一行的時間後面加小圖示（🖼️ 🎬 🔗），點貼文打開才看得到。
  // 例外：貼文頁上那則貼文本身（ID 跟網址一樣）照常顯示，包含它引用的貼文的圖。回覆和上面的對話一樣拿掉。
  // 找要藏的範圍：從圖片元素往上爬，爬到「再上一層就會包含文字、作者、按鈕列或引用的貼文」為止，所以引用的貼文的文字留著、只藏它的圖。
  // 小的連結卡片（左邊小圖、右邊文字）只藏小圖；大的連結卡片標題疊在圖上，整張藏起來（🔗）。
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
  // 圖片那一塊整個藏起來（data-xc-media），改在作者那一行（時間後面）加小圖示：🖼️（多張是 🖼️×3）、🎬 影片、🔗 連結卡片。
  // 圖示用 CSS 的 ::after 畫在 User-Name 上（data-xc-emoji），不在 X 的元素裡插入節點。引用的貼文的圖，圖示加在引用的貼文的作者那一行
  function mediaEmoji(box) {
    const video = box.querySelector('[data-testid="videoComponent"], [data-testid="videoPlayer"]');
    const photos = [...box.querySelectorAll('[data-testid="tweetPhoto"]')].filter(
      (ph) => !ph.querySelector('[data-testid="videoComponent"], [data-testid="videoPlayer"], video'),
    ).length;
    const parts = [];
    if (photos) parts.push(EMOJI_PHOTO + (photos > 1 ? "\u00D7" + photos : ""));
    if (video) parts.push(EMOJI_VIDEO);
    return parts.length ? parts : [EMOJI_PHOTO];
  }
  // 這一塊屬於哪一行作者：在引用的貼文（div[role="link"]）裡就是引用的那一行，不然是貼文自己的
  function nameLineOf(box, art) {
    const quote = box.closest('div[role="link"]');
    if (quote && art.contains(quote)) return quote.querySelector('[data-testid="User-Name"]');
    return own(art, '[data-testid="User-Name"]')[0] || null;
  }
  // 一則貼文：找出要藏的圖片範圍和要加的圖示，交給 add(範圍, 圖示)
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
  // 新加進頁面的貼文：在 MutationObserver 裡馬上藏（瀏覽器畫出來之前）。
  // 等 150ms 一次的 update() 才藏的話，貼文會先帶著圖片畫出來再變矮，X 重新排位置，畫面會跳（2026-12-02 量到）。
  // （試過用 CSS 的 :has() 直接藏，但每次重新計算樣式要 0.5 秒以上，捲動很卡，不能用）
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
      if (focal && postId(art) === focal) continue;
      const lines = new Map();
      scanArticle(art, (box, list) => {
        if (!box.hasAttribute("data-xc-media")) box.setAttribute("data-xc-media", "");
        const line = list.length && nameLineOf(box, art);
        if (line) lines.set(line, (lines.get(line) || []).concat(list));
      });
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
    for (const art of document.querySelectorAll('article[data-testid="tweet"]')) {
      if (focal && postId(art) === focal) continue;
      scanArticle(art, (box, list) => {
        boxes.add(box);
        if (!box.hasAttribute("data-xc-media")) box.setAttribute("data-xc-media", "");
        const line = list.length && nameLineOf(box, art);
        if (line) emojis.set(line, (emojis.get(line) || []).concat(list));
      });
    }
    for (const el of document.querySelectorAll("[data-xc-media]")) if (!boxes.has(el)) el.removeAttribute("data-xc-media");
    for (const el of document.querySelectorAll("[data-xc-emoji]")) if (!emojis.has(el)) el.removeAttribute("data-xc-emoji");
    for (const [line, list] of emojis) {
      const v = list.join(" ");
      if (line.getAttribute("data-xc-emoji") !== v) line.setAttribute("data-xc-emoji", v);
    }
  }

  // ---------- 右側欄：「Today's News」和「What's happening」收在一個「顯示趨勢」後面 ----------
  // 新聞框：[data-testid="news_sidebar"] 的父元素；趨勢框：含 [data-testid="trend"] 的 section 的父元素（兩個都是圓角框）。
  // 按鈕放在第一個框的前面；換頁就重新收起來。展開後一樣只留標題（style.css）。
  let sideOpen = false;
  let sideBtn = null;
  let sidePath = location.pathname;
  function renderSidebar() {
    const path = pageUrl().pathname;
    if (path !== sidePath) {
      sidePath = path;
      sideOpen = false;
    }
    const side = document.querySelector('[data-testid="sidebarColumn"]');
    const boxes = [];
    if (side) {
      const ns = side.querySelector('[data-testid="news_sidebar"]');
      if (ns && ns.parentElement) boxes.push(ns.parentElement);
      for (const sec of side.querySelectorAll("section")) {
        if (sec.querySelector('[data-testid="trend"]') && sec.parentElement) boxes.push(sec.parentElement);
      }
    }
    for (const el of document.querySelectorAll("[data-xc-sidebox]")) if (!boxes.includes(el)) el.removeAttribute("data-xc-sidebox");
    for (const b of boxes) if (!b.hasAttribute("data-xc-sidebox")) b.setAttribute("data-xc-sidebox", "");
    setClass(root, "xc-side-closed", !sideOpen);
    if (!boxes.length || sideOpen) {
      if (sideBtn && sideBtn.parentElement) sideBtn.remove();
      return;
    }
    if (!sideBtn) sideBtn = ownButton("xc-show-trending xc-side-trending", () => (sideOpen = true));
    setText(sideBtn.firstChild, t("xShowTrending"));
    if (sideBtn.nextElementSibling !== boxes[0]) boxes[0].before(sideBtn);
  }

  // ---------- 新聞故事頁 ----------
  // 打開一則用掉 NEWS_STORY_CAP 的 1 則（同一個時段重複打開不扣）；用完時整頁（工具列以外）換成封鎖畫面。
  // 還有額度時：摘要照常顯示，nav（熱門／最新）和貼文收在「顯示貼文」後面；按了以後載入的貼文算進共用額度。
  // 「Grok 可能出錯」的說明 X 自己已經放在摘要下面了，不另外加。
  let storyBox = null; // 「顯示貼文」按鈕（故事容器裡自己的一格）
  let storyPostsShown = false;
  let storyShownFor = null;
  let newsBlock = null;
  function renderStory(surf) {
    const id = surf === "story" ? storyId() : null;
    if (id !== storyShownFor) {
      storyShownFor = id;
      storyPostsShown = false;
    }
    const col = column();
    const nav = id && col && col.querySelector('nav[role="navigation"]');
    const box = nav && nav.parentElement;
    for (const el of document.querySelectorAll("[data-xc-story]")) if (el !== box) el.removeAttribute("data-xc-story");
    const allowed = id ? (news ? openStory(id) : !root.classList.contains("xc-news-full")) : true;
    if (news) setClass(root, "xc-news-full", limitsOn && newsLeft() === 0);
    // 額度關掉：故事底下的貼文直接顯示（收起來是為了不讓沒按就載入的貼文算進額度）
    const postsShown = storyPostsShown || !limitsOn;
    setClass(root, "xc-story-capped", !!id && !allowed);
    setClass(root, "xc-story-closed", !!id && allowed && !postsShown);
    if (!box) {
      if (storyBox && storyBox.parentElement) storyBox.remove();
      if (newsBlock && newsBlock.parentElement) newsBlock.remove();
      return;
    }
    if (!box.hasAttribute("data-xc-story")) box.setAttribute("data-xc-story", "");
    // 用完了：封鎖畫面，寫幾點重新開放
    if (!allowed) {
      if (storyBox && storyBox.parentElement) storyBox.remove();
      if (!newsBlock) {
        newsBlock = document.createElement("div");
        newsBlock.id = "xc-news-block";
        newsBlock.className = "xc-own";
        newsBlock.innerHTML = '<div class="xc-card"><div class="xc-title"></div><div class="xc-desc"></div></div>';
      }
      setText(newsBlock.querySelector(".xc-title"), t("xNewsCapTitle"));
      setText(newsBlock.querySelector(".xc-desc"), t("xNewsCapDesc", { max: NEWS_STORY_CAP, time: timeText(newsResetAt()) }));
      if (newsBlock.parentElement !== box) box.appendChild(newsBlock);
      return;
    }
    if (newsBlock && newsBlock.parentElement) newsBlock.remove();
    if (postsShown) {
      if (storyBox && storyBox.parentElement) storyBox.remove();
      return;
    }
    if (!storyBox) storyBox = ownButton("xc-show-posts", () => (storyPostsShown = true));
    setText(storyBox.firstChild, t("xShowPosts"));
    if (storyBox.parentElement !== box) box.appendChild(storyBox);
  }

  // ---------- 外觀：舊 Twitter 主題（深藍 Dim）、舊字型、Twemoji（彈出視窗的開關，預設都關閉） ----------
  // xClassic：配色換回舊 Twitter 的深藍 Dim、字型換回 Helvetica Neue；xTwemoji：表情符號改用 Twemoji 字型（fonts/）。
  // 字型和表情符號只靠 CSS（style.css 的 html.xc-classic／html.xc-twemoji）。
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
  let look = { classic: false, twemoji: false };
  function setLook(next) {
    look = next;
    setClass(root, "xc-classic", look.classic);
    setClass(root, "xc-twemoji", look.twemoji);
    try {
      const v = (look.classic ? "classic " : "") + (look.twemoji ? "twemoji" : "");
      if (v) localStorage.setItem(LOCAL_LOOK, v);
      else localStorage.removeItem(LOCAL_LOOK);
    } catch {}
  }
  try {
    const v = localStorage.getItem(LOCAL_LOOK) || "";
    setLook({ classic: v.includes("classic"), twemoji: v.includes("twemoji") });
  } catch {}
  try {
    chrome.storage.local.get({ xClassic: false, xTwemoji: false }, (r) => {
      if (chrome.runtime.lastError) return;
      setLook({ classic: !!r.xClassic, twemoji: !!r.xTwemoji });
      update();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || (!changes.xClassic && !changes.xTwemoji)) return;
      setLook({
        classic: changes.xClassic ? !!changes.xClassic.newValue : look.classic,
        twemoji: changes.xTwemoji ? !!changes.xTwemoji.newValue : look.twemoji,
      });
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
  let surface = null;
  let lastSurface = null;
  let heartbeatAt = 0;
  function update() {
    if (dead) return;
    const home = isHome();
    const surf = (surface = currentSurface());
    useBudget(keyOfSurface(surf)); // 目前所在的地方用哪一份額度
    const tab = home ? currentTab() : null;
    setClass(root, "xc-home", home);
    setClass(root, "xc-tab-foryou", tab === "foryou");
    setClass(root, "xc-tab-following", tab === "following");
    setClass(root, "xc-tab-list", tab === "list");
    setClass(root, "xc-tab-curated", tab === "curated");
    setClass(root, "xc-trend", surf === "trend");
    setClass(root, "xc-story", surf === "story");
    // 對話框（發文、看圖）開著：自己的浮動元素（計數器）不要蓋在對話框上面（style.css）
    setClass(root, "xc-modal", modalOpen());
    setClass(root, "xc-wide", isWide());
    widenColumn();
    // 進入「追蹤中」（整頁載入、從別的分頁或頁面切過來）：拍一張「上次看過」的快照
    const inFollowing = surf === "following";
    if (inFollowing && lastSurface !== "following") enterFollowing();
    lastSurface = surf;
    // 停在算額度的地方：記下「最近還在看」，兩小時沒看才會重新開始
    const now = Date.now();
    if (BUDGET_SURFACES.has(surf) && budget && !locked() && document.visibilityState === "visible" && now - heartbeatAt > HEARTBEAT_MS) {
      heartbeatAt = now;
      budget = budgets[budgetKey] = normBudget(budget, now);
      if (budget.count > 0 || budget.lastAt) {
        budget.lastAt = now;
        saveBudget();
      }
    }
    // 停在「追蹤中」：同樣記下最近還在看，這一次才不會因為一直沒有新貼文而被當成結束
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
    checkComposeReturn();
    renderStory(surf);
    let v = null;
    try {
      v = renderFeed();
    } catch (err) {
      console.error("[Doomn't] feed", err);
    }
    setClass(root, "xc-feed-on", !!v);
    renderCounter(v);
    renderExplore(surf);
    renderSidebar();
    renderPostPage();
    hideMedia();
    applyCuts();
    scheduleUnlock();
    applyLook();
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
  new MutationObserver((records) => {
    try {
      hideMediaNow(records);
    } catch (err) {
      console.error("[Doomn't] hideMediaNow", err);
    }
    schedule();
  }).observe(document, { childList: true, subtree: true });
  // 站內換頁（網址變了）、點分頁（aria-selected 變了不會有 childList 變動）、回到前景、視窗大小改變
  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      schedule();
    }
    if (surface || look.classic) schedule(); // 心跳、分頁切換的保險；舊 Twitter 主題：滑鼠移過時 X 會改元素上的顏色
  }, 1000);
  document.addEventListener("click", schedule, true);
  document.addEventListener("visibilitychange", schedule);
  window.addEventListener("resize", schedule);
  doomntI18n.onChange(update);
  update();
})();
