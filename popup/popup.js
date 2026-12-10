// 開關和語言都存在 chrome.storage.local，content script 會即時跟著改

// Instagram：首頁右側的推薦帳號、右下角的訊息按鈕（預設都藏起來）
// 灰階模式：每個網站各一個開關（預設關閉，見 common/gray.js）
for (const [id, key, def] of [
  ["igSuggest", "igSuggestHidden", true],
  ["igDm", "igDmHidden", true],
  ["grayYoutube", "grayYoutube", false],
  ["grayInstagram", "grayInstagram", false],
  ["grayX", "grayX", false],
  ["xClassic", "xClassic", false],
  ["xNoAlgo", "xNoAlgo", true],
  ["xHideDrawers", "xHideDrawers", true],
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
  document.getElementById("xKeys").replaceChildren(doomntI18n.xKeyList());
}
// ---------- 使用統計（資料由 common/usage.js 記錄） ----------
const SITES = [
  ["youtube", "YouTube"],
  ["instagram", "Instagram"],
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

// ---------- 分析資料（common/stats.js 記錄）：匯出成檔案、對照期（common/baseline.js） ----------
document.getElementById("export").addEventListener("click", () => {
  chrome.storage.local.get(null, (all) => {
    const days = {};
    for (const k of Object.keys(all).sort()) if (k.startsWith("stats:")) days[k.slice(6)] = all[k];
    const settings = {};
    for (const k of ["igSuggestHidden", "igDmHidden", "grayYoutube", "grayInstagram", "grayX", "xClassic", "xNoAlgo", "xHideDrawers", "xPageSize", "xKnownLangs"]) if (k in all) settings[k] = all[k];
    const out = { version: chrome.runtime.getManifest().version, exported: new Date().toISOString(), baseline: all.baseline || null, settings, health: all.health || {}, current: all.statsCur || {}, days };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: "application/json" }));
    a.download = "doomnt-stats-" + dayKey(new Date()) + ".json";
    a.click();
  });
});
{
  const DAY = 24 * 3600 * 1000;
  const title = document.getElementById("baseTitle");
  const btn = document.getElementById("baseBtn");
  let base = null;
  const on = () => !!base && base.until > Date.now();
  const render = () => {
    title.textContent = on() ? doomntI18n.t("baseOn", { n: Math.ceil((base.until - Date.now()) / DAY) }) : doomntI18n.t("baseTitle");
    btn.textContent = doomntI18n.t(on() ? "baseStop" : "baseStart");
  };
  chrome.storage.local.get({ baseline: null }, (r) => {
    base = r.baseline;
    render();
  });
  btn.addEventListener("click", () => {
    const now = Date.now();
    base = on() ? { ...base, until: now } : { start: now, until: now + 7 * DAY };
    chrome.storage.local.set({ baseline: base });
    render();
  });
  doomntI18n.onChange(render);
}

// ---------- X ----------
// X 看得懂的語言（xKnownLangs：X 的語言代碼陣列，中文是 zh-Hant／zh-Hans；還沒選過就是瀏覽器語言加英文）：其他語言的貼文用 Grok 翻譯（x/content.js 的 wantTr）
{
  const LANGS = [
    ["zh-Hant", "繁體中文"], ["zh-Hans", "简体中文"], ["en", "English"], ["ja", "日本語"], ["ko", "한국어"], ["es", "Español"], ["fr", "Français"],
    ["de", "Deutsch"], ["pt", "Português"], ["it", "Italiano"], ["ru", "Русский"], ["uk", "Українська"], ["ar", "العربية"],
    ["th", "ไทย"], ["vi", "Tiếng Việt"], ["id", "Indonesia"], ["tr", "Türkçe"], ["hi", "हिन्दी"],
  ];
  const box = document.getElementById("xKnownLangs");
  // 中文分繁體、簡體（x/content.js 的 zhOf、defaultKnown 一樣）；2.78 存的 zh（不分繁簡）當繁體
  const nav = navigator.language || "en";
  const base = nav.toLowerCase().split("-")[0];
  const def = [...new Set([base === "zh" ? (/^zh-(cn|sg|hans)/i.test(nav) ? "zh-Hans" : "zh-Hant") : base, "en"])];
  chrome.storage.local.get({ xKnownLangs: null }, (r) => {
    const known = new Set(Array.isArray(r.xKnownLangs) ? r.xKnownLangs.map((x) => (x === "zh" ? "zh-Hant" : x)) : def);
    for (const [code, name] of LANGS) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = code;
      input.checked = known.has(code);
      const span = document.createElement("span");
      span.textContent = name;
      label.append(input, span);
      box.appendChild(label);
      input.addEventListener("change", () => {
        if (input.checked) known.add(code);
        else known.delete(code);
        chrome.storage.local.set({ xKnownLangs: [...known] });
      });
    }
  });
}

// X 貼文清單每頁幾則（xPageSize：10 或 30，預設 10；2.67 以前是 10～100 的滑桿，20 以下當 10、以上當 30。x/content.js 跟著改）
{
  const radios = document.querySelectorAll('input[name="xPageSize"]');
  chrome.storage.local.get({ xPageSize: 10 }, (r) => {
    const v = +r.xPageSize > 20 ? "30" : "10";
    for (const el of radios) el.checked = el.value === v;
  });
  for (const el of radios) el.addEventListener("change", () => el.checked && chrome.storage.local.set({ xPageSize: +el.value }));
}
applyLang(doomntI18n.lang);
doomntI18n.onChange(applyLang);
select.addEventListener("change", () => {
  chrome.storage.local.set({ lang: select.value });
});
