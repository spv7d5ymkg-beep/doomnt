// 介面語言（繁體中文 / English）：所有 content script 和彈出視窗共用。
// - 使用者在彈出視窗選的語言存在 chrome.storage.local 的 lang；還沒選過就跟著瀏覽器語言（中文 → 中文，其他 → 英文）
// - <html data-doomnt-lang="zh|en">：讓 CSS 裡的文字（::before 的 content）也能跟著切換
// - 在彈出視窗換語言時，已開著的分頁馬上跟著換（onChange），不用重新整理
var doomntI18n = (() => {
  const STRINGS = {
    zh: {
      prev: "← 上一頁",
      next: "下一頁 →",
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
      fcBoards: "藏起首頁的看板",
      fcPopular: "熱門討論串",
      fcNav: "看板列",
      xTabs: "「為你推薦／追蹤中」分頁",
      xTimeline: "首頁時間軸",
      xPostId: "讀取貼文 ID",
      xExplore: "收起 Explore 的趨勢",
      xStory: "新聞故事頁的貼文收合",
      // X
      xCounter: "{n} / {max}",
      xBlockTitle: "這一輪的貼文看完了",
      xBlockDesc: "這裡這一輪已經載入 {max} 則，新的貼文 {time} 以後才會出現；上面已經看過的還在。「追蹤中」、你的列表、搜尋、通知和訊息都還能用。",
      xHeadlinesLink: "閱讀頭條（剩 {n} 則）",
      xShowTrending: "顯示趨勢",
      xMoreIn: "{max} 則新貼文 {time} 後開放",
      xLoadMore: "載入 {max} 則新貼文",
      xAgoM: "{n} 分鐘",
      xAgoH: "{n} 小時",
      xShowPosts: "顯示貼文",
      xNewsCapTitle: "這個時段的新聞已經看完了",
      xNewsCapDesc: "每 2 小時最多打開 {max} 則新聞，{time} 重新開放。頭條清單還是可以看。",
      xNewsLeft: "新聞：這個時段已開 {n} / {max} 則",
      xCaughtTitle: "你已經看完了",
      xCaughtDesc: "紅線以下是你上次看過的貼文。",
      xShowOlder: "仍要顯示較舊的貼文",
      xReposted: "{name} 轉推了",
      xFeedLoading: "載入中…",
      xFeedFailed: "載入失敗，稍後再試",
      xFeedEmpty: "沒有貼文",
      xFeedNewest: "顯示最新貼文",
      xNewRound: "新的一輪開始了",
      xReply: "回覆",
      xRepost: "轉推",
      xUndoRepost: "取消轉推",
      xQuote: "引用",
      xLike: "喜歡",
      xBookmark: "書籤",
      xActFailed: "沒有成功，請點進貼文再試一次",
      xLimitsOnTitle: "貼文額度",
      xPageTitle: "貼文清單每頁幾則",
      xPageDesc: "首頁、個人頁、列表和搜尋結果改成分頁；清單裡的圖片和影片換成作者旁邊的小圖示，點進貼文才看得到",
      xLimitsOnDesc: "關掉後為你推薦、主題、趨勢和新聞都不限則數，也不計數",
      xBudgetTitle: "為你推薦",
      xBudgetLeft: "這一輪已看 {n} / {max} 則",
      xBudgetLocked: "暫停中，{time} 重新開放",
      xBudgetDesc: "載入 {max} 則後，2 小時內不再顯示新貼文",
      xLimitsTitle: "每一輪最多幾則（用完暫停 2 小時）",
      xLimitForYou: "為你推薦",
      xLimitTopic: "每個釘選的主題",
      xLimitNews: "趨勢和新聞",
      xLimitNote: "調小會立刻生效；暫停中調大要等這次暫停結束",
      xClassicTitle: "舊 Twitter 主題",
      xClassicDesc: "深藍背景配 Twitter 藍（舊的夜間模式 Dim），字型換回 Helvetica",
      xTwemojiTitle: "Twemoji 表情符號",
      xTwemojiDesc: "表情符號改用 Twitter 開源的 Twemoji 圖案",
      fourchanTitle: "4chan 過濾",
      fourchanDesc: "藏起成人看板和 Misc（/pol/ 除外），熱門討論串只顯示 SFW",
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
      prev: "← Previous",
      next: "Next →",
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
      fcBoards: "Hiding boards on the home page",
      fcPopular: "Popular threads",
      fcNav: "Board list",
      xTabs: "For You / Following tabs",
      xTimeline: "Home timeline",
      xPostId: "Reading post IDs",
      xExplore: "Collapsing Explore trends",
      xStory: "Collapsing posts on news stories",
      xCounter: "{n} / {max}",
      xBlockTitle: "You've reached this round's posts",
      xBlockDesc: "This round's {max} posts have loaded here. New posts appear again after {time}; the ones above stay. Following, your Lists, search, notifications and messages still work.",
      xHeadlinesLink: "Read the headlines ({n} left)",
      xShowTrending: "Show trending",
      xMoreIn: "{max} new posts in {time}",
      xLoadMore: "Load {max} new posts",
      xAgoM: "{n}m",
      xAgoH: "{n}h",
      xShowPosts: "Show posts",
      xNewsCapTitle: "You've read this window's news",
      xNewsCapDesc: "Up to {max} stories every 2 hours. More open at {time}. The headline list is still available.",
      xNewsLeft: "News: {n} / {max} stories opened this window",
      xCaughtTitle: "You're caught up",
      xCaughtDesc: "Below the red line are posts you saw last time.",
      xShowOlder: "Show older posts anyway",
      xReposted: "{name} reposted",
      xFeedLoading: "Loading…",
      xFeedFailed: "Couldn't load posts. Try again later.",
      xFeedEmpty: "No posts",
      xFeedNewest: "Show latest posts",
      xNewRound: "A new round has started",
      xReply: "Reply",
      xRepost: "Repost",
      xUndoRepost: "Undo repost",
      xQuote: "Quote",
      xLike: "Like",
      xBookmark: "Bookmark",
      xActFailed: "That didn't work. Open the post and try again.",
      xLimitsOnTitle: "Post limits",
      xPageTitle: "Posts per page",
      xPageDesc: "Home, profiles, lists and search results are split into pages; images and videos become small icons by the author, shown only after you open a post",
      xLimitsOnDesc: "When off, For You, topics, trends and news have no cap and nothing is counted",
      xBudgetTitle: "For You",
      xBudgetLeft: "{n} / {max} posts this round",
      xBudgetLocked: "Paused until {time}",
      xBudgetDesc: "After {max} posts load, no new ones show for 2 hours",
      xLimitsTitle: "Posts per round (then a 2-hour pause)",
      xLimitForYou: "For You",
      xLimitTopic: "Each pinned topic",
      xLimitNews: "Trends & news",
      xLimitNote: "Lowering takes effect now; raising during a pause waits until it ends",
      xClassicTitle: "Classic Twitter theme",
      xClassicDesc: "Navy background with Twitter blue (the old Dim night mode), and the Helvetica font",
      xTwemojiTitle: "Twemoji",
      xTwemojiDesc: "Shows emoji with Twitter's open-source Twemoji designs",
      fourchanTitle: "4chan filter",
      fourchanDesc: "Hides adult boards and Misc (except /pol/); popular threads show SFW only",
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
    onChange(f) {
      listeners.push(f);
    },
  };
})();
