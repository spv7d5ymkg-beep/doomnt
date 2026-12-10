// Service worker：開發用自動重載（dev/worker.js），加上更新時的一次性清理。
importScripts("dev/worker.js");

// 2.69 拿掉了 4chan（使用者要的，2026-12-05）：把留下來的使用時間、自我檢查結果和設定都刪掉
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get({ usage: null, health: null }, ({ usage, health }) => {
    const set = {};
    if (usage && typeof usage === "object") {
      for (const d of Object.values(usage.days || {})) if (d) delete d.fourchan;
      if (usage.last) delete usage.last.fourchan;
      set.usage = usage;
    }
    if (health && health.fourchan) {
      delete health.fourchan;
      set.health = health;
    }
    chrome.storage.local.set(set);
    chrome.storage.local.remove(["fourchan", "grayFourchan", "baseline"]);
  });
});
