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
    if (!on) root.classList.remove("xc-blocked", "xc-news-full");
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
    if (limitsOn && +(JSON.parse(localStorage.getItem(LOCAL_LOCK) || "{}").foryou || 0) > Date.now()) root.classList.add("xc-blocked");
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
        readVersion++;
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
  function pageUrl() {
    if (!modalOpen() || !pageHref) pageHref = location.href;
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

  // ---------- 「追蹤中」看到一則貼文：至少一半在畫面裡、停留 1 秒（紅線用） ----------
  // 共用額度不用這個：額度是「載入」幾則就算幾則（見 limitFeed），快速滑過去也逃不掉
  // 很長的貼文（超過兩個畫面高）永遠到不了 50%，所以「佔了半個畫面以上」也算。
  // X 的時間軸是虛擬清單，捲動時貼文元素會被拿掉再放回來：
  //   新的 article 才 observe（observed 記著），每次掃描時把已經不在頁面上的 unobserve，不會越積越多。
  const observed = new Map(); // article → 停留計時器（0 = 目前沒有在畫面裡）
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
    // 停留期間被拿掉、分頁切到背景、換了分頁或頁面、上面開著對話框：不算
    if (!el.isConnected || document.visibilityState !== "visible" || modalOpen()) return;
    const id = postId(el);
    if (!id) return;
    if (currentSurface() === "following") markFollowingSeen(id, Date.now());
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
  function observeArticles(section) {
    for (const [el, timer] of observed) {
      if (el.isConnected && section && section.contains(el)) continue;
      clearTimeout(timer);
      io.unobserve(el);
      observed.delete(el);
    }
    if (!section) return;
    for (const el of section.querySelectorAll('[data-testid="cellInnerDiv"] article[data-testid="tweet"]')) {
      if (observed.has(el)) continue;
      observed.set(el, 0);
      io.observe(el);
    }
  }

  // ---------- 算額度的地方：載入就算、第 BUDGET 則以後不顯示 ----------
  // 2026-11-28 改：原本是「一半在畫面裡、停留 1 秒」才算，但快速往下滑時每一則都停不到 1 秒，44 則只算了 2 則，額度等於沒用。
  // 現在：動態「載入」的貼文就算看過（由上往下，每一則第一次出現在清單裡時算一次）。
  //   - 這一輪算過的照常顯示，往回捲也看得到。
  //   - 額度用完後，清單在第一則「沒算過」的貼文那裡切掉（跟紅線一樣的裁切），那一格換成「這一輪看完了」；
  //     不能一則一則藏：藏掉的格子高度變 0，X 會一直載入（見 style.css 的說明）。
  //   - 推廣貼文、推薦追蹤等沒有 ID 的格子不算也不擋。
  // ---------- 這一輪看過的貼文的副本（chrome.storage.local 的 xRead） ----------
  // X 的「為你推薦」每次重新整理都給一批新的貼文，看過的不會再出現；額度用完、清單被切掉時，
  // 要讓這一輪看過的照樣讀得到，只能自己存一份：每算一則就把內容存下來（作者、頭像、時間、文字、圖片、影片封面、連結預覽、引用的貼文），
  // 在切掉的那一格依原本的順序畫出來（renderRead）。新的一輪開始（算第 1 則時）就清掉。只存文字和圖片網址，50 則大約 100 KB。
  let readPosts = []; // [{ id, name, handle, avatar, time, text, social, photos: [], video, card: {img, href, title}, quote: {...} }]
  let readDirty = false;
  let readTimer = 0;
  // 副本用「來源 + ID」分辨：同一則貼文可能在為你推薦和某個主題都看到，兩邊各有一份（只看 ID 去重複會把其中一邊弄丟，2026-11-28 少了 11 則）
  const srcOf = (p) => p.src || "foryou";
  const copyKey = (src, id) => src + "|" + id;
  const findCopy = (src, id) => readPosts.find((p) => p.id === id && srcOf(p) === src);
  // 讀進來時去掉重複的（同一個來源的同一則留內容比較完整的那一份；thinCopy 在下面定義，呼叫時已經有了）
  function normRead(r) {
    const list = r && Array.isArray(r.posts) ? r.posts.filter((p) => p && p.id) : [];
    const out = [];
    const at = new Map();
    for (const p of list) {
      const k = copyKey(srcOf(p), p.id);
      if (!at.has(k)) {
        at.set(k, out.length);
        out.push(p);
      } else if (thinCopy(out[at.get(k)]) && !thinCopy(p)) out[at.get(k)] = p;
    }
    return out;
  }
  let readVersion = 0; // 副本內容改過就加一（補齊只改內容、不改 ID，卡片也要重畫）
  function saveReadSoon() {
    readVersion++;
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
  function copyPost(art, id) {
    const un = own(art, '[data-testid="User-Name"]')[0];
    const nameLink = un && un.querySelector('a[href^="/"]');
    const handle = nameLink ? nameLink.getAttribute("href").slice(1).split("/")[0] : "";
    const img = (el) => (el && el.getAttribute("src")) || "";
    const text = own(art, '[data-testid="tweetText"]')[0];
    const social = art.querySelector('[data-testid="socialContext"]');
    const video = own(art, '[data-testid="videoComponent"], [data-testid="videoPlayer"]')[0];
    const card = own(art, '[data-testid="card.wrapper"]')[0];
    const quoteName = [...art.querySelectorAll('div[role="link"] [data-testid="User-Name"]')][0];
    const quote = quoteName && quoteName.closest('div[role="link"]');
    const post = {
      id,
      handle,
      name: nameLink ? nameLink.innerText.trim() : handle,
      avatar: img(own(art, '[data-testid="Tweet-User-Avatar"] img')[0]),
      time: (own(art, "time")[0] || {}).dateTime || "",
      social: social ? social.innerText.trim() : "",
      // textContent，不用 innerText：X 的 @提及包在區塊元素裡，innerText 會在前後斷行；貼文本身的換行是文字裡的 \n，照樣保留
      text: text ? text.textContent : "",
      photos: own(art, '[data-testid="tweetPhoto"] img').map(img).filter(Boolean).slice(0, 4),
      video: video ? (video.querySelector("video") || {}).poster || img(video.querySelector("img")) : "",
    };
    if (card) {
      const a = card.querySelector("a[href]");
      post.card = {
        img: img(card.querySelector("img")),
        href: a ? a.getAttribute("href") : "",
        title: [...card.querySelectorAll("span")].map((sp) => sp.textContent.trim()).filter(Boolean).slice(0, 2).join(" · "),
      };
    }
    if (quote) {
      const lines = quoteName.innerText.split("\n").map((x) => x.trim()).filter(Boolean);
      const qt = quote.querySelector('[data-testid="tweetText"]');
      post.quote = {
        name: lines[0] || "",
        handle: (lines.find((x) => x.startsWith("@")) || "").slice(1),
        text: qt ? qt.textContent : "",
        photo: img(quote.querySelector('[data-testid="tweetPhoto"] img')),
      };
    }
    return post;
  }

  // 副本是空的（沒有文字也沒有任何媒體）：存的時候 X 還沒畫出影片封面或圖片（例如只有影片的貼文）
  // 連結預覽要有圖或標題才算內容（存的時候預覽可能還沒畫出來，只有空的外框）
  const thinCopy = (p) =>
    !p.text && !(p.photos && p.photos.length) && !p.video && !(p.card && (p.card.img || p.card.title)) && !p.quote;

  let limitId = null; // 目前切在哪一則（貼文 ID）
  // 這一頁清單裡（切掉的地方以上）出現過的貼文：副本裡這些不用再畫一次（虛擬清單捲走的也算）
  let liveIds = new Set();
  let liveKey = "";
  function limitFeed(section, counted) {
    const key = pageUrl().pathname + "|" + sourceKey(currentSurface()); // 對話框開著時網址會變，用原本那一頁的（見 pageUrl）
    if (key !== liveKey) {
      liveKey = key;
      liveIds = new Set();
    }
    if (!counted || !section || !budget) {
      limitId = null;
      // 額度剛關掉（或換到不算額度的地方）：上一次切掉的那一格還原
      if (section) for (const cell of section.querySelectorAll("[data-xc-limit]")) cell.removeAttribute("data-xc-limit");
      return null;
    }
    const now = Date.now();
    const wasLocked = budget.lockedUntil;
    budget = budgets[budgetKey] = normBudget(budget, now);
    let changed = wasLocked !== budget.lockedUntil;
    // 已經到上限卻還沒開始冷卻（例如滑桿調小了）：從現在開始冷卻，不然會一直卡在「到了上限、但不會重新開始」
    if (budget.count >= cap() && !budget.lockedUntil) {
      budget.lockedUntil = now + COOLDOWN_MS;
      changed = true;
    }
    const cells = cellsInOrder(section);
    const liveNow = []; // 這次檢查時切掉的地方以上的貼文
    const prevLimit = limitId;
    let cut = null;
    for (const cell of cells) {
      const art = cell.querySelector('article[data-testid="tweet"]');
      const id = art && postId(art);
      if (id && !budget.ids.includes(id)) {
        if (locked() || budget.count >= cap()) {
          cut = cell;
          limitId = id;
          break;
        }
        // 新的一輪：這一份額度上一輪的副本不要了（其他地方的留著）
        if (budget.count === 0) readPosts = readPosts.filter((p) => keyOfSource(p.src) !== budgetKey);
        try {
          readPosts.push(Object.assign(copyPost(art, id), { src: sourceKey(currentSurface()) }));
        } catch (err) {
          console.error("[Doomn't] copyPost", err);
        }
        saveReadSoon();
        budget.ids.push(id);
        if (budget.ids.length > COUNTED_ID_CAP) budget.ids.splice(0, budget.ids.length - COUNTED_ID_CAP);
        budget.count++;
        budget.lastAt = now;
        if (budget.count >= cap()) budget.lockedUntil = now + COOLDOWN_MS;
        changed = true;
      }
      if (id) liveNow.push(id);
      // 已經算過、但副本是空的或沒有頭像：貼文還在頁面上時重新抓一次。
      // X 只在貼文接近畫面時才畫頭像、影片封面和圖片；畫面下方先載入（也先算進額度）的貼文，存的時候常常還沒有（2026-11-28：100 則裡 17 則沒頭像）
      if (id && art && budget.ids.includes(id)) {
        const here = sourceKey(currentSurface());
        const i = readPosts.findIndex((p) => p.id === id && srcOf(p) === here);
        if (i >= 0 && thinCopy(readPosts[i])) {
          const again = copyPost(art, id);
          if (!thinCopy(again)) {
            readPosts[i] = Object.assign(again, { src: readPosts[i].src });
            saveReadSoon();
          }
        } else if (i >= 0 && !readPosts[i].avatar) {
          const img = own(art, '[data-testid="Tweet-User-Avatar"] img')[0];
          const src = img && img.getAttribute("src");
          if (src) {
            readPosts[i].avatar = src;
            saveReadSoon();
          }
        }
      }
      // 已經判斷過、可以顯示的格子（額度用完時，還沒判斷的格子先不顯示，見 style.css）
      const ok = id || "-";
      if (cell.getAttribute("data-xc-ok") !== ok) cell.setAttribute("data-xc-ok", ok);
    }
    if (!cut) limitId = null;
    // 「這一頁清單裡出現過」：正常往下捲時累加（上面捲走、被虛擬清單拿掉的不要又變成卡片）；
    // 切的位置變了（X 把清單整份換成新的一批）就重設成現在這些，不然換掉的貼文兩邊都看不到（2026-11-28：少了 11 則）
    if (limitId !== prevLimit) liveIds = new Set(liveNow);
    else for (const id of liveNow) liveIds.add(id);
    for (const cell of cells) {
      if (cell !== cut && cell.hasAttribute("data-xc-limit")) cell.removeAttribute("data-xc-limit");
    }
    if (cut) {
      if (!cut.hasAttribute("data-xc-limit")) cut.setAttribute("data-xc-limit", "");
      if (cut.hasAttribute("data-xc-ok")) cut.removeAttribute("data-xc-ok");
      wantCut(cut.parentElement, cut);
    }
    if (changed) saveBudget();
    return cut;
  }

  // 計數器放在 <body> 上；「這一輪看完了」放在被切掉的那一格裡
  let counter = null;
  let block = null;
  function timeText(ms) {
    return new Date(ms).toLocaleTimeString(doomntI18n.lang === "en" ? "en-US" : "zh-TW", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  }
  function renderBudget(section, surf) {
    const counted = BUDGET_SURFACES.has(surf) && (surf !== "story" || storyPostsShown);
    const cut = limitFeed(section, counted);
    const isLocked = locked();
    // 計數器：首頁在上方分頁列的右端（「+」按鈕左邊）；其他頁面的分頁列排滿了，放在中間那欄的下方正中間
    const showCounter = counted && !!budget && !isLocked && !!document.body;
    if (showCounter && !counter) {
      counter = document.createElement("div");
      counter.id = "xc-counter";
      counter.setAttribute("aria-live", "polite");
      document.body.appendChild(counter);
    }
    if (counter) {
      setClass(counter, "xc-show", showCounter);
      if (showCounter) {
        setText(counter, t("xCounter", { n: budget.count, max: cap() }));
        const list = tabList();
        const col = column();
        let left = "", top = "";
        // 首頁分頁列右端放得下才放那裡：釘選了分頁時最後一個分頁的名字會延伸到右端，計數器會壓到字（2026-11-27 量到）
        let roomy = false;
        if (isHome() && list) {
          const r = list.getBoundingClientRect();
          const x = r.right - counter.offsetWidth - 12;
          // 分頁列放不下、可以左右捲動時（釘了很多分頁）一律放下面：捲到最後時右端是分頁和捲動箭頭（2026-11-28 蓋到「News」）。
          // 放得下時，看最後一個分頁裡所有文字的最右端（主題分頁被選取時名稱前有圖示，第一個 span 不是文字）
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
    }
    renderRead(cut);
    const where = cut;
    if (where) {
      if (!block) {
        block = document.createElement("div");
        block.id = "xc-block";
        block.className = "xc-own";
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
      if (block.parentElement !== where || block.nextSibling) where.appendChild(block);
      setText(block.querySelector(".xc-title"), t("xBlockTitle"));
      setText(block.querySelector(".xc-desc"), t("xBlockDesc", { max: cap(), time: timeText(budget.lockedUntil) }));
      setText(block.querySelector(".xc-link"), t("xHeadlinesLink", { n: newsLeft() }));
      // 清單底部的倒數按鈕：冷卻中按不下去；冷卻一結束，截斷就解開，往下滑會自然接著載入（這一格也就不見了）
      setText(block.querySelector(".xc-more"), t("xMoreIn", { max: cap(), time: countdown(budget.lockedUntil) }));
    } else if (block && block.parentElement) block.remove();
    renderMore(surf);
  }

  // ---------- 在切掉的那一格畫出這一輪看過、但現在不在清單上的貼文 ----------
  let readBox = null;
  let readSig = "";
  // 這一輪算過的貼文 ID（依順序）
  function roundIds() {
    return budget && budget.count > 0 ? budget.ids.slice(-budget.count) : [];
  }
  // 補齊：這一輪算過、但沒有副本的貼文（例如這個功能做好之前算的），請背景程式（background.js）用 ID 向 X 的嵌入服務查回內容
  const backfillFailed = new Set(); // 這一頁已經查過的 ID（成功或失敗都只查一次）
  let backfilling = false;
  async function backfill(ids, src) {
    if (backfilling || dead) return;
    backfilling = true;
    try {
      for (const id of ids) {
        const have = findCopy(src, id);
        const need = !have || thinCopy(have) || !have.avatar;
        if (!need || backfillFailed.has(copyKey(src, id))) continue;
        const res = await new Promise((resolve) => {
          try {
            chrome.runtime.sendMessage({ type: "xTweet", id }, (r) => resolve(chrome.runtime.lastError ? null : r));
          } catch {
            resolve(null);
          }
        });
        backfillFailed.add(copyKey(src, id)); // 每個來源的每一則只查一次（查回來也是空的，就不要一直查）
        const post = res && res.ok && res.tweet ? Object.assign(postFromApi(id, res.tweet), { src }) : null;
        if (post) {
          // 空的副本：換成查回來的內容（保留社交標示，例如「某某轉推了」）。
          // 等查詢的時候副本清單可能被整份換新（其他分頁或自己的寫入同步回來），所以在當下用來源 + ID 重新找位置
          if (have) post.social = have.social || "";
          const k = readPosts.findIndex((p) => p.id === id && srcOf(p) === src);
          // 副本有內容、只是沒頭像：只補頭像，其他照舊
          if (k >= 0 && !thinCopy(readPosts[k])) readPosts[k].avatar = readPosts[k].avatar || post.avatar;
          else if (k >= 0) readPosts[k] = post;
          else readPosts.push(post);
          saveReadSoon();
          update();
        }
      }
    } finally {
      backfilling = false;
    }
  }
  // 嵌入服務的格式 → 副本的格式（同 copyPost）
  function decode(html) {
    return new DOMParser().parseFromString(html || "", "text/html").documentElement.textContent;
  }
  function apiText(j) {
    const chars = Array.from(j.text || "");
    const r = j.display_text_range || [0, chars.length];
    return decode(chars.slice(r[0], r[1]).join(""));
  }
  function apiMedia(j) {
    const media = j.mediaDetails || [];
    return {
      photos: media.filter((m) => m.type === "photo").map((m) => m.media_url_https).filter(Boolean).slice(0, 4),
      video: (media.find((m) => m.type !== "photo") || {}).media_url_https || "",
    };
  }
  function postFromApi(id, j) {
    const u = j.user || {};
    const m = apiMedia(j);
    const post = {
      id,
      handle: u.screen_name || "",
      name: u.name || u.screen_name || "",
      avatar: u.profile_image_url_https || "",
      time: j.created_at ? new Date(j.created_at).toISOString() : "",
      social: "",
      text: apiText(j),
      photos: m.photos.length ? m.photos : m.video ? [m.video] : [],
      video: m.video,
    };
    const bv = j.card && j.card.binding_values;
    if (bv) {
      const v = (k) => bv[k] && (bv[k].string_value || (bv[k].image_value && bv[k].image_value.url));
      post.card = { img: v("thumbnail_image_large") || v("summary_photo_image_large") || "", href: j.card.url || "", title: v("title") || "" };
    }
    const q = j.quoted_tweet;
    if (q) {
      const qm = apiMedia(q);
      post.quote = {
        name: (q.user && q.user.name) || "",
        handle: (q.user && q.user.screen_name) || "",
        text: apiText(q),
        photo: qm.photos[0] || qm.video || "",
      };
    }
    return post;
  }
  // 同一個帳號的頭像（從所有副本裡找）：沒存到頭像的卡片先借用
  let avatarOf = new Map();
  function renderRead(cut) {
    avatarOf = new Map(readPosts.filter((p) => p.avatar && p.handle).map((p) => [p.handle, p.avatar]));
    // 依這一輪原本的順序；只畫在這個地方看過的（主題分頁不要出現為你推薦的貼文）；這一頁清單裡出現過的不重複畫
    const order = roundIds();
    const src = sourceKey(currentSurface());
    if (cut) {
      // 沒有副本的（只有為你推薦會有：這個功能之前算的）和空的副本，用 ID 查回內容
      // 這個來源沒有副本的：只有為你推薦會這樣（這個功能之前算的，當時只有 ID）
      const missing = order.filter((id) => {
        if (backfillFailed.has(copyKey(src, id))) return false;
        const p = findCopy(src, id);
        // 沒頭像的：先借同一個帳號其他副本的頭像（下面 avatarOf），借不到才查
        return p ? thinCopy(p) || (!p.avatar && !avatarOf.has(p.handle)) : src === "foryou";
      });
      if (missing.length) backfill(missing, src);
    }
    const mine = new Map(readPosts.filter((p) => srcOf(p) === src).map((p) => [p.id, p]));
    const ordered = order.length ? order.map((id) => mine.get(id)).filter(Boolean) : [...mine.values()];
    const posts = cut ? ordered.filter((p) => !liveIds.has(p.id)) : [];
    if (!posts.length) {
      if (readBox && readBox.parentElement) readBox.remove();
      readSig = "";
      return;
    }
    if (!readBox) {
      readBox = document.createElement("div");
      readBox.className = "xc-own xc-read";
      readBox.addEventListener("click", (e) => e.stopPropagation()); // 不要觸發 X 那一格原本的點擊（打開貼文）
    }
    const sig = doomntI18n.lang + "|" + readVersion + "|" + posts.map((p) => p.id).join(",");
    if (sig !== readSig) {
      readSig = sig;
      readBox.replaceChildren(readHeader(posts.length), ...posts.map(readCard));
    }
    if (readBox.parentElement !== cut) cut.insertBefore(readBox, cut.firstChild);
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  function readHeader(n) {
    return el("div", "xc-read-title", t("xReadTitle", { n }));
  }
  function readImg(src, cls) {
    const i = el("img", cls);
    i.src = src;
    i.loading = "lazy";
    i.alt = "";
    return i;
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
  function readCard(p) {
    const a = el("a", "xc-read-post");
    // 讀不到帳號名稱時用 /i/status/<ID>（X 會自己轉到正確的網址）：不然網址變成「//status/…」，會被當成連到別的網站
    a.href = (p.handle ? "/" + p.handle : "/i") + "/status/" + p.id;
    if (p.social) a.appendChild(el("div", "xc-read-social", p.social));
    const row = el("div", "xc-read-row");
    const avatar = p.avatar || avatarOf.get(p.handle);
    row.appendChild(avatar ? readImg(avatar, "xc-read-avatar") : el("div", "xc-read-avatar"));
    const body = el("div", "xc-read-body");
    const head = el("div", "xc-read-head");
    head.append(el("span", "xc-read-name", p.name), el("span", "xc-read-meta", "@" + p.handle + (p.time ? " · " + ago(p.time) : "")));
    body.appendChild(head);
    if (p.text) body.appendChild(el("div", "xc-read-text", p.text));
    const media = p.photos && p.photos.length ? p.photos : p.video ? [p.video] : [];
    if (media.length) {
      const grid = el("div", "xc-read-media xc-n" + media.length);
      for (const src of media) grid.appendChild(readImg(src));
      // 播放符號用 CSS 畫（不用「▶」字元：開了 Twemoji 時它會被畫成藍色方塊的表情符號）
      if (p.video) grid.appendChild(el("div", "xc-read-play"));
      body.appendChild(grid);
    }
    if (p.card && (p.card.img || p.card.title)) {
      const c = el("div", "xc-read-card");
      if (p.card.img) c.appendChild(readImg(p.card.img));
      if (p.card.title) c.appendChild(el("div", "xc-read-card-title", p.card.title));
      body.appendChild(c);
    }
    if (p.quote) {
      const q = el("div", "xc-read-quote");
      q.appendChild(el("div", "xc-read-head", ""));
      q.firstChild.append(el("span", "xc-read-name", p.quote.name), el("span", "xc-read-meta", p.quote.handle ? "@" + p.quote.handle : ""));
      if (p.quote.text) q.appendChild(el("div", "xc-read-text", p.quote.text));
      if (p.quote.photo) q.appendChild(readImg(p.quote.photo, "xc-read-quote-img"));
      body.appendChild(q);
    }
    row.appendChild(body);
    a.appendChild(row);
    return a;
  }

  // ---------- 取代 X 的「顯示 N 則新貼文」按鈕 ----------
  // X 原本的按鈕（[role="status"] 裡的 button，內容有 pillLabel）一律藏起來（style.css）：按了會在最上面放一批新貼文，
  // 額度用完時它們都沒算過，清單就從最上面切掉，看過的貼文全部不見。
  // 改成：這一輪用完時，動態最上面浮著一顆「50 則新貼文 H:MM:SS 後開放」的倒數按鈕（按不下去）；
  // 冷卻結束後變成「載入 50 則新貼文」，按了才載入（點 X 自己的新貼文按鈕和左側「首頁」，捲回最上面），然後按鈕消失。
  // 這一輪還沒用完時不顯示（繼續往下滑就好）。只在首頁的為你推薦和主題分頁（X 的新貼文按鈕只出現在首頁）。
  let moreBtn = null;
  let moreOffered = null; // 這一頁看到過「用完了」的那一份額度：冷卻結束後在那裡提供「載入 N 則」，按了才收起來
  function countdown(until) {
    const sec = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s2 = sec % 60;
    const p2 = (n) => String(n).padStart(2, "0");
    return h + ":" + p2(m) + ":" + p2(s2);
  }
  function loadMore() {
    moreOffered = null;
    const col = column();
    const pill = col && col.querySelector('[role="status"] button');
    if (pill) pill.click();
    const home = document.querySelector('a[data-testid="AppTabBar_Home_Link"]');
    if (home) home.click();
    window.scrollTo(0, 0);
  }
  function renderMore(surf) {
    const onHome = surf === "foryou" || surf === "curated";
    const isLocked = locked();
    if (onHome && isLocked) moreOffered = budgetKey;
    if (!onHome) moreOffered = null;
    // 只在用完的那一份額度的地方顯示（為你推薦用完了，切到主題分頁不顯示）
    const show = onHome && moreOffered === budgetKey && !!budget && !!document.body;
    if (!show) {
      if (moreBtn) setClass(moreBtn, "xc-show", false);
      return;
    }
    if (!moreBtn) {
      moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.id = "xc-more-top";
      moreBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!locked()) loadMore();
        update();
      });
      document.body.appendChild(moreBtn);
    }
    setClass(moreBtn, "xc-show", true);
    moreBtn.disabled = isLocked;
    setText(moreBtn, isLocked ? t("xMoreIn", { max: cap(), time: countdown(budget.lockedUntil) }) : t("xLoadMore", { max: cap() }));
    // 位置：分頁列下面、中間那欄的正中間（X 原本那顆按鈕的位置）
    const list = tabList();
    const col = column();
    if (list && col) {
      const r = list.getBoundingClientRect();
      const c = col.getBoundingClientRect();
      const left = Math.round(c.left + (c.width - moreBtn.offsetWidth) / 2) + "px";
      const top = Math.round(Math.max(r.bottom, 0) + 12) + "px";
      if (moreBtn.style.left !== left) moreBtn.style.left = left;
      if (moreBtn.style.top !== top) moreBtn.style.top = top;
    }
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

  // ---------- 「追蹤中」：紅線與「你已經看完了」 ----------
  // 紅線畫在第一則「上次以前看過」的貼文上方（那一格加上 data-xc-line，線是 CSS 的 ::before）。
  // 紅線以下：每一格都是絕對定位，藏起來會留下一大片空白，所以改成把容器高度裁到紅線那一格為止，
  // 那一格本身的內容藏起來，換成「你已經看完了」和「顯示較舊的貼文」按鈕。
  let lineId = null; // 這一次紅線所在的貼文 ID
  let showOlder = false; // 按了「顯示較舊的貼文」
  let caught = null;
  function resetFollowingView() {
    lineId = null;
    showOlder = false;
  }
  function caughtUpBox() {
    if (!caught) {
      caught = document.createElement("div");
      caught.className = "xc-caughtup";
      caught.innerHTML = '<div class="xc-title"></div><div class="xc-desc"></div><button type="button"></button>';
      caught.querySelector("button").addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        showOlder = true;
        update();
      });
      // 這一格原本整格都可以點（點了會打開貼文），訊息上的點擊不要傳出去
      caught.addEventListener("click", (e) => e.stopPropagation());
    }
    setText(caught.querySelector(".xc-title"), t("xCaughtTitle"));
    setText(caught.querySelector(".xc-desc"), t("xCaughtDesc"));
    setText(caught.querySelector("button"), t("xShowOlder"));
    return caught;
  }
  function renderFollowing(section, surf) {
    const on = surf === "following" && !!section && !!prevSeen && prevSeen.size > 0;
    const cells = section ? cellsInOrder(section) : [];
    let lineCell = null;
    if (on) {
      if (!lineId) {
        // 由上往下第一則上次看過的（虛擬清單是從上面開始放的，第一次找到的就是最上面那則）
        for (const cell of cells) {
          const art = cell.querySelector('article[data-testid="tweet"]');
          const id = art && postId(art);
          if (id && prevSeen.has(id)) {
            lineId = id;
            break;
          }
        }
      }
      if (lineId) {
        lineCell = cells.find((cell) => {
          const art = cell.querySelector('article[data-testid="tweet"]');
          return art && postId(art) === lineId;
        });
      }
    }
    for (const cell of cells) {
      if (cell !== lineCell && cell.hasAttribute("data-xc-line")) cell.removeAttribute("data-xc-line");
    }
    const hide = on && !!lineId && !showOlder;
    if (lineCell) {
      if (!lineCell.hasAttribute("data-xc-line")) lineCell.setAttribute("data-xc-line", "");
      setClass(lineCell, "xc-cut", hide);
      if (hide) {
        const box = caughtUpBox();
        if (box.parentElement !== lineCell) lineCell.appendChild(box);
      }
    }
    if (caught && caught.parentElement && (!hide || caught.parentElement !== lineCell)) caught.remove();
    // 容器高度裁到紅線那一格的底部；那一格暫時不在頁面上（捲到很上面時）就維持上次的高度
    const list = cells[0] && cells[0].parentElement;
    if (hide && list) wantCut(list, lineCell);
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
  const EMOJI_PHOTO = "\u{1F5BC}\uFE0F";
  const EMOJI_VIDEO = "\u{1F3AC}";
  const EMOJI_LINK = "\u{1F517}";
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

  // ---------- 貼文清單分頁（跟 YouTube 訂閱內容一樣） ----------
  // 首頁每個分頁、個人頁、列表、搜尋結果：每頁 pageSize 則貼文，清單最後是「← 上一頁　第 N 頁　下一頁 →」，不再無限往下滑。
  // X 的清單是虛擬清單（每一格絕對定位，離畫面遠的格子會被拿掉），不能把前幾頁的格子藏起來（高度變 0 會讓 X 一直載入，見 style.css）。
  // 做法：
  //   - 下面：跟額度、紅線一樣把容器高度裁到這一頁最後一則的底部（wantCut），頁面捲不下去，X 也就不會再往下載入。
  //   - 上面：容器往上移（margin-top 負的這一頁開始的位置），再用 clip-path 切掉移到上面的部分。
  //     X 的虛擬清單是看格子實際在畫面上的位置決定要畫哪些（2026-12-01 量過：往上移 8000px 後，畫面裡畫出來的是 8000px 那一段），所以照常運作。
  // 每一則的位置（translateY）和高度在它出現時記下來（離開畫面被拿掉後還知道在哪裡），依位置排出順序、算出每一頁的上下界。
  // X 把清單換成新的一批（按了 X 的「顯示 N 則新貼文」、重新整理）時，最上面那一則會變：回到第 1 頁重新記。
  // 頁數記在這個分頁的記憶體裡：點進貼文再回上一頁還在同一頁；重新整理回到第 1 頁。
  let pageSize = PAGE_SIZE;
  function normPageSize(v) {
    return Math.min(PAGE_MAX, Math.max(PAGE_MIN, Math.round(+v) || PAGE_SIZE));
  }
  // 清單（pageKey）→ { page, first: 最上面那一則, seq: [ID（依出現的先後）], known: Set, tops: Map(ID → 上緣), bottoms: Map(ID → 下緣), shownPage }
  const pageStates = new Map();
  const freshPages = () => ({ page: 0, first: null, seq: [], known: new Set(), tops: new Map(), bottoms: new Map(), shownPage: -1, settling: 0 });
  const PAGE_SETTLE_MS = 1500;
  const setAttr = (el, name, on) => {
    if (el.hasAttribute(name) !== on) el.toggleAttribute(name, on);
  };
  // 個人頁：網址是 /帳號 或 /帳號/with_replies 等，而且頁面上有個人頁的名稱區塊（/explore、/notifications 等沒有）。
  // /帳號/media 是圖片格狀，不分頁
  const PROFILE_RE = /^\/[A-Za-z0-9_]{1,15}(\/(with_replies|reposts|highlights|articles|superfollows))?\/?$/;
  function pageKey() {
    const u = pageUrl();
    const path = u.pathname;
    if (path === "/home") {
      const list = tabList();
      const tabs = list ? [...list.querySelectorAll('[role="tab"]')] : [];
      const i = tabs.findIndex((el) => el.getAttribute("aria-selected") === "true");
      if (i < 0) return null;
      return "home|" + i + "|" + (topicKey(tabs[i]) || "");
    }
    if (path === "/search") return "search|" + u.search;
    if (/^\/i\/lists\/\d+\/?$/.test(path)) return "list|" + path;
    if (PROFILE_RE.test(path) && column() && column().querySelector('[data-testid="UserName"]')) return "profile|" + path;
    return null;
  }
  let pager = null;
  let pagedList = null; // 目前移動過的容器（換頁面時還原）
  function clearPageShift() {
    if (pagedList) {
      pagedList.removeAttribute("data-xc-page");
      pagedList.removeAttribute("data-xc-settling");
      pagedList.style.removeProperty("--xc-page-top");
      pagedList = null;
    }
  }
  function renderPages() {
    const key = pageKey();
    const section = key ? timelineSection() : null;
    const cells = section ? cellsInOrder(section) : [];
    const list = cells[0] && cells[0].parentElement;
    if (!list) {
      clearPageShift();
      if (pager && pager.parentElement) pager.remove();
      return;
    }
    let st = pageStates.get(key);
    if (!st) pageStates.set(key, (st = freshPages()));
    // 清單被換成新的一批：最上面那一格在頁面上、而且第一則貼文不一樣了
    if (cellTop(cells[0]) < 1) {
      const firstArt = cells.map((c) => c.querySelector('article[data-testid="tweet"]')).find(Boolean);
      const first = firstArt && postId(firstArt);
      if (first) {
        if (st.first && first !== st.first) pageStates.set(key, (st = freshPages()));
        st.first = first;
      }
    }
    // 順序用「第一次出現的先後」，不要每次依記下的位置重新排：
    // 位置是在不同時間記的（X 之後會重新量高度），重新排的話順序會變，第 N 則換成別則，這一頁的上下界跟著跳（2026-12-02 量到）。
    // X 只會往下載入新的格子（換成新的一批時上面會重設），所以新出現的依位置排好接在最後面就對了
    const fresh = [];
    const mounted = new Set();
    const shifts = []; // 畫面上的貼文跟上次記下的位置差多少（X 重新量了上面貼文的高度）
    for (const cell of cells) {
      const art = cell.querySelector('article[data-testid="tweet"]');
      const id = art && postId(art);
      if (!id) continue;
      const top = cellTop(cell);
      mounted.add(id);
      if (st.tops.has(id)) shifts.push(top - st.tops.get(id));
      st.tops.set(id, top);
      st.bottoms.set(id, Math.ceil(top + cell.offsetHeight));
      if (!st.known.has(id)) {
        st.known.add(id);
        fresh.push([top, id]);
      }
    }
    fresh.sort((a, b) => a[0] - b[0]);
    for (const [, id] of fresh) st.seq.push(id);
    const seq = st.seq;
    const n = pageSize;
    // 頁數超過已經載入的範圍（例如每頁的則數調大了）：退回最後一個有貼文的頁
    while (st.page > 0 && seq.length <= st.page * n) st.page--;
    // 這一頁從第一則的上緣開始、到最後一則的下緣為止（兩頁之間的推薦追蹤等格子不顯示）
    const startId = st.page > 0 ? seq[st.page * n] : null;
    // 第一則不在頁面上（剛按「上一頁」回到很前面的頁）：記下的位置是之前量的，X 後來重新量過上面的貼文就不準了
    // （2026-12-02：差了 1242px，X 畫出那一則後才修正，畫面跳一大段）。
    // 先用「畫面上的貼文平均移動了多少」推估，等它出現在頁面上再用實際位置
    if (startId && !mounted.has(startId) && shifts.length) {
      const sorted = shifts.slice().sort((a, b) => a - b);
      const shift = sorted[Math.floor(sorted.length / 2)];
      if (Math.abs(shift) > 1) {
        st.tops.set(startId, st.tops.get(startId) + shift);
        st.bottoms.set(startId, st.bottoms.get(startId) + shift);
      }
    }
    // 換頁後到第一則出現在頁面上之前（最多 PAGE_SETTLE_MS），清單先不顯示，不讓還沒對準的內容閃一下
    if (st.settling && (!startId || mounted.has(startId) || Date.now() - st.settling > PAGE_SETTLE_MS)) st.settling = 0;
    setAttr(list, "data-xc-settling", !!st.settling);
    const start = startId ? st.tops.get(startId) || 0 : 0;
    const full = seq.length >= (st.page + 1) * n;
    if (full) wantCut(list, st.bottoms.get(seq[(st.page + 1) * n - 1]));
    // 上面：往上移到這一頁開始的位置
    if (pagedList && pagedList !== list) clearPageShift();
    if (start > 0) {
      // 同一頁裡開始的位置變了（X 重新量了上一頁的貼文高度，這一頁第一則跟著上下移）：
      // 容器跟著移，同時把捲動位置反方向調整同樣的距離，畫面上的貼文才不會跳。
      // （瀏覽器自己的捲動錨定不會幫忙：容器的 margin 改變時捲動錨定會暫停）
      const prev = st.shownPage === st.page && pagedList === list ? parseFloat(list.style.getPropertyValue("--xc-page-top")) : NaN;
      pagedList = list;
      if (!list.hasAttribute("data-xc-page")) list.setAttribute("data-xc-page", "");
      const v = start + "px";
      if (list.style.getPropertyValue("--xc-page-top") !== v) {
        list.style.setProperty("--xc-page-top", v);
        if (prev > 0 && window.scrollY > 0 && !st.settling) window.scrollBy(0, -(start - prev));
      }
    } else clearPageShift();
    st.shownPage = st.page;
    // 分頁按鈕：放在清單（section）後面；這一頁還在載入、而且是第 1 頁時不顯示
    if (!pager) {
      pager = document.createElement("nav");
      pager.id = "xc-pager";
      pager.className = "xc-own";
      pager.innerHTML = '<button type="button" data-go="-1"></button><span></span><button type="button" data-go="1"></button>';
      pager.addEventListener("click", (e) => {
        e.stopPropagation();
        const btn = e.target.closest("button[data-go]");
        if (!btn || btn.disabled) return;
        const s2 = pageStates.get(pageKey());
        if (!s2) return;
        s2.page = Math.max(0, s2.page + Number(btn.dataset.go));
        s2.settling = s2.page > 0 ? Date.now() : 0;
        setTimeout(update, PAGE_SETTLE_MS + 50); // 時間到一定要再檢查一次，清單才不會一直藏著
        update();
        window.scrollTo({ top: 0, behavior: "instant" });
        // 本來就在最上面時捲動位置沒變、不會有 scroll 事件，X 不知道要畫新的那一段，畫面一片空白（2026-12-02 量到）：自己發一個
        window.dispatchEvent(new Event("scroll"));
        requestAnimationFrame(() => window.dispatchEvent(new Event("scroll")));
      });
    }
    const show = full || st.page > 0;
    if (pager.hidden !== !show) pager.hidden = !show;
    const [prev, label, next] = pager.children;
    if (prev.disabled !== (st.page === 0)) prev.disabled = st.page === 0;
    if (next.disabled !== !full) next.disabled = !full;
    setText(prev, t("prev"));
    setText(label, t("page", { n: st.page + 1 }));
    setText(next, t("next"));
    if (section.nextElementSibling !== pager) section.after(pager);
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
    // xc-trend：趨勢的貼文頁（首頁、故事頁的封鎖規則另外寫在 style.css）
    setClass(root, "xc-trend", surf === "trend");
    setClass(root, "xc-story", surf === "story");
    // 對話框（發文、看圖）開著：自己的浮動元素（計數器、倒數按鈕）不要蓋在對話框上面（style.css）
    setClass(root, "xc-modal", modalOpen());
    setClass(root, "xc-wide", isWide());
    widenColumn();
    if (budgets) setClass(root, "xc-blocked", locked()); // 額度關掉時 budget 是 null，不會鎖
    // 進入「追蹤中」（整頁載入、從別的分頁或頁面切過來）：拍一張「上次看過」的快照
    const inFollowing = surf === "following";
    if (inFollowing && lastSurface !== "following") {
      resetFollowingView();
      enterFollowing();
    }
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
    const section = surf && surf !== "explore" ? timelineSection() : null;
    observeArticles(section);
    renderStory(surf);
    renderBudget(section, surf);
    renderFollowing(section, surf);
    renderExplore(surf);
    renderSidebar();
    renderPostPage();
    renderPages();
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
