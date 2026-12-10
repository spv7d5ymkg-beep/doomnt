// 分析用的統計（使用者 2026-12-10 要的）：看 Doomn't 有沒有讓人少滑、哪個設計有用。common/usage.js 是小視窗顯示用的，這裡比較細。
// 只記數字，不記看了什麼；只存在這台電腦，不會傳到任何地方，使用者自己在小視窗按「匯出」。
//   chrome.storage.local 的 "stats:2026-12-10" = { youtube: {…}, instagram: {…}, x: {…} }，每個網站：
//     v 版本；ms 使用時間；night 其中 0～5 點；opens 打開幾次；quick 其中離開 5 分鐘內又打開的；sess 每次用多久（秒）
//     scroll 捲了幾個螢幕高；binge 連續滑超過 10 分鐘幾次；errors Doomn't 自己的錯誤
//     功能：pageEnd 滑到一頁的底（看到分頁按鈕）；nextAsk／nextCancel／next 按下一頁、取消倒數、真的換頁；
//       cool 新貼文被 5 分鐘倒數擋下；news 載入新貼文；ytHome 打開清空的 YouTube 首頁；imgBlur／imgWait／imgLeave／imgShown X 點進有圖的貼文、點圖片開始等、沒等完就離開、等到了；items 點開幾支影片／幾則貼文
//     名稱後面加 Leave／Stay（pageEnd、cool、ytHome 有）：碰到那個功能 1 分鐘後離開了網站／還在。Leave 的比例就是那個功能多有效
//     set 當天的設定
//   "statsCur" = { youtube: { last: 最近使用, ms: 這一次用多久 }, … }
// 其他 content script 用 doomntStat("名稱") 加一次。
var doomntStat = () => {};
(function () {
  const host = location.hostname;
  const site = /(^|\.)youtube\.com$/.test(host)
    ? "youtube"
    : /(^|\.)instagram\.com$/.test(host)
      ? "instagram"
      : /(^|\.)(x|twitter)\.com$/.test(host)
        ? "x"
        : null;
  if (!site) return;

  const FLUSH_MS = 5000;
  const SESSION_GAP_MS = 30000; // 和 usage.js 一樣
  const QUICK_MS = 5 * 60 * 1000;
  const BINGE_MS = 10 * 60 * 1000;
  const BINGE_GAP_MS = 60000; // 停下來超過 1 分鐘就不算連續
  const AFTER_MS = 60000;
  const version = chrome.runtime.getManifest().version;
  const dayKey = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return "stats:" + d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  };
  const active = () => document.visibilityState === "visible" && document.hasFocus();

  let dead = false;
  let cur = null; // statsCur；null = 還沒讀到
  const days = {}; // 讀過的日子
  let pend = {}; // 還沒寫進去的
  let lastTick = 0;
  let lastFlush = 0;
  const waiting = new Map(); // 碰到功能之後在等 1 分鐘的：名稱 → 計時器
  let settings = {};
  const add = (k, n = 1) => (pend[k] = (pend[k] || 0) + n);

  const OUTCOME = ["pageEnd", "cool", "ytHome"]; // 要看之後有沒有離開的
  doomntStat = (name) => {
    add(name);
    if (!OUTCOME.includes(name) || waiting.has(name)) return;
    waiting.set(
      name,
      setTimeout(() => {
        waiting.delete(name);
        add(name + (active() ? "Stay" : "Leave"));
        if (!active()) flush();
      }, AFTER_MS),
    );
  };
  // 每秒看一次：看到分頁按鈕了沒、換到哪一頁
  let atEnd = false;
  let lastPage = "";
  function watch() {
    const pager = document.querySelector("#xc-pager, #igc-pager, #ytc-pager");
    const r = pager && pager.checkVisibility({ visibilityProperty: true }) && pager.getBoundingClientRect();
    const end = !!r && r.height > 0 && r.top < window.innerHeight && r.bottom > 0;
    if (end && !atEnd) doomntStat("pageEnd");
    atEnd = end;
    const p = location.pathname;
    const page =
      site === "youtube"
        ? p === "/watch" ? "v" + new URLSearchParams(location.search).get("v") : p === "/" ? "home" : ""
        : ((m) => (m ? m[1] : ""))(p.match(site === "x" ? /\/status\/(\d+)/ : /\/p\/([^/]+)/));
    if (page && page !== lastPage) doomntStat(page === "home" ? "ytHome" : "items");
    lastPage = page;
  }

  try {
    const today = dayKey();
    const key = "gray" + { youtube: "Youtube", instagram: "Instagram", x: "X" }[site];
    const readSettings = () =>
      chrome.storage.local.get([key, ...(site === "x" ? ["xPageSize", "xNoAlgo", "xClassic"] : [])], (r) => {
        if (!chrome.runtime.lastError) settings = r;
      });
    readSettings();
    chrome.storage.local.get([today, "statsCur"], (r) => {
      if (chrome.runtime.lastError) return;
      days[today] = r[today] || {};
      cur = r.statsCur || {};
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (Object.keys(changes).some((k) => k === key || /^x(PageSize|NoAlgo|Classic)$/.test(k))) readSettings();
      for (const k in changes) {
        if (k.startsWith("stats:")) days[k] = changes[k].newValue || {};
        else if (k === "statsCur") cur = changes[k].newValue || {};
      }
    });
  } catch {
    dead = true;
  }

  function flush() {
    if (dead || !cur || !Object.keys(pend).length) return;
    lastFlush = Date.now();
    const key = dayKey();
    const day = (days[key] = days[key] || {});
    const rec = (day[site] = day[site] || {});
    if (!Array.isArray(rec.v)) rec.v = [];
    if (!rec.v.includes(version)) rec.v.push(version);
    rec.set = settings; // 當天的設定：比較灰階、每頁幾則等開和關的日子
    const me = (cur[site] = cur[site] || { last: 0, ms: 0 });
    if (pend.ms !== undefined) {
      const gap = lastFlush - me.last;
      if (gap > SESSION_GAP_MS) {
        if (me.ms >= 1000) (rec.sess = rec.sess || []).push(Math.round(me.ms / 1000));
        me.ms = 0;
        rec.opens = (rec.opens || 0) + 1;
        if (gap < QUICK_MS) rec.quick = (rec.quick || 0) + 1;
      }
      me.last = lastFlush;
      me.ms += pend.ms;
    }
    for (const k in pend) rec[k] = Math.round(((rec[k] || 0) + pend[k]) * 10) / 10;
    pend = {};
    try {
      chrome.storage.local.set({ [key]: day, statsCur: cur }, () => void chrome.runtime.lastError);
    } catch {
      dead = true;
    }
  }

  function spend(now) {
    const ms = Math.min(now - lastTick, 2000); // 睡眠、計時器被暫停後醒來：最多算 2 秒
    add("ms", ms);
    if (new Date(now).getHours() < 5) add("night", ms);
  }
  function tick() {
    const now = Date.now();
    if (!active()) {
      if (!lastTick) return;
      spend(now);
      lastTick = 0;
      flush();
      return;
    }
    watch();
    if (lastTick) spend(now);
    else add("ms", 0); // 剛開始使用：馬上記一筆，打開的次數才會更新
    const first = !lastTick;
    lastTick = now;
    if (first || now - lastFlush >= FLUSH_MS) flush();
  }
  setInterval(tick, 1000);
  document.addEventListener("visibilitychange", tick);
  window.addEventListener("focus", tick);
  window.addEventListener("blur", tick);
  window.addEventListener("pagehide", () => {
    if (lastTick) spend(Date.now());
    lastTick = 0;
    for (const [name, timer] of waiting) {
      clearTimeout(timer);
      add(name + "Leave");
    }
    waiting.clear();
    flush();
  });

  // 捲了多少：只算使用者自己捲的（剛動過滾輪、手指、鍵盤，或一小步一小步的——Vimium 會把按鍵攔走）。
  // Instagram 格狀版面開著時，<html> 的捲動是 Doomn't 在背景載入貼文，不算
  let inputAt = 0;
  for (const ev of ["wheel", "touchmove", "keydown", "mousedown"]) window.addEventListener(ev, () => (inputAt = Date.now()), { passive: true, capture: true });
  const tops = new WeakMap();
  let scrollAt = 0;
  let streakAt = 0;
  let binged = false;
  document.addEventListener(
    "scroll",
    (e) => {
      const isDoc = e.target === document;
      const el = isDoc ? document.scrollingElement : e.target;
      if (!el || !active()) return;
      const was = tops.has(el) ? tops.get(el) : el.scrollTop;
      tops.set(el, el.scrollTop);
      if (isDoc && document.documentElement.classList.contains("igc-grid")) return;
      const dy = Math.abs(el.scrollTop - was);
      const now = Date.now();
      if (!dy || (now - inputAt > 1000 && dy > 150)) return;
      add("scroll", dy / window.innerHeight);
      if (now - scrollAt > BINGE_GAP_MS) {
        streakAt = now;
        binged = false;
      }
      scrollAt = now;
      if (!binged && now - streakAt > BINGE_MS) {
        binged = true;
        add("binge");
      }
    },
    { passive: true, capture: true },
  );
  window.addEventListener("error", (e) => {
    if (e.filename && e.filename.startsWith(chrome.runtime.getURL?.("") || "chrome-extension://")) add("errors");
  });
  tick();
})();
