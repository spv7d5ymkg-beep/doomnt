// 開關和語言都存在 chrome.storage.local，content script 會即時跟著改

// 4chan 過濾
const box = document.getElementById("fourchan");
chrome.storage.local.get({ fourchan: true }, ({ fourchan }) => {
  box.checked = fourchan;
});
box.addEventListener("change", () => {
  chrome.storage.local.set({ fourchan: box.checked });
});

// Instagram：首頁右側的推薦帳號、右下角的訊息按鈕（預設都藏起來）
// 灰階模式：每個網站各一個開關（預設關閉，見 common/gray.js）
for (const [id, key, def] of [
  ["igSuggest", "igSuggestHidden", true],
  ["igDm", "igDmHidden", true],
  ["grayYoutube", "grayYoutube", false],
  ["grayInstagram", "grayInstagram", false],
  ["grayFourchan", "grayFourchan", false],
  ["grayX", "grayX", false],
  ["xClassic", "xClassic", false],
  ["xTwemoji", "xTwemoji", false],
  ["xLimitsOn", "xLimitsOn", true],
]) {
  const el = document.getElementById(id);
  chrome.storage.local.get({ [key]: def }, (r) => {
    el.checked = r[key];
  });
  el.addEventListener("change", () => {
    chrome.storage.local.set({ [key]: el.checked });
  });
}

// 語言：選單顯示目前的語言（還沒選過就是跟著瀏覽器的那個），選了就存起來
const select = document.getElementById("lang");
function applyLang(lang) {
  select.value = lang;
  document.documentElement.lang = lang === "en" ? "en" : "zh-Hant-TW";
  for (const el of document.querySelectorAll("[data-i18n]")) {
    el.textContent = doomntI18n.t(el.dataset.i18n);
  }
}
// ---------- 使用統計（資料由 common/usage.js 記錄） ----------
const SITES = [
  ["youtube", "YouTube"],
  ["instagram", "Instagram"],
  ["fourchan", "4chan"],
  ["x", "X"],
];
let usageDays = {};
const dayKey = (d) => {
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
};
const dayTotal = (key) => SITES.reduce((sum, [id]) => sum + (((usageDays[key] || {})[id] || {}).ms || 0), 0);
function fmt(ms) {
  const t = doomntI18n.t;
  const min = Math.floor(ms / 60000);
  if (min < 1) return t("lessMin");
  if (min < 60) return t("mOnly", { m: min });
  return t("hm", { h: Math.floor(min / 60), m: min % 60 });
}
function renderStats() {
  const t = doomntI18n.t;
  const now = new Date();
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
  const todayKey = dayKey(days[6]);
  const yesterdayKey = dayKey(days[5]);
  const today = usageDays[todayKey] || {};
  const total = dayTotal(todayKey);

  document.getElementById("totalTime").textContent = total ? fmt(total) : t("none");
  // 和昨天比：差不到 1 分鐘當成一樣
  const delta = document.getElementById("totalDelta");
  delta.className = "stat-delta";
  if (!usageDays[yesterdayKey]) delta.textContent = t("noYesterday");
  else {
    const diff = total - dayTotal(yesterdayKey);
    if (Math.abs(diff) < 60000) delta.textContent = t("same");
    else {
      delta.textContent = (diff > 0 ? "▲ " : "▼ ") + fmt(Math.abs(diff)) + " " + t("vsYesterday");
      delta.classList.add(diff > 0 ? "up" : "down");
    }
  }

  const sites = document.getElementById("sites");
  sites.textContent = "";
  for (const [id, name] of SITES) {
    const s = today[id] || {};
    const cells = [
      ["site", name],
      ["time" + (s.ms ? "" : " unused"), s.ms ? fmt(s.ms) : s.opens ? t("lessMin") : "–"],
      ["opens", t("opens", { n: s.opens || 0 })],
    ];
    for (const [cls, text] of cells) {
      const el = document.createElement("span");
      el.className = cls;
      el.textContent = text;
      sites.appendChild(el);
    }
  }

  const week = document.getElementById("week");
  week.textContent = "";
  const totals = days.map((d) => dayTotal(dayKey(d)));
  const max = Math.max(...totals, 60000);
  const names = t("weekdays");
  days.forEach((d, i) => {
    const col = document.createElement("div");
    col.className = "day" + (i === 6 ? " today" : "");
    col.title = d.getMonth() + 1 + "/" + d.getDate() + "：" + (totals[i] ? fmt(totals[i]) : t("none"));
    const track = document.createElement("div");
    track.className = "track";
    const bar = document.createElement("div");
    bar.className = "bar";
    bar.style.height = Math.round((totals[i] / max) * 100) + "%";
    track.appendChild(bar);
    const label = document.createElement("span");
    label.textContent = names[d.getDay()];
    col.append(track, label);
    week.appendChild(col);
  });
  week.setAttribute(
    "aria-label",
    t("last7") + "：" + days.map((d, i) => d.getMonth() + 1 + "/" + d.getDate() + " " + (totals[i] ? fmt(totals[i]) : t("none"))).join("、")
  );
}
chrome.storage.local.get({ usage: null }, (r) => {
  usageDays = (r.usage && r.usage.days) || {};
  renderStats();
});
// 小視窗開著時，正在用的分頁寫入新的數字就跟著更新
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.usage) return;
  usageDays = (changes.usage.newValue && changes.usage.newValue.days) || {};
  renderStats();
});
doomntI18n.onChange(renderStats);

