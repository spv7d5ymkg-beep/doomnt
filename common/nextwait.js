// 「下一頁」要等幾秒才換頁（YouTube 訂閱內容、Instagram 貼文格狀版面；X 在 x/content.js 自己做）。2026-12-05 使用者要的。
// 按了「下一頁」：按鈕倒數「下一頁 →（5）」…，數完才換頁；倒數中再按一次取消。「上一頁」不用等。
// tag 用來認是哪一個地方的哪一頁（例如 網址|頁碼）：換了地方、換了頁，倒數就不算數（數完時 onDone 自己再檢查一次）。
var doomntNextWait = (() => {
  const SECONDS = 5;
  let w = null; // { tag, until, timer }
  // 倒數中還剩幾秒（不是這個 tag 就是 0）
  function left(tag) {
    return w && w.tag === tag ? Math.max(1, Math.ceil((w.until - Date.now()) / 1000)) : 0;
  }
  function cancel() {
    if (w) clearInterval(w.timer);
    w = null;
  }
  // 按了「下一頁」：沒在倒數就開始（onTick 每 0.2 秒叫一次，用來更新按鈕上的秒數），同一個 tag 正在倒數就取消
  function toggle(tag, onTick, onDone) {
    if (w && w.tag === tag) {
      cancel();
      doomntStat("nextCancel");
      onTick();
      return;
    }
    cancel();
    doomntStat("nextAsk");
    const me = { tag, until: Date.now() + SECONDS * 1000 };
    w = me;
    me.timer = setInterval(() => {
      if (w !== me) return;
      if (Date.now() >= me.until) {
        cancel();
        doomntStat("next");
        onDone();
      } else onTick();
    }, 200);
    onTick();
  }
  // 按鈕文字：倒數中是「下一頁 →（N）」，滑鼠停上去提示再按一次取消
  function label(btn, tag, text) {
    const n = left(tag);
    const want = n ? doomntI18n.t("nextWait", { n }) : text;
    if (btn.textContent !== want) btn.textContent = want;
    const title = n ? doomntI18n.t("nextCancel") : "";
    if (btn.title !== title) btn.title = title;
    if (btn.hasAttribute("data-doomnt-wait") !== !!n) btn.toggleAttribute("data-doomnt-wait", !!n);
  }
  return { left, cancel, toggle, label };
})();
