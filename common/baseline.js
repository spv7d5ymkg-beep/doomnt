// 對照期（使用者 2026-12-10 要的）：小視窗按「開始」之後 7 天，Doomn't 的功能全部關掉、只記使用統計，用來跟平常比。時間到自動恢復。
//   chrome.storage.local 的 baseline = { start, until }
// chrome.storage 是非同步的，讀到時功能已經跑起來了，所以另外記在網站自己的 localStorage（doomntOff = 結束時間），一開始就知道；
// 兩邊不一樣（剛開始、剛結束）就更新 localStorage 再重新整理一次。
// 關掉的方法：各 content script 開頭看 doomntOff；CSS 裡不靠 Doomn't class 的規則都加上 :where(html:not(.doomnt-off))。
var doomntOff = false;
(function () {
  const KEY = "doomntOff";
  const read = () => {
    try {
      return +localStorage.getItem(KEY) || 0;
    } catch {
      return 0;
    }
  };
  doomntOff = read() > Date.now();
  if (doomntOff) document.documentElement.classList.add("doomnt-off");
  function sync(b) {
    const until = b && b.until > Date.now() ? b.until : 0;
    try {
      if (until) localStorage.setItem(KEY, String(until));
      else localStorage.removeItem(KEY);
    } catch {}
    if (read() > Date.now() !== doomntOff && !!until !== doomntOff) location.reload();
  }
  try {
    chrome.storage.local.get({ baseline: null }, (r) => {
      if (!chrome.runtime.lastError) sync(r.baseline);
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.baseline) sync(changes.baseline.newValue);
    });
  } catch {}
})();