// ---------- 自我檢查的結果（資料由 common/health.js 記錄） ----------
// 連續失敗 HEALTH_FAILS 次以上才提醒；超過 HEALTH_MAX_AGE 沒再檢查到的項目不算（那個功能可能已經拿掉了）
const HEALTH_FAILS = 2;
const HEALTH_MAX_AGE = 14 * 24 * 3600 * 1000;
let health = {};
function renderHealth() {
  const t = doomntI18n.t;
  for (const box of document.querySelectorAll("[data-health]")) {
    const id = box.dataset.health;
    const dot = document.querySelector('[data-health-dot="' + id + '"]');
    const entries = Object.entries(health[id] || {}).filter(([, v]) => v && Date.now() - v.at < HEALTH_MAX_AGE);
    const bad = entries.filter(([, v]) => !v.ok && v.fails >= HEALTH_FAILS).map(([k]) => k);
    const state = !entries.length ? "" : bad.length ? "warn" : "ok";
    dot.className = "health-dot" + (state ? " " + state : "");
    box.className = "health" + (state ? " " + state : "");
    box.textContent = !entries.length
      ? t("healthNone")
      : bad.length
        ? t("healthWarn", { n: bad.length })
        : t("healthOk", { n: entries.length });
    dot.title = box.textContent;
    if (bad.length) {
      const ul = document.createElement("ul");
      for (const k of bad) {
        const li = document.createElement("li");
        li.textContent = t(k);
        ul.appendChild(li);
      }
      box.appendChild(ul);
    }
  }
}
chrome.storage.local.get({ health: null }, (r) => {
  health = r.health || {};
  renderHealth();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.health) return;
  health = changes.health.newValue || {};
  renderHealth();
});
doomntI18n.onChange(renderHealth);

