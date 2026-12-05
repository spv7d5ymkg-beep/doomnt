// 開發用自動重載（只在開發者的資料夾裡有作用）。
// 擴充功能是「載入未封裝項目」安裝的，改完程式通常要到 chrome://extensions 按重新載入。
// 有了這個檔案後，開發時只要寫入 dev/.stamp（例如 `date +%s > dev/.stamp`），
// 開著的 YouTube／Instagram／X／4chan 分頁就會讓擴充功能自己重載，再重新整理頁面。
// - dev/.stamp 列在 .gitignore 裡，從 GitHub 下載的版本沒有這個檔：這裡會回覆 dev:false，
//   dev/reload.js 就不再詢問，什麼事都不做。
// - 基準值存在 chrome.storage.session：service worker 被關掉再叫醒時還在，擴充功能重載後會清空，
//   重載後第一次讀到的 stamp 就是新的基準。
const STAMP_URL = chrome.runtime.getURL("dev/.stamp");
let prod = false; // 讀不到 stamp：正式版，之後都不再讀

async function readStamp() {
  try {
    const r = await fetch(STAMP_URL, { cache: "no-store" });
    return r.ok ? (await r.text()).trim() : null;
  } catch {
    return null;
  }
}

async function check() {
  if (prod) return { dev: false };
  const stamp = await readStamp();
  if (stamp === null) {
    prod = true;
    return { dev: false };
  }
  const { devBaseline } = await chrome.storage.session.get("devBaseline");
  if (devBaseline === undefined) {
    await chrome.storage.session.set({ devBaseline: stamp });
    return { dev: true, build: stamp };
  }
  if (devBaseline === stamp) return { dev: true, build: stamp };
  setTimeout(() => chrome.runtime.reload(), 50); // 先讓回覆送出去
  return { dev: true, reload: true };
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg !== "doomnt-dev-check") return;
  check().then(reply);
  return true;
});
