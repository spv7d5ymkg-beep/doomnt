// X（x.com）：用 X 自己的清單，加上分頁、不顯示圖片和影片（3.0.0 起；使用者 2026-12-10 決定，2.57～2.83 是 Doomn't 自己畫清單）。
// 1. 首頁：清單完全由 X 排，x/hook.js 一次只給 X 10 或 30 則，底下是「再看 N 則」（等 5 秒）。見 homeFeed。
//    其他清單（個人頁、搜尋、列表、書籤、新聞故事）2026-12-17 起也一樣。syncPages 裡的舊分頁程式已經用不到。
// 2. 清單和回覆裡的圖片、影片、連結大圖不顯示，換成時間後面的小標籤（img vid link）；點進貼文是模糊的，點圖片再等 5 秒才看得到。
// 3. 「追蹤中」：上次看到的地方畫一條線，線下的舊貼文變淡。
// 4. 翻譯：簡體在本機轉成繁體，其他看不懂的語言用 Grok 翻譯。
// 5. Explore、趨勢、新聞故事照 X 原本的樣子；貼文頁回覆下面的推薦貼文（Discover more）拿掉。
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
  const MORE_WAIT_S = 5; // 首頁的「再看 N 則」要等幾秒（2026-12-11 改成 20，2026-12-17 使用者要改回 5）
  const VISIBLE_RATIO = 0.5; // 「追蹤中」：貼文至少這個比例在畫面裡才算看過
  const DWELL_MS = 1000; // 而且要停留這麼久
  const SEEN_ID_CAP = 500; // 「追蹤中」最多記住幾則看過的貼文
  const VISIT_GAP_MS = 30 * 60 * 1000; // 「追蹤中」隔這麼久沒看才算新的一次（重新整理、點進貼文再回來都還是同一次）
  const HEARTBEAT_MS = 30 * 1000; // 停在「追蹤中」時多久記一次「最近還在看」
  const PAGE_TOP = 52; // 換頁後清單開頭離畫面頂端多遠（個人頁的標題列高 53px；再多的話，上面分頁列的藍線會露出來）

  const root = document.documentElement;
  // 一開始就加：等第一次檢查才加的話，右欄會先閃一下（判斷同 isWide）
  if (!/^\/(home|messages|i\/chat)(\/|$)/.test(location.pathname)) root.classList.add("xc-wide");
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

  // ---------- 讀取設定，並跟著其他分頁的變動 ----------
  try {
    // 2.59 以前的額度、批次、新聞上限：不用了，清掉
    chrome.storage.local.remove(["xBudgets", "xBudget", "xLimits", "xLimitsOn", "xNews", "xRead", "xFeedCache", "xFeedCache:" + ACCOUNT]);
    for (const k of ["doomntXLocks", "doomntXNoLimits", "doomntXNewsFull", "doomntXLockedUntil"]) localStorage.removeItem(k);
  } catch {}
  try {
    const want = { [KEY_FOLLOWING]: null, xFollowing: null, xPageSize: PAGE_SIZE, xNoAlgo: true, xHideDrawers: true, xTrCache: null, xKnownLangs: null, xTrPause: 0 };
    chrome.storage.local.get(want, (r) => {
      if (chrome.runtime.lastError) return;
      setPageSize(r.xPageSize);
      setNoAlgo(r.xNoAlgo !== false);
      setClass(root, "xc-hide-drawers", r.xHideDrawers !== false);
      loadTr(r.xTrCache);
      setKnownLangs(r.xKnownLangs);
      pauseTr(+r.xTrPause || 0, false);
      // 舊的不分帳號的資料：這個帳號還沒有自己的，就接手；沒登入（ACCOUNT 是空的）不接手
      const oldF = ACCOUNT && !r[KEY_FOLLOWING] ? r.xFollowing : null;
      following = normFollowing(r[KEY_FOLLOWING] || oldF);
      if (ACCOUNT && r.xFollowing) {
        if (oldF) store({ [KEY_FOLLOWING]: oldF });
        chrome.storage.local.remove("xFollowing");
      }
      if (surface === "following") enterFollowing();
      update();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.xPageSize) {
        setPageSize(changes.xPageSize.newValue);
        update();
      }
      if (changes.xNoAlgo) {
        setNoAlgo(changes.xNoAlgo.newValue !== false);
        update();
      }
      if (changes.xTrPause) pauseTr(+changes.xTrPause.newValue || 0, false);
      if (changes.xKnownLangs && setKnownLangs(changes.xKnownLangs.newValue)) {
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
  // 右欄整個拿掉、中間那欄加寬（style.css 的 html.xc-wide）；私訊是另一種版面（右邊是對話內容），不動。
  // 首頁留著右欄（今日新聞、正在發生等，使用者 2026-12-11 要回來的）
  const isWide = () => !/^\/(home|messages|i\/chat)(\/|$)/.test(pageUrl().pathname);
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

  // ---------- 「追蹤中」看到一則貼文：至少一半在畫面裡、停留 1 秒 ----------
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
    const art = surface === "following" && el.querySelector('article[data-testid="tweet"]');
    const id = art && postId(art);
    if (id) markFollowingSeen(id, Date.now());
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

  // ---------- 跟 x/hook.js 說話（X 的頁面環境，Grok 翻譯用） ----------
  const FETCH_TIMEOUT_MS = 20000;
  const pendingFetch = new Map();
  let fetchSeq = 0;
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.dx !== "translated") return;
    const cb = pendingFetch.get(e.data.id);
    if (cb) {
      pendingFetch.delete(e.data.id);
      cb(e.data);
    }
  });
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
    schedule();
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
  // ---------- 譯文放進 X 自己的貼文 ----------
  // X 的 [data-testid="tweetText"]（X 有給 lang）：原文藏起來（data-xc-tr），後面放一個 div 寫譯文，底下「由日文翻譯 · 顯示原文」。
  // 只翻畫出來的貼文自己的內文，引用的貼文不翻（拿不到它的 ID）。簡體 → 繁體另外在本機轉（convertNative）
  const showOrig = new Set(); // 按過「顯示原文」的貼文 ID
  function langName(l) {
    try {
      return new Intl.DisplayNames([doomntI18n.lang === "en" ? "en" : "zh-TW"], { type: "language" }).of(l);
    } catch {
      return l;
    }
  }
  // Grok 的譯文裡 < > & 是 HTML 寫法（&gt; 等，2026-12-10 看到）
  const ENTITY = { lt: "<", gt: ">", amp: "&", quot: '"', "#39": "'" };
  const unescapeTr = (x) => x.replace(/&(lt|gt|amp|quot|#39);/g, (_, k) => ENTITY[k]);
  function translateNative(arts) {
    for (const art of arts || document.querySelectorAll('article[data-testid="tweet"]')) {
      const text = own(art, '[data-testid="tweetText"]')[0];
      const id = text && postId(art);
      const next = text && text.nextElementSibling;
      const box = next && next.classList.contains("xc-tr") ? next : null;
      const p = id && { id, text: text.textContent, lang: text.getAttribute("lang") || "" };
      const to = p && text.dataset.xcS2t !== "1" ? trTarget(p) : null;
      const tr = to && !/^zh-/.test(to) ? trCache.get(id) : null;
      const grok = to && to !== "zh-TW" && !tr;
      if (grok) requestTr(p);
      const out = tr ? unescapeTr(tr.text) : "";
      const flat = (x) => x.replace(/\s+/g, "").toLowerCase();
      // 譯文和原文一樣：X 把語言判錯了（例如把英文短句當成印尼文），不用顯示
      if (!tr || flat(out) === flat(p.text)) {
        if (box) box.remove();
        if (text) text.removeAttribute("data-xc-tr");
        continue;
      }
      const orig = showOrig.has(id);
      const sig = [id, orig, doomntI18n.lang, out.length].join("|");
      if (text.hasAttribute("data-xc-tr") === orig) text.toggleAttribute("data-xc-tr", !orig);
      if (box && box.dataset.sig === sig) continue;
      const b = el("div", "xc-tr");
      b.dataset.sig = sig;
      if (!orig) b.appendChild(el("div", "xc-tr-text", out));
      const note = el("button", "xc-tr-note", orig ? t("xShowTranslation") : t("xTranslated", { lang: langName(tr.from) }) + " · " + t("xShowOriginal"));
      note.type = "button";
      note.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (orig) showOrig.delete(id);
        else showOrig.add(id);
        update();
      });
      b.appendChild(note);
      if (box) box.replaceWith(b);
      else text.after(b);
    }
  }

  // ---------- 哪些地方的清單要分頁 ----------
  // 個人頁：網址是 /帳號 或 /帳號/with_replies 等，而且頁面上有個人頁的名稱區塊（/explore、/notifications 等沒有）。/帳號/media 的影片清單也分頁；照片是格狀，沒有貼文 ID，自然不分頁
  const GLOBAL_RE = /^\/i\/jf\/global-trending\//;
  const PROFILE_RE = /^\/[A-Za-z0-9_]{1,15}(\/(with_replies|reposts|media|highlights|articles|superfollows))?\/?$/;
  function viewInfo() {
    const u = pageUrl();
    const p = u.pathname;
    if (p === "/home") {
      const list = tabList();
      if (!list) return null;
      const i = [...list.querySelectorAll('[role="tab"]')].findIndex((x) => x.getAttribute("aria-selected") === "true");
      if (i < 0 || (i === 0 && noAlgo)) return null; // 關掉演算法推薦：update() 會切到「追蹤中」
      return { key: "home|" + i, home: true, following: i === 1 };
    }
    if (storyId()) return { key: "story|" + p };
    if (GLOBAL_RE.test(p)) return { key: "global|" + p };
    if (p === "/search") {
      const f = u.searchParams.get("f") || "";
      if (/^(user|media|lists)$/.test(f)) return null; // 帳號、圖片、列表的搜尋結果不是貼文清單
      return { key: "search|" + (u.searchParams.get("q") || "") + "|" + f };
    }
    // 書籤：X 搬到 /i/history 了，跟「喜歡的」放在同一頁，用分頁分開（2026-12-11）
    if (/^\/i\/history\/?/.test(p)) {
      const list = tabList();
      const i = list ? [...list.querySelectorAll('[role="tab"]')].findIndex((x) => x.getAttribute("aria-selected") === "true") : -1;
      return i < 0 ? null : { key: "history|" + p + u.search + "|" + i };
    }
    if (/^\/i\/(lists\/\d+|bookmarks)/.test(p)) return { key: "list|" + p };
    const col = column();
    if (PROFILE_RE.test(p) && col && col.querySelector('[data-testid="UserName"]')) return { key: "profile|" + p.replace(/\/$/, "").toLowerCase() };
    return null;
  }

  // ---------- 分頁：X 自己的清單，一次只露出一頁 ----------
  // X 的清單是虛擬清單（格子 position: absolute + translateY，離畫面遠的會被拿掉），所以不動任何格子，只動裝格子的容器（L）：
  // 往上移到這一頁的第一則（負的 margin-top），用 clip-path 切掉上面、高度加 overflow: clip 切掉下面（style.css 的 [data-xc-page]）。
  // X 看的是容器在畫面上的位置，照樣畫出畫面裡的那一段；頁面到底了就不再往下載入。
  // 每個地方一份狀態：{ key, page, order: 貼文 ID（由上往下）, top: ID → 在容器裡的位置, bottom: 最後一則的底, y: 點進貼文前的捲動位置 }
  let pageSize = PAGE_SIZE;
  function normPageSize(v) {
    const n = Math.round(+v) || PAGE_SIZE;
    return n > 20 ? PAGE_SIZES[1] : PAGE_SIZES[0];
  }
  function setPageSize(v) {
    pageSize = normPageSize(v);
    try {
      localStorage.setItem("doomntXPageSize", String(pageSize)); // x/hook.js 用
    } catch {}
  }
  const views = new Map();
  let shown = null; // 目前的地方
  let popAt = 0; // 最近一次按上一頁／下一頁的時間
  window.addEventListener("popstate", (e) => {
    if (e.isTrusted) popAt = Date.now();
  });
  function idIn(cell) {
    const art = cell.querySelector('article[data-testid="tweet"]');
    return art ? postId(art) : null;
  }
  // 看一遍畫面上的格子，更新 order、top
  function scanCells(v, list) {
    const seen = [];
    const ids = new Set();
    for (const cell of cellsInOrder(list)) {
      const id = idIn(cell);
      if (!id || ids.has(id)) continue; // 推廣貼文等沒有 ID；同一則出現兩次只算上面那則
      ids.add(id);
      seen.push({ id, cell, top: cellTop(cell) });
    }
    if (!seen.length) return seen;
    const known = seen.filter((s) => v.top.has(s.id));
    const first = v.order[0];
    const firstAt = seen.findIndex((s) => s.id === first);
    // 最上面多了新貼文（按了「顯示 N 則貼文」），或整份清單換掉了（重新整理）：從第 1 頁重新算
    if (v.order.length && (firstAt > 0 || (!known.length && seen[0].top < v.top.get(first) + 1))) {
      v.order = [];
      v.top.clear();
      v.page = 0;
    }
    const last = v.order[v.order.length - 1];
    const lastSeen = seen.find((s) => s.id === last);
    let floor = last === undefined ? -1 : lastSeen ? lastSeen.top : v.top.get(last);
    // 畫面上最下面那則已知的貼文移動了多少：它下面、不在畫面上的都跟著移
    const low = known.length && v.order.length ? known[known.length - 1] : null;
    const shift = low ? low.top - v.top.get(low.id) : 0;
    if (shift) for (const id of v.order.slice(v.order.indexOf(low.id) + 1)) v.top.set(id, v.top.get(id) + shift);
    for (const s of seen) {
      if (v.top.has(s.id)) v.top.set(s.id, s.top);
      else if (s.top > floor) {
        v.order.push(s.id);
        v.top.set(s.id, s.top);
        floor = s.top;
      }
    }
    const end = seen[seen.length - 1];
    if (end.id === v.order[v.order.length - 1]) v.bottom = end.top + end.cell.offsetHeight;
    return seen;
  }
  let paged = null; // 裁著的容器
  let listAt = 0; // 這個容器什麼時候出現的
  // X 移動格子只改 style，外面的 MutationObserver 只看增減：另外看，才能在畫出來之前跟著裁
  const moves = new MutationObserver((records) => {
    if (!dead && records.some((r) => r.target.parentElement === paged)) syncPages();
  });
  function clearPages() {
    if (paged) {
      paged.removeAttribute("data-xc-page");
      paged.removeAttribute("data-xc-loose");
      for (const k of ["--xc-from", "--xc-to"]) paged.style.removeProperty(k);
    }
    paged = null;
    moves.disconnect();
    if (newBar && newBar.isConnected) newBar.remove();
    if (pager && pager.isConnected) pager.remove();
  }
  // 清單裡緊接在下面的那一格
  function nextCell(list, cell) {
    const all = cellsInOrder(list);
    return all[all.indexOf(cell) + 1];
  }
  const LOOSE_MS = 1500;
  // 還沒排好時每一格畫面都叫 X 重看一次捲動位置（它才會繼續畫），也才能一排好就顯示
  let poking = false;
  function poke() {
    if (poking) return;
    poking = true;
    requestAnimationFrame(() => {
      poking = false;
      if (dead || !paged || !paged.hasAttribute("data-xc-loose")) return;
      window.dispatchEvent(new Event("scroll"));
      syncPages();
    });
  }
  // 畫面裡看得到的那一段（這一頁的 start～end），格子是不是一格接一格排滿了
  function settled(list, start, end) {
    const top = list.getBoundingClientRect().top;
    const to = Math.min(end, window.innerHeight - top);
    let at = Math.max(start, -top);
    for (const c of cellsInOrder(list)) {
      const y = cellTop(c);
      const h = c.offsetHeight;
      if (y + h <= at) continue;
      if (y > at + 1) return false;
      at = y + h;
      if (at >= to) return true;
    }
    return at >= to - 2;
  }
  function setVar(e, k, n) {
    const s = Math.round(n * 100) / 100 + "px";
    if (e.style.getPropertyValue(k) !== s) e.style.setProperty(k, s);
  }
  const listIn = (sec) => {
    const c = sec && sec.querySelector('[data-testid="cellInnerDiv"]');
    return c ? c.parentElement : null;
  };
  // 在 MutationObserver 裡每次都叫（X 畫好、瀏覽器畫出來之前就裁好，不會閃），要快
  function syncPages() {
    const info = dead ? null : viewInfo();
    const sec = info ? (storyId() ? storySection() : timelineSection()) : null;
    const list = listIn(sec);
    if (!info || !list) {
      // 發文、看圖視窗開著時 viewInfo 看的是底下那一頁，不會走到這裡
      if (!info) shown = null;
      dropMore();
      clearPages();
      return null;
    }
    let v = views.get(info.key);
    if (!v) views.set(info.key, (v = { key: info.key, page: 0, order: [], top: new Map(), bottom: 0, y: 0 }));
    v.home = !!info.home;
    v.following = !!info.following;
    const arrived = shown !== v;
    if (arrived) {
      shown = v;
      clearNextWait();
      // 按上一頁回來：還在原本那一頁、原本的位置；點進來的從第 1 頁開始
      v.was = null; // 按上一頁回來：離開前每則貼文的位置
      v.fresh = false; // 從第 1 頁開始、還沒看到 X 清單最上面那一格
      if (Date.now() - popAt < 4000) {
        v.back = v.y;
        if (v.order.length) v.was = new Map(v.top);
      } else {
        v.fresh = true;
        v.page = 0;
        v.order = [];
        v.top.clear();
        v.y = restoreTo && ptab && info.key === "profile|" + ptab.path ? ptab.y : 0;
      }
    }
    return homeFeed(v, list, sec); // 2026-12-17 起每個清單都是（底下的分頁程式不再用到）
    dropMore();
    if (paged && paged !== list) clearPages();
    if (paged !== list) {
      listAt = Date.now();
      moves.disconnect();
      moves.observe(list, { attributes: true, attributeFilter: ["style"], subtree: true });
    }
    paged = list;
    const early = Date.now() - listAt < LOOSE_MS;
    // 按上一頁回來：X 先從畫面中間開始畫，位置是估的（差好幾百 px），過一下才排對。還沒排對時不要照著算
    const wrong = !!v.was && early && cellsInOrder(list).some((c) => Math.abs(cellTop(c) - (v.was.get(idIn(c)) ?? cellTop(c))) > 40);
    const seen = wrong ? [] : scanCells(v, list);
    v.seen = seen;
    const n = pageSize;
    while (v.page > 0 && v.order.length <= v.page * n) v.page--;
    // 首頁的第 1 頁也從第一則貼文開始露出：X 在上面塞「顯示 N 則貼文」那一列時先估 100px、再縮成 0、再變 48px，貼文會晃三次
    // （2026-12-10 量到）。那一列裁掉，改由清單上面固定高度的 #xc-new 顯示（drawNew）
    const start = v.page || (v.home && v.order.length) ? v.top.get(v.order[v.page * n]) : 0;
    // 第 1 頁要從 X 清單的最上面開始；X 還沒畫最上面那一格的話，看到的是中間的貼文
    if (v.fresh && (!early || Math.abs(cellTop(cellsInOrder(list)[0])) < 5)) v.fresh = false;
    // 這一頁的開頭在 X 的清單裡移了多少（上面插入新貼文等）：margin 已經補回來了，X 自己也會 scrollBy 同樣的距離，要扣掉（見 doomnt-scrollby）
    if (v.last && v.last.page === v.page && v.last.list === list && Math.abs(start - v.last.start) > 1) {
      const now = Date.now();
      owed = { px: (now - owed.at < 500 ? owed.px : 0) + start - v.last.start, at: now };
    }
    v.last = { page: v.page, list, start };
    const nextId = v.order[(v.page + 1) * n];
    const end = nextId !== undefined ? v.top.get(nextId) : v.bottom;
    if (v.order.length) {
      if (!list.hasAttribute("data-xc-page")) list.setAttribute("data-xc-page", "");
      setVar(list, "--xc-from", start);
      setVar(list, "--xc-to", Math.max(end, start + 1));
    }
    // 剛出現的清單：X 先用估的高度排格子、或只畫出一部分，慢慢才排好，貼文會跳來跳去。排好前先不顯示（最多 1.5 秒）
    let loose = wrong || (seen.length > 0 && early && (v.fresh || !settled(list, start, v.order.length ? end : 0)));
    // 按上一頁回到第 2 頁以後：排好以後 X 還會 scrollBy 幾千 px（Doomn't 不讓它捲），接著 0.2 秒左右把貼文畫到別的地方，
    // 貼文會出現、消失、再出現（2026-12-11 量到）。等它捲過了、又排好了才顯示；一直沒捲的話，排好 0.5 秒後顯示
    if (loose || !seen.length) v.okAt = 0;
    else if (!v.okAt) v.okAt = Date.now();
    if (!loose && v.okAt && v.was && v.page && early) loose = !(bigBy > listAt && Date.now() - bigBy > 150) && Date.now() - v.okAt < 500;
    if (list.hasAttribute("data-xc-loose") !== loose) list.toggleAttribute("data-xc-loose", loose);
    if (loose) poke();
    // 貼文還沒出來（或還沒排好）：分頁按鈕、新貼文那一列也先不顯示
    const ready = seen.length > 0 && !loose;
    drawPager(v, sec, nextId !== undefined, ready && (nextId !== undefined || !sec.querySelector('[role="progressbar"]')));
    drawNew(v, sec);
    if (newBar && newBar.hasAttribute("data-xc-loose") === ready) newBar.toggleAttribute("data-xc-loose", !ready);
    if (v.back !== undefined && v.order.length) {
      const y = v.back;
      delete v.back;
      restoreScroll(y);
    }
    return v;
  }
  // ---------- 首頁：X 自己排清單，底下一個「再看 N 則」（使用者 2026-12-11 同意的新做法） ----------
  // x/hook.js 一次只給 X 10／30 則，這裡不裁、不藏、不捲清單，只放上面的新貼文那一列和底下的按鈕
  let more = null;
  function dropMore() {
    if (more && more.isConnected) more.remove();
    setClass(root, "xc-held", false);
    setClass(root, "xc-feed", false);
  }
  let feedList = null; // 首頁目前的清單
  function homeFeed(v, list, sec) {
    if (feedList !== list) {
      feedList = list;
      listAt = Date.now();
      dropMore();
      if (more) more.style.marginTop = ""; // 上一份清單的位置：留著的話頁面會變短，X 捲不回原本的位置
    }
    if (paged) clearPages();
    setClass(root, "xc-feed", true);
    v.back = undefined;
    v.was = null;
    v.page = 0;
    v.seen = scanCells(v, list);
    if (!v.seen.length) return v;
    // 分頁第一次載入：X 先用估的高度排，約 0.1 秒後才排好，排好前先不顯示（最多 0.5 秒）。看過的分頁、按上一頁都不用
    if (!v.drawn) {
      const loose = Date.now() - listAt < 500 && !settled(list, 0, v.bottom);
      list.toggleAttribute("data-xc-loose", loose);
      if (loose) requestAnimationFrame(() => !dead && syncPages());
      else if (Date.now() - listAt > 200) v.drawn = true;
    }
    const ids = v.seen.map((s) => s.id).join();
    if (v.ids !== ids || Date.now() - (v.askAt || 0) > 400) {
      v.ids = ids;
      v.askAt = Date.now();
      document.dispatchEvent(new CustomEvent("doomnt-ask", { detail: ids }));
      const [held, news] = (root.dataset.doomntMore || "0|0").split("|").map(Number);
      v.held = held === 1;
      v.newer = news;
    }
    drawMore(v, sec, list);
    drawNew(v, sec);
    return v;
  }
  function drawMore(v, sec, list) {
    if (!more) {
      more = el("nav");
      more.id = "xc-more";
      const b = el("button");
      b.type = "button";
      b.addEventListener("click", () => shown && shown.held && askNext());
      more.appendChild(b);
    }
    if (sec.nextElementSibling !== more) sec.after(more);
    if (more.hidden === v.held) more.hidden = !v.held;
    setClass(root, "xc-held", v.held);
    // X 的清單最下面留給轉圈的那一格：按鈕放在那裡
    const last = cellsInOrder(list).pop();
    if (v.held && last && !last.querySelector("article") && last.querySelector('[role="progressbar"]')) {
      const up = Math.min(0, Math.round(last.getBoundingClientRect().top - sec.getBoundingClientRect().bottom)) + "px"; // X 給清單留的高度可能比貼文多
      if (more.style.marginTop !== up) more.style.marginTop = up;
    }
    const left = nextWait ? Math.max(1, Math.ceil((nextWait.until - Date.now()) / 1000)) : 0;
    const b = more.firstChild;
    const text = t(left ? "moreWait" : "more", { n: pageSize, s: left });
    if (b.textContent !== text) b.textContent = text;
    b.title = left ? t("nextCancel") : "";
    b.toggleAttribute("data-xc-wait", !!left);
  }
  function loadMore() {
    if (!shown || !shown.seen) return;
    shown.held = false;
    shown.askAt = 0;
    document.dispatchEvent(new CustomEvent("doomnt-more", { detail: shown.seen.map((s) => s.id).join() }));
    syncPages();
  }
  // X 的 j／k 會選到這一頁以外（被裁掉、看不到）的貼文，這時按 l 會按到看不見的那一則，而且 X 記著它自己選的，把焦點拉回來也沒用
  // （2026-12-10 量到）。所以：到了這一頁的最後一則／第一則就擋下 j／k；還是選到頁外的話（例如換頁後），
  // strayed 期間擋下對貼文動作的鍵，直到 j／k 回到這一頁
  let strayed = false;
  let jkAt = 0;
  function pageCells() {
    const from = parseFloat(paged.style.getPropertyValue("--xc-from")) || 0;
    const to = parseFloat(paged.style.getPropertyValue("--xc-to")) || Infinity;
    return cellsInOrder(paged).filter((c) => cellTop(c) >= from - 1 && cellTop(c) < to - 1 && idIn(c));
  }
  document.addEventListener(
    "focusin",
    (e) => {
      if (dead || !shown || !paged || !paged.contains(e.target)) return;
      const cell = e.target.closest('[data-testid="cellInnerDiv"]');
      if (!cell) return;
      const inside = pageCells();
      if (inside.includes(cell) || !idIn(cell)) {
        if (Date.now() - jkAt < 500) strayed = false;
        return;
      }
      const target = cellTop(cell) < (parseFloat(paged.style.getPropertyValue("--xc-from")) || 0) ? inside[0] : inside[inside.length - 1];
      const art = target && target.querySelector('article[data-testid="tweet"]');
      if (art) art.focus({ preventScroll: true });
      else e.target.blur();
      strayed = true;
    },
    true,
  );
  // 按鍵要不要擋下來（鍵盤快速鍵那裡叫）
  function pageKey(key) {
    if (!shown || !paged || !paged.isConnected) return false;
    if (key === "j" || key === "k") {
      const cell = document.activeElement && document.activeElement.closest('[data-testid="cellInnerDiv"]');
      const inside = pageCells();
      if (cell && !strayed) {
        if (key === "j" && cell === inside[inside.length - 1]) {
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
          return true;
        }
        if (key === "k" && shown.page > 0 && cell === inside[0]) return true;
      }
      jkAt = Date.now();
      return false;
    }
    return strayed && /^([lrtbsuxo]|Enter)$/.test(key);
  }
  // X 要 scrollBy 修正位置（x/hook.js 同步通知）：把 margin 已經補掉的距離寫在 <html> 上，x/hook.js 扣掉再捲
  let owed = { px: 0, at: 0 };
  let bigBy = 0; // X 最近一次要捲很遠的時間
  document.addEventListener("doomnt-scrollby", (e) => {
    if (dead) return;
    if (shown) {
      root.dataset.doomntOwed = "0"; // X 捲的同時貼文也跟著移，畫面上不動：不要擋
      return;
    }
    if (Math.abs(e.detail) > 500) bigBy = Date.now();
    syncPages();
    const fresh = shown && shown.home && !shown.page && !restoreTo && window.scrollY < 2 && userScrolled < listAt && Date.now() - listAt < 1500;
    // 按上一頁回來：X 照估的位置捲，Doomn't 已經捲回原本的位置了（restoreScroll）
    const back = restoreTo && userScrolled < listAt && Date.now() - listAt < 2500;
    root.dataset.doomntOwed = fresh || back ? "all" : String(shown && Date.now() - owed.at < 500 ? owed.px : 0);
    owed = { px: 0, at: 0 };
  });
  // 分頁按鈕：放在 X 的清單（section）後面
  let pager = null;
  let pagerSig = "";
  function goPage(d) {
    const v = shown;
    if (!v || !paged) return;
    v.page = Math.max(0, v.page + d);
    if (d) strayed = true; // X 選中的還是上一頁的貼文
    restoreTo = null;
    syncPages();
    // 捲到清單的開頭（首頁、搜尋就是最上面；個人頁是分頁列下面）
    const top = paged.getBoundingClientRect().top + window.scrollY + (parseFloat(paged.style.getPropertyValue("--xc-from")) || 0) - PAGE_TOP;
    v.y = top < 120 || v.home ? 0 : top;
    window.scrollTo({ top: v.y, behavior: "instant" });
    restoreScroll(v.y, 1500); // X 會依它自己的想法修正捲動位置：捲回來
    // 捲動位置沒變的話沒有 scroll 事件，X 不會畫新的這一段：自己發一個
    window.dispatchEvent(new Event("scroll"));
    requestAnimationFrame(() => window.dispatchEvent(new Event("scroll")));
  }
  let nextWait = null; // 倒數中的下一頁：{ v, page, until, timer }
  function clearNextWait() {
    if (nextWait) clearInterval(nextWait.timer);
    nextWait = null;
    pagerSig = "";
  }
  // 下一頁要等 NEXT_WAIT_S 秒：按鈕倒數，數完才換頁；倒數中再按一次取消
  function askNext() {
    if (nextWait) {
      clearNextWait();
      doomntStat("nextCancel");
      syncPages();
      return;
    }
    doomntStat("nextAsk");
    const w = (nextWait = { v: shown, page: shown.page, until: Date.now() + MORE_WAIT_S * 1000 });
    w.timer = setInterval(() => {
      if (nextWait !== w) return;
      if (shown !== w.v || w.v.page !== w.page) return clearNextWait();
      if (Date.now() >= w.until) {
        clearNextWait();
        doomntStat("next");
        loadMore();
      } else syncPages();
    }, 200);
    syncPages();
  }
  function drawPager(v, sec, nextOk, ready) {
    const left = nextWait ? Math.max(1, Math.ceil((nextWait.until - Date.now()) / 1000)) : 0;
    const sig = [v.key, v.page, nextOk, left, doomntI18n.lang].join("|");
    if (!pager) {
      pager = el("nav");
      pager.id = "xc-pager";
      for (const go of ["0", "-1", "", "1"]) {
        const b = el(go ? "button" : "span");
        if (go) {
          b.type = "button";
          b.dataset.go = go;
        }
        pager.appendChild(b);
      }
      pager.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b || b.disabled || !shown) return;
        if (b.dataset.go === "1") return askNext();
        clearNextWait();
        goPage(b.dataset.go === "0" ? -shown.page : -1);
      });
    }
    const hide = !ready;
    if (pager.hidden !== hide) pager.hidden = hide;
    if (sec.nextElementSibling !== pager) sec.after(pager);
    if (sig === pagerSig) return;
    pagerSig = sig;
    const [first, prev, label, next] = pager.children;
    first.textContent = t("first");
    prev.textContent = t("prev");
    label.textContent = t("page", { n: v.page + 1 });
    next.textContent = left ? t("nextWait", { n: left }) : t("next");
    next.title = left ? t("nextCancel") : "";
    next.toggleAttribute("data-xc-wait", !!left);
    first.disabled = prev.disabled = v.page === 0;
    next.disabled = !nextOk;
  }

  // ---------- 新貼文：只在第 1 頁顯示藍色按鈕，5 分鐘最多載入一次（使用者 2026-12-10 要的） ----------
  // X 有兩種按鈕：浮在上面的藍色按鈕（pillLabel，一律藏起來，使用者 2026-12-10 要的）、清單最上面那一格「顯示 N 則貼文」
  // （沒有 article、只有一個 button；被裁掉，見 syncPages）。首頁第 1 頁的清單上面固定有一列 #xc-new 代替它，高度不變，貼文才不會動。
  // 冷卻中寫倒數，按了沒反應；按「.」、再按一次 Home 或目前的分頁（X 也會載入新貼文）同樣擋下。
  // 從這個分頁第一次打開清單、或任何分頁最近一次載入新貼文開始算（後者存在 localStorage，重新整理也照著等）
  const COOL_MS = 5 * 60 * 1000;
  const COOL_KEY = "doomntXRefreshAt";
  let openedAt = 0;
  function coolLeft() {
    let at = openedAt;
    try {
      const saved = +localStorage.getItem(COOL_KEY) || 0;
      if (saved <= Date.now()) at = Math.max(at, saved);
    } catch {}
    return Math.max(0, at + COOL_MS - Date.now());
  }
  function refreshed() {
    doomntStat("news");
    openedAt = Date.now();
    try {
      localStorage.setItem(COOL_KEY, String(openedAt));
    } catch {}
    document.dispatchEvent(new CustomEvent("doomnt-refreshed")); // x/hook.js：把這次的新貼文併進存著的那一份
  }
  // X 那一列裡的按鈕（沒有就是 null）
  function newPostButton() {
    if (!paged || !paged.isConnected) return null;
    for (const c of paged.children) {
      if (cellTop(c) !== 0 || c.querySelector("article")) continue;
      const b = c.querySelectorAll("button");
      if (b.length === 1) return b[0];
    }
    return null;
  }
  // 載入新貼文（新的首頁）：按一下 X 的 Home，等於 X 自己的重新整理
  let letNews = false;
  function showNews() {
    refreshed();
    letNews = true;
    document.querySelector('header[role="banner"] a[href="/home"]')?.click();
    letNews = false;
  }
  let newBar = null;
  function drawNew(v, sec) {
    // x/hook.js 看到 X 載入首頁時會記下倒數從什麼時候開始（重新整理不會重來）；沒看到才從現在算
    if (v.order.length && !openedAt && root.dataset.doomntFeed === undefined) openedAt = Date.now();
    if (!v.home || v.page > 0 || !v.order.length) {
      if (newBar && newBar.isConnected) newBar.remove();
      return;
    }
    if (!newBar) {
      newBar = el("button");
      newBar.id = "xc-new";
      newBar.type = "button";
      // Doomn't 圖示：三條貼文，橘線在 5 分鐘裡由上往下劃過（使用者 2026-12-10 選的 A）
      const icon = el("span");
      icon.setAttribute("aria-hidden", "true");
      for (const k of ["b", "b", "b", "i"]) icon.appendChild(el(k));
      newBar.append(icon, el("span"));
      newBar.addEventListener("click", () => {
        if (newBar.getAttribute("aria-disabled") !== "true") showNews();
        else if (coolLeft()) doomntStat("cool");
      });
      setInterval(() => {
        if (!dead && newBar.isConnected && shown) drawNew(shown, newBar.nextElementSibling);
      }, 500);
    }
    if (sec && sec.previousElementSibling !== newBar) sec.before(newBar);
    v.news = v.newer ? t("xNewShow", { n: v.newer }) : "";
    const left = Math.ceil(coolLeft() / 1000);
    const time = Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
    const count = (v.news || "").match(/\d+/);
    const text = v.news ? (!left ? v.news : count ? t("xNewWait", { n: count[0], t: time }) : t("xNewIn", { t: time })) : left ? t("xNewIn", { t: time }) : t("xNewNone");
    const label = newBar.lastElementChild;
    if (label.textContent !== text) label.textContent = text;
    const p = String(Math.round((1 - coolLeft() / COOL_MS) * 1000) / 1000);
    if (newBar.style.getPropertyValue("--xc-p") !== p) newBar.style.setProperty("--xc-p", p);
    newBar.toggleAttribute("data-xc-cooling", !!left);
    const off = !!left || !v.news;
    if (newBar.getAttribute("aria-disabled") !== String(off)) newBar.setAttribute("aria-disabled", String(off)); // 不用 disabled：按了還是要記一次（doomntStat）
  }
  document.addEventListener(
    "click",
    (e) => {
      if (dead || !shown || !e.target.closest || letNews) return;
      const row = newPostButton();
      const btn = row && row.contains(e.target) ? row : e.target.closest('button:has([data-testid="pillLabel"])');
      const again =
        !btn &&
        isHome() &&
        !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) &&
        (e.target.closest('[role="tab"][aria-selected="true"]') || e.target.closest('header[role="banner"] a[href="/home"]'));
      if (!btn && !again) return;
      if (!coolLeft()) {
        refreshed();
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      doomntStat("cool");
      if (again) window.scrollTo({ top: 0, behavior: "instant" }); // 回到第 1 頁最上面，只是不載入新的
    },
    true,
  );
  // 「.」：第 2 頁以後或冷卻中就擋下（鍵盤快速鍵那裡叫）
  function coolKey(key) {
    if (key !== "." || !shown) return false;
    if (shown.page > 0 || coolLeft()) {
      if (coolLeft()) doomntStat("cool");
      return true;
    }
    refreshed();
    return false;
  }

  // ---------- 捲動位置 ----------
  // 從貼文按上一頁回來：捲回原本的位置。X 自己也會把捲動設回它記的位置，時間不一定，所以 4.5 秒內（量到最晚 3.7 秒）被捲走就捲回來；使用者自己動了就停
  let userScrolled = 0;
  for (const ev of ["wheel", "touchmove", "keydown", "mousedown"]) window.addEventListener(ev, () => (userScrolled = Date.now()), { passive: true, capture: true });
  let restoreTo = null; // { y, start, until }
  function restoreScroll(y, ms = 4500) {
    const start = Date.now();
    const me = (restoreTo = { y, start, until: start + ms });
    if (Math.abs(window.scrollY - y) > 20) window.scrollTo(0, y);
    for (const at of [100, 300, 600, 1000, 1500, 2500, 3500, 4500]) {
      setTimeout(() => {
        if (at > ms || restoreTo !== me || userScrolled > start) return;
        if (Math.abs(window.scrollY - y) > 20) window.scrollTo(0, y);
      }, at);
    }
  }
  // Vimium 等鍵盤捲動外掛會把 j／k 的 keydown 攔下來，上面的 keydown 收不到，所以也看捲動本身：
  // 一次只動一點（平滑捲動、方向鍵）是使用者在捲；X 把位置設回它記的那種是一次跳很遠（2026-12-05）
  // 記下捲到哪裡。網址已經換了（點進貼文，X 還沒換掉畫面）就不記
  function saveY() {
    if (shown && paged && paged.isConnected && location.href === pageHref) shown.y = window.scrollY;
  }
  const SMALL_STEP = 150;
  let lastScrollY = window.scrollY;
  window.addEventListener(
    "scroll",
    () => {
      const dy = Math.abs(window.scrollY - lastScrollY);
      lastScrollY = window.scrollY;
      const r = restoreTo;
      if (!r) {
        saveY();
        return;
      }
      if (dy > 0 && dy < SMALL_STEP && Math.abs(window.scrollY - r.y) > 1) userScrolled = Date.now();
      if (Date.now() > r.until || userScrolled > r.start || !shown) {
        restoreTo = null;
        saveY();
        return;
      }
      if (Math.abs(window.scrollY - r.y) > 20) window.scrollTo(0, r.y);
    },
    { passive: true },
  );

  // ---------- 個人頁換分頁（貼文、回覆、影音…） ----------
  // X 換分頁時捲動位置不動，但內容先變短、瀏覽器就把位置往上擠，每次停的地方都不一樣（2026-12-11）。
  // 換了就固定捲到分頁列剛好在標題列下面；中間那欄留夠高（style.css 的 xc-ptab），還在載入或貼文很少的分頁才捲得到
  const PTAB_RE = /^\/([A-Za-z0-9_]{1,15})(\/(with_replies|reposts|media|highlights|articles|superfollows|likes|affiliates))?\/?$/;
  let ptab = null; // { handle, path, y: 換分頁後捲到哪（沒換過是 0） }
  // 點分頁不是按上一頁：剛按過上一頁就點分頁，也要從第 1 頁開始
  window.addEventListener(
    "click",
    (e) => {
      if (ptab && e.target.closest && e.target.closest('[data-testid="primaryColumn"] [role="tablist"] a[href]')) popAt = 0;
    },
    true,
  );
  function profileTabs(handle) {
    const col = column();
    if (!col || !col.querySelector('[data-testid="UserName"]')) return null;
    for (const a of col.querySelectorAll('[role="tablist"] a[href]'))
      if (a.getAttribute("href").toLowerCase() === "/" + handle) return a.closest('[role="tablist"]');
    return null;
  }
  // 要在畫出來之前叫（MutationObserver），才不會先看到擠上去的位置
  function pinProfileTab() {
    const path = pageUrl().pathname.replace(/\/$/, "").toLowerCase();
    const m = path.match(PTAB_RE);
    if (!m) {
      // 點進貼文等：記著這個人，按上一頁回來時還要留一樣的高度
      if (ptab) ptab.away = true;
      setClass(root, "xc-ptab", false);
      return;
    }
    if (!ptab || ptab.handle !== m[1]) ptab = { handle: m[1], path, y: 0 };
    const same = ptab.path === path;
    if (same || ptab.away || Date.now() - popAt < 4000) {
      ptab.path = path;
      ptab.away = false;
      setClass(root, "xc-ptab", ptab.y > 0);
      return;
    }
    const bar = profileTabs(m[1]);
    if (!bar) return; // X 還沒畫好：下次再看
    ptab.path = path;
    ptab.y = Math.max(0, Math.round(bar.getBoundingClientRect().top + window.scrollY - PAGE_TOP - 1));
    root.style.setProperty("--xc-ptab", ptab.y + "px");
    setClass(root, "xc-ptab", ptab.y > 0);
    window.scrollTo({ top: ptab.y, behavior: "instant" });
    restoreScroll(ptab.y, 2500);
  }

  // ---------- 「追蹤中」：上次看到的地方畫一條線，線下的變淡 ----------
  function markSeen(v) {
    const on = v && v.following && prevSeen && prevSeen.size;
    const at = on ? v.order.findIndex((id) => prevSeen.has(id)) : -1;
    const old = new Set();
    let line = null;
    if (at >= 0)
      for (const s of v.seen) {
        const i = v.order.indexOf(s.id);
        if (i >= at) old.add(s.cell);
        if (i === at) line = s.cell;
      }
    for (const e of document.querySelectorAll("[data-xc-old]")) if (!old.has(e)) e.removeAttribute("data-xc-old");
    for (const e of old) if (!e.hasAttribute("data-xc-old")) e.setAttribute("data-xc-old", "");
    for (const e of document.querySelectorAll("[data-xc-line]")) if (e !== line) e.removeAttribute("data-xc-line");
    if (line && line.getAttribute("data-xc-line") !== t("xLastRead")) line.setAttribute("data-xc-line", t("xLastRead"));
    observeCards(v && v.following ? v.seen.map((s) => s.cell) : []);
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
  // 看圖視窗（/photo/1）：網址比視窗早一點變，也算，不然底下那則的圖會先被藏起來
  const isPostPage = () => /^\/[^/]+\/status\/\d+(\/(photo|video)\/\d+)?\/?$/.test(pageUrl().pathname);
  let discoverPage = null; // 找到過標題的那一頁：往上捲很遠、標題那一格被虛擬清單拿掉時，維持上次的裁切
  let discoverList = null;
  // 回覆剛載入時 X 先用估的高度（每則 250px）排，0.3 秒後才排好，回覆會跳一次：沒接好的那一格以後先不顯示（最多 0.8 秒）
  let gapList = null; // 看著的清單
  let gapSince = 0; // 這份清單什麼時候出現的
  let gapAt = 0; // 什麼時候開始沒接好
  const gapMoves = new MutationObserver(() => settleReplies());
  function settleReplies() {
    const col = !dead && isPostPage() && column();
    const list = col ? listIn(col.querySelector("section")) : null;
    const now = Date.now();
    if (list !== gapList) {
      gapMoves.disconnect();
      gapList = list;
      gapSince = now;
      gapAt = 0;
      if (list) gapMoves.observe(list, { attributes: true, attributeFilter: ["style"], subtree: true });
    }
    if (!list || now - gapSince > 8000) return gapMoves.disconnect();
    const cells = cellsInOrder(list);
    // 只看主貼文下面的：上面補進被回覆的那幾則時位置也是估的，從那裡算的話會把主貼文自己藏起來（2026-12-11 量到）
    const id = focalId();
    const me = cells.findIndex((c) => idIn(c) === id);
    let at = null;
    let bad = -1;
    cells.forEach((c, i) => {
      const y = cellTop(c);
      if (bad < 0 && at !== null && i > me && Math.abs(y - at) > 2) bad = i;
      at = y + c.offsetHeight;
    });
    if (bad < 0) gapAt = 0;
    else if (!gapAt) {
      gapAt = now;
      setTimeout(settleReplies, 850);
    }
    const hide = bad >= 0 && now - gapAt < 800 ? bad : cells.length;
    cells.forEach((c, i) => {
      if (c.hasAttribute("data-xc-loose") !== i >= hide) c.toggleAttribute("data-xc-loose", i >= hide);
    });
  }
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

  // ---------- 新聞故事頁：故事容器標起來，底下的貼文清單也分頁 ----------
  function renderStory() {
    const id = storyId();
    const col = column();
    const nav = id && col && col.querySelector('nav[role="navigation"]');
    const box = nav && nav.parentElement;
    for (const el of document.querySelectorAll("[data-xc-story]")) if (el !== box) el.removeAttribute("data-xc-story");
    if (box && !box.hasAttribute("data-xc-story")) box.setAttribute("data-xc-story", "");
  }
  function storySection() {
    const box = document.querySelector("[data-xc-story]");
    return box && box.querySelector("section");
  }

  // ---------- X 其他的清單（回覆、通知等）不顯示圖片、影片、連結預覽圖（點進貼文才看得到） ----------
  // 每一則貼文（article）裡的圖片、影片、GIF、連結卡片的大圖都藏起來，作者那一行的時間後面加小標籤（img×2 vid link），沒有預覽
  // （3.6.0 拿掉過標籤，使用者 2026-12-10 又要回來，3.7.0）。
  // 例外：貼文頁上那則貼文本身（ID 跟網址一樣）先模糊，點了再等 5 秒才顯示（holdMedia），包含它引用的貼文的圖。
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
    if (photos) parts.push("img" + (photos > 1 ? "×" + photos : ""));
    if (video) parts.push("vid");
    return parts.length ? parts : ["img"];
  }
  // 這一塊屬於哪一行作者：在引用的貼文（div[role="link"]）裡就是引用的那一行，不然是貼文自己的
  function nameLineOf(box, art) {
    const quote = box.closest('div[role="link"]');
    if (quote && art.contains(quote)) return quote.querySelector('[data-testid="User-Name"]');
    return own(art, '[data-testid="User-Name"]')[0] || null;
  }
  function scanArticle(art, add) {
    for (const card of art.querySelectorAll('[data-testid="card.wrapper"]')) {
      const small = card.querySelector('[data-testid="card.layoutSmall.media"]');
      if (small) {
        add(small, []); // 小卡片：只藏左邊的小圖（標題本來就在旁邊），不加圖示
        continue;
      }
      if (card.querySelector('[data-testid="videoComponent"], [data-testid="videoPlayer"]')) add(card, ["vid"]);
      else if (card.querySelector('[data-testid="card.layoutLarge.media"]')) add(card, ["link"]);
    }
    const seen = new Set();
    // 貼文剛放進頁面時圖片、影片只是空框（padding-bottom: 66.9% 撐出高度，還沒有 tweetPhoto 等標記），X 這時就量高度，所以也要藏
    // （2026-12-10 量到：漏了它，X 先量到多 620px，捲動時畫面跳走再跳回來）。頭像也是這種框，排除
    for (const m of art.querySelectorAll(MEDIA_SEL + ', a[href*="/photo/"], a[href*="/video/"], div[style*="padding-bottom"]')) {
      if (m.closest('[data-testid="card.wrapper"], [data-testid="Tweet-User-Avatar"], [data-testid^="UserAvatar"], [data-testid="tweetText"], [data-testid="User-Name"]')) continue;
      // 小圖示也是這種框：貼文頁名字底下的「Commentary account」「Parody account」標籤前面的 13px 小圖（2026-12-25 使用者回報被當成圖片）
      const w = m.getBoundingClientRect().width;
      if (w && w < 48) continue;
      const box = mediaBox(m, art);
      if (seen.has(box)) continue;
      seen.add(box);
      add(box, mediaEmoji(box));
    }
  }
  const focalId = () => (isPostPage() ? (pageUrl().pathname.match(/\/status\/(\d+)/) || [])[1] : null);
  // ---------- 點進貼文：圖片、影片先模糊，點了再等 5 秒才出來（使用者 2026-12-10 決定，3.7.0；3.6 是點進貼文就開始等） ----------
  // 位置和大小照留（畫面不跳），上面一條橘線由上往下劃，劃完才顯示（style.css 的 [data-xc-hold]）。離開就取消；10 分鐘內看過的不用等
  const HOLD_MS = 5000;
  const HOLD_SEEN_MS = 10 * 60 * 1000;
  // 每張圖、每支影片各自倒數（使用者 2026-12-10 要的，3.8.0）：一則貼文有好幾張圖時，一張一張點
  const holdSeen = new Map(); // 圖片（holdKey） → 什麼時候等完的
  let hold = null; // { id: 貼文 ID, runs: 倒數中的 key → { start, timer }, done: 這次看完的 key, keys: 元素 → 點下去時的 key, seen }
  // 認得是哪張圖（X 重畫後元素會換）：圖片連結的網址、圖片檔名（看圖視窗裡只有這個）；還沒載入、都沒有時就用元素本身
  function holdKeys(u) {
    const keys = [];
    if (hold.keys.has(u)) keys.push(hold.keys.get(u));
    const link = '[href*="/photo/"], [href*="/video/"]';
    const a = u.closest(link) || u.querySelector(link);
    if (a) keys.push(a.getAttribute("href"));
    const m = u.querySelector('img[src*="twimg.com/"], video[poster]');
    if (m)
      try {
        keys.push(new URL(m.poster || m.src).pathname);
      } catch {}
    if (!keys.length) keys.push(u);
    return keys;
  }
  function holdUnit(u) {
    const h = hold;
    const keys = holdKeys(u);
    const now = Date.now();
    for (const k of keys) if (now - (holdSeen.get(k) || 0) < HOLD_SEEN_MS) h.done.add(k);
    if (keys.some((k) => h.done.has(k))) return clearHold(u);
    if (!h.seen) {
      h.seen = true;
      doomntStat("imgBlur");
    }
    const run = keys.map((k) => h.runs.get(k)).find(Boolean);
    if (run) runHold(u, run);
    else if (u.getAttribute("data-xc-hold") !== "") u.setAttribute("data-xc-hold", "");
  }
  // 看圖視窗：可以左右滑到還沒點的圖，也要一張一張等
  function holdViewer() {
    if (!hold || !location.pathname.includes("/status/" + hold.id + "/")) return;
    for (const u of document.querySelectorAll('[data-testid="swipe-to-dismiss"]')) if (u.querySelector("img, video")) holdUnit(u);
  }
  function holdMedia(art, id) {
    if (!art.hasAttribute("data-xc-focal")) art.setAttribute("data-xc-focal", ""); // x/hook.js：裡面的影片不自動播放
    if (!hold || hold.id !== id) {
      dropHold();
      hold = { id, runs: new Map(), done: new Set(), keys: new WeakMap(), seen: false };
    }
    const h = hold;
    const units = new Set();
    scanArticle(art, (box) => {
      const PHOTO = '[data-testid="tweetPhoto"]';
      const photos = box.querySelectorAll(PHOTO);
      if (photos.length < 2) units.add(fitUnit(box));
      // 好幾張圖：每張圖那一格（只有一張圖的範圍裡最大的，ALT 標記也在裡面）
      else
        for (let u of photos) {
          while (u.parentElement !== box && u.parentElement.querySelectorAll(PHOTO).length === 1) u = u.parentElement;
          units.add(u);
        }
    });
    for (const u of units) holdUnit(u);
    // 剛放進來時還是一整塊，裡面有好幾張圖之後改成一張一張
    for (const u of art.querySelectorAll("[data-xc-hold]")) if (!units.has(u)) clearHold(u);
  }
  // 只有一張圖或一支影片時，模糊只蓋住它本身：直的圖比那一排窄，整排都模糊太大（使用者 2026-12-12 要的）
  function fitUnit(box) {
    let e = box.querySelector('[data-testid="tweetPhoto"], [data-testid="videoComponent"], [data-testid="videoPlayer"]');
    if (!e || e === box) return box;
    const w = e.getBoundingClientRect().width;
    if (!w || w > box.getBoundingClientRect().width - 4) return box;
    while (e.parentElement !== box && Math.abs(e.parentElement.getBoundingClientRect().width - w) < 2) e = e.parentElement;
    return e;
  }
  // 橘線開始劃；X 重畫過的圖，線從同樣的進度開始
  function runHold(u, run) {
    if (u.getAttribute("data-xc-hold") === "run") return;
    u.setAttribute("data-xc-hold", "run");
    u.style.setProperty("--xc-hold", run.start - Date.now() + "ms");
  }
  function clearHold(u) {
    if (!u.hasAttribute("data-xc-hold")) return;
    u.removeAttribute("data-xc-hold");
    u.style.removeProperty("--xc-hold");
  }
  function startHold(u) {
    const h = hold;
    if (!h || u.getAttribute("data-xc-hold") === "run") return;
    const keys = holdKeys(u);
    h.keys.set(u, keys[0]);
    let run = keys.map((k) => h.runs.get(k)).find(Boolean);
    if (!run) {
      doomntStat("imgWait");
      run = { start: Date.now() };
      run.timer = setTimeout(() => {
        for (const k of [...keys, ...holdKeys(u)]) {
          h.runs.delete(k);
          h.done.add(k);
          if (typeof k === "string") holdSeen.set(k, Date.now());
        }
        doomntStat("imgShown");
        for (const e of document.querySelectorAll("[data-xc-hold]")) if (holdKeys(e).some((k) => h.done.has(k))) clearHold(e);
      }, HOLD_MS);
      for (const k of keys) h.runs.set(k, run);
    }
    runHold(u, run);
  }
  // 模糊的時候點圖片只會開始等，不讓 X 收到（不然會打開大圖、播放影片、或點進引用的貼文）
  for (const ev of ["pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend", "click", "auxclick"])
    window.addEventListener(
      ev,
      (e) => {
        const u = !dead && e.target.closest && e.target.closest("[data-xc-hold]");
        if (!u) return;
        if (ev !== "touchstart" && ev !== "touchend") e.preventDefault();
        e.stopImmediatePropagation();
        if (ev === "click") startHold(u);
      },
      { capture: true, passive: false },
    );
  // 離開那則貼文了
  function dropHold() {
    if (!hold || hold.id === focalId()) return;
    for (const run of new Set(hold.runs.values())) {
      clearTimeout(run.timer);
      doomntStat("imgLeave");
    }
    hold = null;
    for (const u of document.querySelectorAll("[data-xc-hold]")) clearHold(u);
  }
  // 新加進頁面的貼文：在 MutationObserver 裡馬上藏（瀏覽器畫出來之前），不然貼文會先帶著圖片畫出來再變矮、畫面跳（2026-12-02 量到）
  function hideMediaNow(records) {
    const arts = new Set();
    for (const r of records) {
      for (const node of r.addedNodes) {
        if (node.nodeType !== 1) continue;
        const up = node.closest && node.closest('article[data-testid="tweet"]');
        if (up) arts.add(up);
        else if (node.querySelectorAll) for (const a of node.querySelectorAll('article[data-testid="tweet"]')) arts.add(a);
      }
    }
    hideMediaIn(arts);
    holdViewer();
  }
  // X 剛放進來的一格（x/hook.js 的 doomnt-cell）：在 X 量高度之前先藏圖片、轉好字
  document.addEventListener("doomnt-cell", (e) => {
    if (dead) return;
    try {
      const post = 'article[data-testid="tweet"]';
      const arts = e.target.matches(post) ? [e.target] : [...e.target.querySelectorAll(post)];
      widenColumn();
      hideMediaIn(new Set(arts));
      // 首頁：上面那一列要在 X 還原捲動位置之前就在，不然按上一頁會差一列的高度（48px）
      if (!feedList || !feedList.isConnected) syncPages();
      convertNative(e.target);
      translateNative(arts);
    } catch (err) {
      console.error("[Doomn't] cell", err);
    }
  });
  // 同一行的標籤合起來：兩張圖不在同一塊裡時是 img img → img×2
  function joinTags(list) {
    const n = new Map();
    for (const x of list) {
      const m = x.match(/^(.*?)(?:×(\d+))?$/);
      n.set(m[1], (n.get(m[1]) || 0) + (+m[2] || 1));
    }
    return [...n].map(([k, c]) => (c > 1 ? k + "×" + c : k)).join(" ");
  }
  function hideMediaIn(arts) {
    if (dead || !arts.size) return;
    const focal = focalId();
    for (const art of arts) {
      if (focal && postId(art) === focal) {
        holdMedia(art, focal);
        continue;
      }
      const lines = new Map();
      scanArticle(art, (box, list) => {
        if (!box.hasAttribute("data-xc-media")) box.setAttribute("data-xc-media", "");
        const line = list.length && nameLineOf(box, art);
        if (line) lines.set(line, (lines.get(line) || []).concat(list));
      });
      for (const [line, list] of lines) {
        const v = joinTags(list);
        if (line.getAttribute("data-xc-emoji") !== v) line.setAttribute("data-xc-emoji", v);
      }
    }
  }
  // 整頁檢查（update() 裡）：補上漏掉的、拿掉不再需要的（例如變成貼文頁的那則本身）
  function hideMedia() {
    const focal = focalId();
    const boxes = new Set();
    const emojis = new Map(); // User-Name → [img／vid／link, …]
    for (const art of document.querySelectorAll('article[data-testid="tweet"]')) {
      if (focal && postId(art) === focal) {
        holdMedia(art, focal);
        continue;
      }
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
      const v = joinTags(list);
      if (line.getAttribute("data-xc-emoji") !== v) line.setAttribute("data-xc-emoji", v);
    }
  }

  // ---------- 外觀：舊版 Twitter 主題（彈出視窗的一個開關，預設關閉） ----------
  // xClassic：配色換回舊 Twitter 的深藍 Dim、左上角的 X 換成 Twitter 的藍鳥、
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
  const RGB_RE = /rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(\s*,\s*(?:[\d.]+|var\(--[\w-]+\)))?\s*\)/g; // 透明度也可能是 var(--…)（Global Trending 頁，2026-12-11）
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
  // Twitter 原本的藍鳥（2012 年版，path 取自 Simple Icons，24×24；圖案是 X Corp. 的商標，使用者 2026-12-10 要的）：
  // 左上角的標誌（style.css 用 --xc-bird）和分頁的小圖示
  const BIRD =
    "M23.953 4.57a10 10 0 01-2.825.775 4.958 4.958 0 002.163-2.723c-.951.555-2.005.959-3.127 1.184a4.92 4.92 0 00-8.384 4.482C7.69 8.095 4.067 6.13 1.64 3.162a4.822 4.822 0 00-.666 2.475c0 1.71.87 3.213 2.188 4.096a4.904 4.904 0 01-2.228-.616v.06a4.923 4.923 0 003.946 4.827 4.996 4.996 0 01-2.212.085 4.936 4.936 0 004.604 3.417 9.867 9.867 0 01-6.102 2.105c-.39 0-.779-.023-1.17-.067a13.995 13.995 0 007.557 2.209c9.053 0 13.998-7.496 13.998-13.985 0-.21 0-.42-.015-.63A9.935 9.935 0 0024 4.59z";
  // 分頁的小圖示：開著主題時在 <head> 最後面加一個藍鳥的 icon（瀏覽器用最後一個），X 之後加的東西排到它後面就再移到最後
  const BIRD_ICON =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#1DA1F2" d="' + BIRD + '"/></svg>',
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
  // X 一放進東西就要叫（doomnt-cell、MutationObserver）：晚了會先看到 600px 寬的窄版，X 也會照窄的量高度，變寬後貼文再跳一次（2026-12-11 量到）
  function widenColumn() {
    setClass(root, "xc-home", isHome()); // 首頁清單上面的留白（style.css）要在 X 量位置之前就有
    setClass(root, "xc-wide", isWide());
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
    dropHold();
    if (leaveAlgoPage()) return;
    const home = isHome();
    const surf = (surface = home ? currentTab() : null);
    setClass(root, "xc-home", home);
    setClass(root, "xc-explore", isExplore(pageUrl().pathname));
    if (noAlgo && home && surf === "foryou") toFollowing();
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
    setClass(root, "xc-foryou", home && surf === "foryou");
    renderPostPage();
    hideMedia();
    holdViewer();
    applyCuts();
    let v = null;
    try {
      v = syncPages();
    } catch (err) {
      console.error("[Doomn't] pages", err);
    }
    markSeen(v);
    applyLook();
    try {
      convertNative();
    } catch (err) {
      console.error("[Doomn't] s2t", err);
    }
    translateNative();
  }

  // ---------- X 自己畫的貼文：簡體在本機轉成繁體（2026-12-09 使用者要的） ----------
  // 貼文頁最上面那則、通知等不是 Doomn't 的卡片：直接改 [data-testid="tweetText"] 裡的字（X 有給 lang）。
  // 每個文字節點記住原文和轉好的（nativeS2T）：X 重畫把字換回原文就再轉一次；「看得懂的語言」改了、不用轉了就換回原文。
  // 只換字，不加切換原文的按鈕（不在 X 的 React 畫面裡插東西）；詞跨過連結、表情符號的邊界時只照單字轉
  const nativeS2T = new WeakMap(); // 文字節點 → { orig, conv }
  const nativeText = new WeakMap(); // tweetText → 轉之前的全文（轉過以後 textContent 是繁體，判斷簡繁要用原文）
  function convertNative(box) {
    if (typeof window.doomntS2T !== "function") return;
    for (const el of (box || document).querySelectorAll('[data-testid="tweetText"]')) {
      const done = el.dataset.xcS2t === "1";
      // 不是中文的不用看（X 有時把中文標成日文）。這裡每放進一格就跑一次，不能量位置、看可不可見，
      // 不然每格都逼瀏覽器重排，從貼文按上一頁會卡 0.3 秒（2026-12-10 量到）
      if (!done && !/^(zh|ja)/.test(el.lang)) continue;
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
    if (tabs[1]) tabs[1].click();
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
  new MutationObserver((records) => {
    if (dead) return;
    try {
      widenColumn();
      hideMediaNow(records);
    } catch (err) {
      console.error("[Doomn't] hideMediaNow", err);
    }
    try {
      pinProfileTab();
      syncPages();
      settleReplies();
    } catch (err) {
      console.error("[Doomn't] pages", err);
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
    if (surface || look.classic || shown) schedule(); // 心跳、分頁切換的保險；舊 Twitter 主題：滑鼠移過時 X 會改元素上的顏色
  }, 1000);
  document.addEventListener("click", schedule, true);
  document.addEventListener("visibilitychange", schedule);
  window.addEventListener("resize", schedule);
  // ---------- 鍵盤快速鍵 ----------
  // X 的快速鍵（j k l r t b s u x o Enter . n / g…）X 自己處理。Doomn't 只加 h（上一頁，使用者 2026-12-10 要的；X 沒有單獨用 h）和 ?（清單）。
  // 只在沒有游標在輸入框、沒有視窗或選單開著、沒有按 Cmd／Ctrl／Alt 時動作；g、a 之後 1 秒內的下一個鍵留給 X（g h 是首頁）。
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
      if (afterPrefix || kPrefix) return;
      if (pageKey(key) || coolKey(key)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      // h：上一頁（X 的每一頁都可以）。首頁不動，才不會離開 X；新分頁直接開的沒有上一頁，就回首頁
      if (key === "h") {
        if (isHome()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        if (history.length > 1) history.back();
        else location.href = "/home";
      }
    },
    true,
  );

  doomntI18n.onChange(() => {
    kHelpClose();
    update();
  });
  update();
})();