// ---------- X 額度、滑桿和新聞上限（資料由 x/content.js 記錄） ----------
// 額度：為你推薦、每個釘選主題、趨勢和新聞貼文各自一份（xBudgets）；上限用滑桿調（xLimits，10～200）。
// 這裡顯示為你推薦的狀態；規則和 x/content.js 一樣：冷卻結束、或是 2 小時沒看，就是新的一輪
const X_LIMITS = { foryou: 100, topic: 50, news: 50 };
const X_IDLE_RESET_MS = 2 * 60 * 60 * 1000;
const X_NEWS_CAP = 10;
const X_NEWS_WINDOW_MS = 2 * 60 * 60 * 1000;
let xBudgets = null;
let xLimits = { ...X_LIMITS };
let xNews = null;
const hhmm = (ms) =>
  new Date(ms).toLocaleTimeString(doomntI18n.lang === "en" ? "en-US" : "zh-TW", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
function renderXBudget() {
  const t = doomntI18n.t;
  const now = Date.now();
  let b = (xBudgets && xBudgets.foryou) || {};
  if (b.lockedUntil ? now >= b.lockedUntil : b.lastAt && now - b.lastAt > X_IDLE_RESET_MS) b = {};
  let n = xNews || {};
  if (n.windowStart && now - n.windowStart >= X_NEWS_WINDOW_MS) n = {};
  const max = xLimits.foryou;
  const value = document.getElementById("xBudget");
  const desc = document.getElementById("xBudgetDesc");
  const newsLine = t("xNewsLeft", { n: (n.ids || []).length, max: X_NEWS_CAP });
  if (b.lockedUntil) {
    value.textContent = t("xCounter", { n: b.count || max, max });
    value.className = "budget-value locked";
    desc.textContent = t("xBudgetLocked", { time: hhmm(b.lockedUntil) }) + "\n" + newsLine;
  } else {
    value.textContent = t("xCounter", { n: b.count || 0, max });
    value.className = "budget-value";
    desc.textContent = t("xBudgetDesc", { max }) + "\n" + newsLine;
  }
  for (const [id, key] of [
    ["xLimitForYou", "foryou"],
    ["xLimitTopic", "topic"],
    ["xLimitNews", "news"],
  ]) {
    const input = document.getElementById(id);
    if (document.activeElement !== input) input.value = xLimits[key];
    input.nextElementSibling.textContent = input.value;
  }
}
// 滑桿：拖的時候即時顯示數字，放開時存起來（content script 跟著更新）
for (const [id, key] of [
  ["xLimitForYou", "foryou"],
  ["xLimitTopic", "topic"],
  ["xLimitNews", "news"],
]) {
  const input = document.getElementById(id);
  input.addEventListener("input", () => (input.nextElementSibling.textContent = input.value));
  input.addEventListener("change", () => {
    xLimits = { ...xLimits, [key]: +input.value };
    chrome.storage.local.set({ xLimits });
  });
}
// X 貼文清單每頁幾則（xPageSize，10～100，預設 50；x/content.js 跟著改）
{
  const input = document.getElementById("xPageSize");
  const out = input.nextElementSibling;
  chrome.storage.local.get({ xPageSize: 50 }, (r) => {
    input.value = r.xPageSize;
    out.textContent = input.value;
  });
  input.addEventListener("input", () => (out.textContent = input.value));
  input.addEventListener("change", () => chrome.storage.local.set({ xPageSize: +input.value }));
}
// 額度關掉時（xLimitsOn = false）：狀態和滑桿收起來
function showXLimits(on) {
  for (const el of document.querySelectorAll("[data-x-limits]")) el.hidden = !on;
}
chrome.storage.local.get({ xLimitsOn: true }, (r) => showXLimits(r.xLimitsOn !== false));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.xLimitsOn) showXLimits(changes.xLimitsOn.newValue !== false);
});
chrome.storage.local.get({ xBudgets: null, xLimits: null, xNews: null }, (r) => {
  xBudgets = r.xBudgets;
  xLimits = { ...X_LIMITS, ...(r.xLimits || {}) };
  xNews = r.xNews;
  renderXBudget();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || (!changes.xBudgets && !changes.xNews && !changes.xLimits)) return;
  if (changes.xBudgets) xBudgets = changes.xBudgets.newValue;
  if (changes.xNews) xNews = changes.xNews.newValue;
  if (changes.xLimits) xLimits = { ...X_LIMITS, ...(changes.xLimits.newValue || {}) };
  renderXBudget();
});
doomntI18n.onChange(renderXBudget);

applyLang(doomntI18n.lang);
doomntI18n.onChange(applyLang);
select.addEventListener("change", () => {
  chrome.storage.local.set({ lang: select.value });
});
