// 灰階模式：工具列小視窗裡每個網站各有一個開關（grayYoutube／grayInstagram／grayX，預設關閉）。
// 開啟時在 <html> 加上 doomnt-gray，實際的濾鏡在 common/gray.css（只有內容變黑白，介面和頭像不變）。
// chrome.storage 是非同步的，等它回來頁面可能已經先用彩色畫了一格；
// 所以把上次的狀態另外記在這個網站自己的 localStorage，一開始先照它套用，讀到真正的設定後再修正。
(function () {
  const host = location.hostname;
  const key = /(^|\.)youtube\.com$/.test(host)
    ? "grayYoutube"
    : /(^|\.)instagram\.com$/.test(host)
      ? "grayInstagram"
        : /(^|\.)(x|twitter)\.com$/.test(host)
          ? "grayX"
          : null;
  if (!key) return;
  const LOCAL_KEY = "doomntGray";
  function apply(on) {
    on = !!on;
    const root = document.documentElement;
    if (root.classList.contains("doomnt-gray") !== on) root.classList.toggle("doomnt-gray", on);
    try {
      if (on) localStorage.setItem(LOCAL_KEY, "1");
      else localStorage.removeItem(LOCAL_KEY);
    } catch {}
  }
  try {
    if (localStorage.getItem(LOCAL_KEY)) document.documentElement.classList.add("doomnt-gray");
  } catch {}
  // Instagram：大部分內容圖由 gray.css 照網址判斷（等 load 才標的話會先彩色一下，使用者 2026-12-11 回報）。
  // 剩下的（網址看不出來的）沒有穩定的標記可以分，用圖片原始大小分：頭像、精選動態封面最大 320px，內容都更大（2026-12-10）
  if (key === "grayInstagram")
    document.addEventListener(
      "load",
      (e) => {
        const img = e.target;
        if (img.tagName !== "IMG") return;
        // 個人頁最上面的大頭貼原圖也可能很大：外層是圓的就是頭像
        let round = false;
        for (let el = img, i = 0; el && i < 4; el = el.parentElement, i++) round = round || getComputedStyle(el).borderRadius === "50%";
        img.toggleAttribute("data-doomnt-gray", img.naturalWidth > 320 && !round);
      },
      true,
    );
  try {
    chrome.storage.local.get({ [key]: false }, (r) => {
      if (!chrome.runtime.lastError) apply(r[key]);
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[key]) apply(changes[key].newValue);
    });
  } catch {}
})();
