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

// 3.9.5：灰階模式從每個網站一個開關改成一個（grayAll）。原本任何一個網站開著就算開
chrome.runtime.onInstalled.addListener(() => {
  const old = ["grayYoutube", "grayInstagram", "grayX"];
  chrome.storage.local.get(["grayAll", ...old], (r) => {
    if (r.grayAll === undefined && old.some((k) => r[k])) chrome.storage.local.set({ grayAll: true });
    chrome.storage.local.remove(old);
  });
});
