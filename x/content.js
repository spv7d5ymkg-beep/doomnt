// X（x.com）：
// 1. 「為你推薦」貼文額度：每一輪最多看 BUDGET 則，用完後「為你推薦」整條時間軸被蓋住 COOLDOWN_MS，沒有任何繞過方式。
// 2. 「追蹤中」紅線：上次看過的貼文上方畫一條紅線，紅線以下藏起來，顯示「你已經看完了」。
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
(function () {
  const { t } = doomntI18n; // 介面語言（common/i18n.js）

  // ---------- 可調整的數值 ----------
  const BUDGET = 30; // 每一輪「為你推薦」最多幾則
  const COOLDOWN_MS = 2 * 60 * 60 * 1000; // 用完後鎖多久（從算到第 BUDGET 則的那一刻開始）
  const IDLE_RESET_MS = 2 * 60 * 60 * 1000; // 這麼久沒看「為你推薦」，額度重新開始（早上沒用完的不會留到晚上）
  const VISIBLE_RATIO = 0.5; // 貼文至少這個比例在畫面裡才算看到
  const DWELL_MS = 1000; // 而且要停留這麼久
  const SEEN_ID_CAP = 500; // 「追蹤中」最多記住幾則看過的貼文
  const COUNTED_ID_CAP = 300; // 「為你推薦」最多記住幾則算過的貼文（跨輪不重複計算）
  const VISIT_GAP_MS = 30 * 60 * 1000; // 「追蹤中」隔這麼久沒看才算新的一次（重新整理、點進貼文再回來都還是同一次）
  const HEARTBEAT_MS = 30 * 1000; // 停在「為你推薦」時多久記一次「最近還在看」

  const root = document.documentElement;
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

  // ---------- 額度狀態（chrome.storage.local 的 xBudget，所有分頁共用） ----------
  //   xBudget = { count: 這一輪算了幾則, ids: [最近算過的貼文 ID，跨輪保留、最多 COUNTED_ID_CAP 則], lockedUntil, lastAt: 最近一次在看「為你推薦」的時間 }
  // ID 跨輪保留：解鎖時畫面上那幾則、重新整理後又排在最上面的那幾則，上一輪算過的就不再算
  // 另外把 lockedUntil 記在 x.com 自己的 localStorage：chrome.storage 是非同步的，
  // 等它回來之前時間軸可能已經畫出來了，所以一開始先照這份上鎖（跟 common/gray.js 同一個做法）
  const LOCAL_LOCK = "doomntXLockedUntil";
  let budget = null; // null = 還沒讀到
  const fresh = (ids) => ({ count: 0, ids: ids || [], lockedUntil: 0, lastAt: 0 });
  function normBudget(b, now) {
    b = b && typeof b === "object" ? b : fresh();
    b = {
      count: +b.count || 0,
      ids: Array.isArray(b.ids) ? b.ids : [],
      lockedUntil: +b.lockedUntil || 0,
      lastAt: +b.lastAt || 0,
    };
    // 冷卻結束，或是很久沒看「為你推薦」：新的一輪
    if (b.lockedUntil ? now >= b.lockedUntil : b.lastAt && now - b.lastAt > IDLE_RESET_MS) return fresh(b.ids);
    return b;
  }
  const locked = () => !!budget && budget.lockedUntil > Date.now();
  function saveBudget() {
    store({ xBudget: budget });
    try {
      if (budget.lockedUntil) localStorage.setItem(LOCAL_LOCK, String(budget.lockedUntil));
      else localStorage.removeItem(LOCAL_LOCK);
    } catch {}
  }
  try {
    if (+localStorage.getItem(LOCAL_LOCK) > Date.now()) root.classList.add("xc-blocked");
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

  // ---------- 讀取設定，並跟著其他分頁的變動 ----------
  try {
    chrome.storage.local.get({ xBudget: null, xFollowing: null }, (r) => {
      if (chrome.runtime.lastError) return;
      budget = normBudget(r.xBudget, Date.now());
      following = normFollowing(r.xFollowing);
      saveBudget(); // 同步 localStorage，順便把過期的狀態寫回去
      if (tab === "following") enterFollowing();
      update();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.xBudget) {
        budget = normBudget(changes.xBudget.newValue, Date.now());
        update();
      }
      if (changes.xFollowing && !followingDirty) following = normFollowing(changes.xFollowing.newValue);
    });
  } catch {
    dead = true;
  }

  // ---------- 找到頁面上的東西 ----------
  const isHome = () => location.pathname === "/home";
  const column = () => document.querySelector('[data-testid="primaryColumn"]');
  function timelineSection() {
    const col = column();
    return col && col.querySelector("section");
  }
  // 目前選的分頁："foryou"、"following"、"other"（釘選的列表），找不到分頁列就是 null
  function tabList() {
    const col = column();
    return col && [...col.querySelectorAll('[role="tablist"]')].find((l) => l.querySelector('[role="tab"]'));
  }
  function currentTab() {
    const list = tabList();
    if (!list) return null;
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const i = tabs.findIndex((el) => el.getAttribute("aria-selected") === "true");
    return i === 0 ? "foryou" : i === 1 ? "following" : i > 1 ? "other" : null;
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

  // ---------- 看到一則貼文：至少一半在畫面裡、停留 1 秒 ----------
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
    // 停留期間被拿掉、分頁切到背景、換了分頁或離開首頁：不算
    if (!el.isConnected || document.visibilityState !== "visible" || !isHome()) return;
    const id = postId(el);
    if (!id) return;
    const now = Date.now();
    tab = currentTab();
    if (tab === "foryou") countForYou(id, now);
    else if (tab === "following") markFollowingSeen(id, now);
    // 停留超過 1 秒後還一直在畫面裡的話不會再觸發，換一則再回來時才會重新計時（但 ID 只算一次）
  }
  function countForYou(id, now) {
    if (!budget) return;
    budget = normBudget(budget, now);
    if (locked() || budget.ids.includes(id)) return;
    budget.ids.push(id);
    if (budget.ids.length > COUNTED_ID_CAP) budget.ids.splice(0, budget.ids.length - COUNTED_ID_CAP);
    budget.count++;
    budget.lastAt = now;
    if (budget.count >= BUDGET) budget.lockedUntil = now + COOLDOWN_MS;
    saveBudget();
    update();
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

  // ---------- 「為你推薦」：計數器與封鎖畫面 ----------
  // 都是自己放在 <body> 上的元素，不放進 X 的 React 元件裡
  let counter = null;
  let block = null;
  function timeText(ms) {
    return new Date(ms).toLocaleTimeString(doomntI18n.lang === "en" ? "en-US" : "zh-TW", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  }
  function renderForYou(section) {
    const onForYou = isHome() && tab === "foryou";
    const isLocked = locked();
    // 計數器：上方分頁列的右端（「+」按鈕左邊），不壓到貼文
    const showCounter = onForYou && !!budget && !isLocked && !!document.body;
    if (showCounter && !counter) {
      counter = document.createElement("div");
      counter.id = "xc-counter";
      counter.setAttribute("aria-live", "polite");
      document.body.appendChild(counter);
    }
    if (counter) {
      setClass(counter, "xc-show", showCounter);
      if (showCounter) {
        setText(counter, t("xCounter", { n: budget.count, max: BUDGET }));
        const list = tabList();
        if (list) {
          const r = list.getBoundingClientRect();
          const left = Math.round(r.right - counter.offsetWidth - 12) + "px";
          const top = Math.round(r.top + (r.height - counter.offsetHeight) / 2) + "px";
          if (counter.style.left !== left) counter.style.left = left;
          if (counter.style.top !== top) counter.style.top = top;
        }
      }
    }
    // 封鎖畫面：放在時間軸區塊最後面（時間軸本身由 style.css 藏起來）
    const showBlock = onForYou && isLocked && !!section;
    if (showBlock) {
      if (!block) {
        block = document.createElement("div");
        block.id = "xc-block";
        block.innerHTML = '<div class="xc-card"><div class="xc-title"></div><div class="xc-desc"></div></div>';
      }
      if (block.parentElement !== section) section.appendChild(block);
      setText(block.querySelector(".xc-title"), t("xBlockTitle"));
      setText(block.querySelector(".xc-desc"), t("xBlockDesc", { max: BUDGET, time: timeText(budget.lockedUntil) }));
    } else if (block && block.parentElement) block.remove();
  }
  // 冷卻結束時自己解鎖（不用等使用者動）
  let unlockTimer = 0;
  function scheduleUnlock() {
    clearTimeout(unlockTimer);
    if (!locked()) return;
    unlockTimer = setTimeout(() => {
      budget = normBudget(budget, Date.now());
      saveBudget();
      update();
    }, budget.lockedUntil - Date.now() + 50);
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
  function renderFollowing(section) {
    const on = isHome() && tab === "following" && !!section && !!prevSeen && prevSeen.size > 0;
    const cells = section ? [...section.querySelectorAll('[data-testid="cellInnerDiv"]')] : [];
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
    for (const el of document.querySelectorAll("[data-xc-cut]")) {
      if (el !== list || !hide) {
        el.removeAttribute("data-xc-cut");
        el.style.removeProperty("--xc-cut");
      }
    }
    if (hide && list && lineCell) {
      const m = lineCell.style.transform.match(/translateY\(([-\d.]+)px\)/);
      const top = m ? parseFloat(m[1]) : lineCell.offsetTop;
      const cut = Math.ceil(top + lineCell.offsetHeight) + "px";
      if (!list.hasAttribute("data-xc-cut")) list.setAttribute("data-xc-cut", "");
      if (list.style.getPropertyValue("--xc-cut") !== cut) list.style.setProperty("--xc-cut", cut);
    }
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

  // ---------- 主檢查 ----------
  let tab = null;
  let lastTab = null;
  let lastHome = false;
  let heartbeatAt = 0;
  function update() {
    if (dead) return;
    const home = isHome();
    tab = home ? currentTab() : null;
    setClass(root, "xc-home", home);
    setClass(root, "xc-tab-foryou", tab === "foryou");
    setClass(root, "xc-tab-following", tab === "following");
    setClass(root, "xc-tab-other", tab === "other");
    if (budget) setClass(root, "xc-blocked", locked());
    // 進入「追蹤中」（整頁載入、從別的分頁或頁面切過來）：拍一張「上次看過」的快照
    const inFollowing = home && tab === "following";
    if (inFollowing && !(lastHome && lastTab === "following")) {
      resetFollowingView();
      enterFollowing();
    }
    lastHome = home;
    lastTab = tab;
    // 停在「為你推薦」：記下「最近還在看」，兩小時沒看才會重新開始
    const now = Date.now();
    if (home && tab === "foryou" && budget && !locked() && document.visibilityState === "visible" && now - heartbeatAt > HEARTBEAT_MS) {
      heartbeatAt = now;
      budget = normBudget(budget, now);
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
    const section = home ? timelineSection() : null;
    observeArticles(section);
    renderForYou(section);
    renderFollowing(section);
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
  new MutationObserver(schedule).observe(document, { childList: true, subtree: true });
  // 站內換頁（網址變了）、點分頁（aria-selected 變了不會有 childList 變動）、回到前景、視窗大小改變
  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      schedule();
    }
    if (isHome() || look.classic) schedule(); // 心跳、分頁切換的保險；舊 Twitter 藍：滑鼠移過時 X 會改元素上的顏色
  }, 1000);
  document.addEventListener("click", schedule, true);
  document.addEventListener("visibilitychange", schedule);
  window.addEventListener("resize", schedule);
  doomntI18n.onChange(update);
  update();
})();
