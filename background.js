// 背景程式（service worker）：目前只做一件事——幫 X 的頁面用貼文 ID 查回貼文內容。
// x/content.js 在「這一輪看過的貼文」副本缺內容時（例如這個功能做好之前算的貼文），會傳 ID 過來；
// 這裡向 X 自己嵌入推文用的公開服務（cdn.syndication.twimg.com）查。從 X 的頁面直接連會被 X 的安全政策擋下，所以由這裡查。
// 只送出貼文 ID，不送任何帳號資料。
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "xTweet" || !/^\d+$/.test(String(msg.id))) return;
  const id = String(msg.id);
  // 嵌入服務要的 token（X 的嵌入程式就是這樣算的）
  const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
  fetch("https://cdn.syndication.twimg.com/tweet-result?id=" + id + "&lang=en&token=" + token, { credentials: "omit" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => sendResponse({ ok: !!j, tweet: j }))
    .catch(() => sendResponse({ ok: false }));
  return true; // 非同步回覆
});
