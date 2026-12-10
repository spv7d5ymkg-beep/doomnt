// 介面語言（繁體中文 / English）：所有 content script 和彈出視窗共用。
// - 使用者在彈出視窗選的語言存在 chrome.storage.local 的 lang；還沒選過就跟著瀏覽器語言（中文 → 中文，其他 → 英文）
// - <html data-doomnt-lang="zh|en">：讓 CSS 裡的文字（::before 的 content）也能跟著切換
// - 在彈出視窗換語言時，已開著的分頁馬上跟著換（onChange），不用重新整理
var doomntI18n = (() => {
  const STRINGS = {
    zh: {
      first: "« 第一頁",
      prev: "← 上一頁",
      next: "下一頁 →",
      nextWait: "下一頁 →（{n}）",
      nextCancel: "再按一次取消",
      page: "第 {n} 頁",
      noMoreVideos: "沒有更多影片了",
      noMorePosts: "沒有更多貼文了",
      loading: "載入中…",
      stories: "限時動態",
      posts: "貼文",
      // 彈出視窗
      language: "語言",
      options: "選項",
      settings: "設定",
      grayTitle: "灰階模式",
      grayDesc: "整個網站變成黑白，包含影片和圖片",
      // 自我檢查（common/health.js）
      healthOk: "功能運作正常（已檢查 {n} 項）",
      healthWarn: "{n} 個功能可能失效，網站可能改版了：",
      healthNone: "還沒有檢查紀錄，打開這個網站後就會有",
      ytWatchLayout: "播放頁的放大版面",
      ytPlayerFit: "影片畫面填滿播放器",
      ytRelated: "藏起播放頁旁的推薦影片",
      ytLiveChat: "直播聊天室",
      ytDuration: "清單上的影片長度",
      ytThumbs: "藏起縮圖",
      ytShorts: "藏起 Shorts",
      ytHome: "清空首頁推薦",
      ytPager: "訂閱內容的分頁",
      igNav: "左側的「限時動態／貼文」按鈕",
      igStories: "限時動態清單",
      igFeedHidden: "藏起首頁動態",
      igGrid: "貼文格狀版面",
      igExplore: "藏起探索頁貼文",
      igSuggest: "藏起推薦帳號",
      xTabs: "「為你推薦／追蹤中」分頁",
      xTimeline: "首頁時間軸",
      xPostId: "讀取貼文 ID",
      xStory: "新聞故事頁的貼文",
      // X
      xAgoM: "{n} 分鐘",
      xAgoH: "{n} 小時",
      xReposted: "{name} 轉推了",
      xFeedLoading: "載入中…",
      xFeedFailed: "載入失敗，稍後再試",
      xFeedEmpty: "沒有貼文",
      xFeedNewest: "顯示最新貼文",
      xKeysTitle: "鍵盤快速鍵",
      xKeysPost: "貼文",
      xKeysGo: "前往",
      xKeysVimium: "有裝 Vimium 的話，先按 i",
      xLastRead: "上次看到這裡",
      xRetry: "再試一次",
      xExpand: "展開",
      xTranslated: "由{lang}翻譯",
      xShowOriginal: "顯示原文",
      xShowTranslation: "顯示翻譯",
      xFollowingCount: "正在跟隨",
      xFollowersCount: "跟隨者",
      xCollapse: "收起",
      xShowReplies: "顯示 {n} 則回覆",
      xMoreReplies: "顯示更多回覆",
      xRepliesOpen: "載入不了，打開這則看回覆",
      xHiddenReplies: "已收起 {n} 則",
      xContinueThread: "繼續看這串 →",
      xEarlierPosts: "更早的 {n} 則",
      xPageTitle: "貼文清單每頁幾則",
      xPageDesc: "首頁、個人頁、列表、搜尋和新聞的貼文只顯示文字，一頁一頁翻（下一頁要等 5 秒）；圖片和影片換成作者旁邊的小圖示，點進貼文才看得到",
      xNoAlgoTitle: "關掉演算法推薦",
      xDrawersTitle: "藏起 Grok 和 Chat 按鈕",
      xLangsTitle: "看得懂的語言",
      xLangsDesc: "其他語言的貼文自動翻譯：簡體中文在本機轉成繁體，其他的用 Grok 翻成 X 介面的語言。底下可以切回原文",
      xDrawersDesc: "右下角的 Grok、Chat 浮動按鈕；左側選單的 Grok、Chat 照常",
      xNoAlgoDesc: "藏起首頁的「為你推薦」，一律打開「追蹤中」；Explore 只留搜尋，不顯示趨勢和新聞。貼文底下的回覆照常",
      xCountReplies: "{n} 則回覆",
      xCountReposts: "{n} 次轉推",
      xCountLikes: "{n} 個喜歡",
      xClassicTitle: "舊版 Twitter 主題",
      xClassicDesc: "深藍背景配 Twitter 藍、藍鳥標誌、Twemoji 表情符號、Helvetica 字型",
      igSuggestTitle: "藏起 Instagram 推薦帳號",
      igSuggestDesc: "首頁右側的推薦帳號和上面你自己的帳號，其餘內容置中",
      igDmTitle: "藏起 Instagram 訊息按鈕",
      igDmDesc: "右下角的「訊息」浮動按鈕",
      // 使用統計
      today: "今天",
      total: "合計",
      opens: "{n} 次",
      last7: "最近 7 天",
      vsYesterday: "和昨天比",
      same: "和昨天一樣",
      noYesterday: "昨天沒有紀錄",
      hm: "{h} 小時 {m} 分",
      mOnly: "{m} 分鐘",
      lessMin: "不到 1 分鐘",
      none: "還沒用過",
      weekdays: "日一二三四五六",
    },
    en: {
      first: "« First",
      prev: "← Previous",
      next: "Next →",
      nextWait: "Next → ({n})",
      nextCancel: "Click again to cancel",
      page: "Page {n}",
      noMoreVideos: "No more videos",
      noMorePosts: "No more posts",
      loading: "Loading…",
      stories: "Stories",
      posts: "Posts",
      language: "Language",
      options: "Options",
      settings: "Settings",
      grayTitle: "Greyscale",
      grayDesc: "Turns the whole site black and white, including videos and images",
      healthOk: "Everything is working ({n} checks)",
      healthWarn: "{n} features may be broken; the site may have changed:",
      healthNone: "No checks yet; open this site to run them",
      ytWatchLayout: "Enlarged watch page layout",
      ytPlayerFit: "Video fills the player",
      ytRelated: "Hiding recommended videos on the watch page",
      ytLiveChat: "Live chat",
      ytDuration: "Video length in lists",
      ytThumbs: "Hiding thumbnails",
      ytShorts: "Hiding Shorts",
      ytHome: "Empty home page",
      ytPager: "Subscriptions paging",
      igNav: "Stories / Posts buttons in the sidebar",
      igStories: "Stories list",
      igFeedHidden: "Hiding the home feed",
      igGrid: "Posts grid",
      igExplore: "Hiding Explore posts",
      igSuggest: "Hiding suggested accounts",
      xTabs: "For You / Following tabs",
      xTimeline: "Home timeline",
      xPostId: "Reading post IDs",
      xStory: "Posts on news stories",
      xAgoM: "{n}m",
      xAgoH: "{n}h",
      xReposted: "{name} reposted",
      xFeedLoading: "Loading…",
      xFeedFailed: "Couldn't load posts. Try again later.",
      xFeedEmpty: "No posts",
      xFeedNewest: "Show latest posts",
      xKeysTitle: "Keyboard shortcuts",
      xKeysPost: "Posts",
      xKeysGo: "Go to",
      xKeysVimium: "With Vimium, press i first",
      xLastRead: "You read up to here",
      xRetry: "Try again",
      xExpand: "Show more",
      xTranslated: "Translated from {lang}",
      xShowOriginal: "Show original",
      xShowTranslation: "Show translation",
      xFollowingCount: "Following",
      xFollowersCount: "Followers",
      xCollapse: "Show less",
      xShowReplies: "Show replies ({n})",
      xMoreReplies: "Show more replies",
      xRepliesOpen: "Couldn't load. Open this post to see replies",
      xHiddenReplies: "{n} hidden",
      xContinueThread: "Continue this thread →",
      xEarlierPosts: "{n} earlier posts",
      xPageTitle: "Posts per page",
      xPageDesc: "Posts on Home, profiles, lists, search and news show as text only, one page at a time (Next waits 5 seconds); images and videos become small icons by the author, shown only after you open a post",
      xNoAlgoTitle: "Turn off algorithmic feeds",
      xDrawersTitle: "Hide Grok and Chat buttons",
      xLangsTitle: "Languages you read",
      xLangsDesc: "Posts in other languages are translated: Simplified Chinese is converted to Traditional on your computer, everything else goes through Grok into X's interface language. A switch below shows the original",
      xDrawersDesc: "The floating Grok and Chat buttons at the bottom right; Grok and Chat in the left sidebar stay",
      xNoAlgoDesc: "Hides Home's For You tab and always opens Following; Explore keeps only search, with no trends or news. Replies under posts stay",
      xCountReplies: "{n} replies",
      xCountReposts: "{n} reposts",
      xCountLikes: "{n} likes",
      xClassicTitle: "Legacy Twitter theme",
      xClassicDesc: "Navy background with Twitter blue, the bluebird logo, Twemoji, and the Helvetica font",
      igSuggestTitle: "Hide Instagram suggestions",
      igSuggestDesc: "Hides suggested accounts and your account on the right of the homepage, and centers the rest",
      igDmTitle: "Hide Instagram Messages button",
      igDmDesc: "The floating Messages button in the bottom-right corner",
      today: "Today",
      total: "Total",
      opens: "{n}×",
      last7: "Last 7 days",
      vsYesterday: "vs yesterday",
      same: "same as yesterday",
      noYesterday: "no data for yesterday",
      hm: "{h}h {m}m",
      mOnly: "{m} min",
      lessMin: "under 1 min",
      none: "not used",
      weekdays: "SMTWTFS",
    },
  };
  // X 的鍵盤快速鍵清單：X 頁面按 ? 的小視窗（x/content.js）和彈出視窗共用。
  // 每列 [按鍵, 中文, 英文]；按鍵用空白分開，「/」是「或」，其餘照順序按
  const X_KEYS = [
    ["xKeysPost", [
      ["j / k", "下一則／上一則", "Next / previous post"],
      ["Enter", "打開貼文", "Open post"],
      ["h", "上一頁", "Go back"],
      [".", "最新貼文（回第 1 頁）", "Newest posts (page 1)"],
      ["o", "放大圖片", "Expand photo"],
      ["l", "按讚", "Like"],
      ["b", "書籤", "Bookmark"],
      ["r", "回覆", "Reply"],
      ["t", "轉推", "Repost"],
      ["s", "分享", "Share"],
      ["u / x", "靜音、封鎖選單", "Mute / block menu"],
    ]],
    ["xKeysGo", [
      ["n", "發新貼文", "New post"],
      ["/", "搜尋", "Search"],
      ["g h", "首頁", "Home"],
      ["g e", "探索", "Explore"],
      ["g n", "通知", "Notifications"],
      ["g m", "私訊", "Chat"],
      ["g p", "個人頁", "Profile"],
      ["g b", "書籤清單", "Bookmarks"],
      ["g l", "喜歡的內容", "Likes"],
      ["g i", "列表", "Lists"],
      ["g s", "設定", "Settings"],
      ["?", "這個清單", "This list"],
    ]],
  ];
  const browserLang = /^zh/i.test(navigator.language) ? "zh" : "en";
  let lang = browserLang;
  const listeners = [];

  function mark() {
    if (document.documentElement) document.documentElement.dataset.doomntLang = lang;
  }
  function set(l) {
    l = l === "zh" || l === "en" ? l : browserLang;
    if (l === lang) return;
    lang = l;
    mark();
    for (const f of listeners) {
      try {
        f(lang);
      } catch (err) {
        console.error("[Doomn't]", err);
      }
    }
  }
  mark();
  chrome.storage.local.get({ lang: null }, (r) => set(r.lang));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.lang) set(changes.lang.newValue);
  });

  return {
    get lang() {
      return lang;
    },
    // t("page", { n: 3 }) → 「第 3 頁」/「Page 3」
    t(key, vars) {
      let s = STRINGS[lang][key];
      if (s === undefined) s = STRINGS.zh[key] || key;
      if (vars) for (const k in vars) s = s.replace("{" + k + "}", vars[k]);
      return s;
    },
    // 畫快速鍵清單：<div class="dx-keys"> 兩組，每組一個標題和一個 <dl>
    xKeyList() {
      const mk = (tag, cls, text) => {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text) e.textContent = text;
        return e;
      };
      const box = mk("div", "dx-keys");
      for (const [title, rows] of X_KEYS) {
        const group = mk("div", "dx-keys-group");
        const dl = mk("dl");
        for (const [keys, zh, en] of rows) {
          const dt = mk("dt");
          const parts = keys.split(" ");
          for (const k of parts) dt.appendChild(k === "/" && parts.length > 1 ? mk("span", "", "/") : mk("kbd", "", k));
          dl.append(dt, mk("dd", "", lang === "zh" ? zh : en));
        }
        group.append(mk("h3", "", this.t(title)), dl);
        box.appendChild(group);
      }
      return box;
    },
    onChange(f) {
      listeners.push(f);
    },
  };
})();
