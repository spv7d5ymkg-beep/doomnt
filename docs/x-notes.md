# X（x.com）運作方式（Doomn't 開發筆記）

2026-11-27 在真實頁面量的。X 的 class 全是亂碼，只能靠 `data-testid`、`role`、`aria-*`、`href`；畫面文字會跟著介面語言變，不能比對。

## 1. 頁面結構

- SPA。`twitter.com` 會轉到 `x.com`。首頁是 `/home`，「為你推薦」和「追蹤中」切換時**網址不變**。
- 中間那欄：`[data-testid="primaryColumn"]`。
- 分頁列：中間那欄裡第一個含 `[role="tab"]` 的 `[role="tablist"]`（另外兩個 tablist 是貼文圖片輪播的 `ScrollSnap-List`，裡面沒有 tab）。
  - 分頁是 `div[role="tab"]`，**不是連結、沒有 href**。第 0 個是為你推薦、第 1 個是追蹤中，釘選的列表排在後面；
    右邊的「+」是另一個按鈕。選取中的分頁 `aria-selected="true"`。
  - 點分頁只改 `aria-selected`（屬性變動），不一定馬上有 childList 變動，所以 content.js 另外聽 click 和每秒檢查一次。
  - 剛載入時點分頁可能沒反應（X 還沒好），再點一次就好。
- 「追蹤中」**沒有排序選項**（2026-11 量：點已選取的「追蹤中」不會跳出「最新／熱門」選單），貼文由新到舊。
- 時間軸：`primaryColumn section`（`/home` 只有一個 section），底下是 `h1`（隱藏標題）和 `div`（時間軸容器）。
  - 容器裡一個 `div`（`position: relative`，`min-height` 是全部貼文的估計高度），每一則是 `[data-testid="cellInnerDiv"]`，
    `position: absolute` + `transform: translateY(…)`。一般情況 DOM 順序就是畫面順序，但最上面插入的新格子會放在 DOM 最後（見下面「顯示 N 則貼文」）。
  - 虛擬清單：捲動時離畫面遠的格子會被拿掉、再放回來。
- 上方「有新貼文」浮動提示：`[role="status"]` 裡的 `button`，內容有 `[data-testid="pillLabel"]`。
- 清單最上面那一格「顯示 N 則貼文」：`cellInnerDiv` 裡只有一個 `button[role="button"]`，沒有 article、沒有任何 data-testid。
  按了會把清單換成一批新貼文。**它在 DOM 裡排在貼文格子的後面，只靠 translateY 排到最上面**：
  DOM 順序不一定等於畫面順序，判斷「由上往下」要用 translateY 排序（content.js 的 cellsInOrder）。
- 首頁釘選的分頁（2026-11-27 量：釘了主題「Politics」和列表「Official NVIDIA」）：分頁本身、時間軸內容、
  頁面裡的初始資料（`<script>`）、`history.state`、localStorage、分頁附近的 React 屬性**全部一樣**，網址也都是 `/home`。
  唯一的差別：**主題分頁被選取時名稱前面有一個 `<svg>` 圖示，列表沒有**（為你推薦、追蹤中被選取時也沒有）。
  只看到各一個樣本。列表自己的頁面是 `/i/lists/<id>`。
- 貼文頁（`/<帳號>/status/<id>`）回覆下面的推薦貼文「Discover more／Sourced from across X」：不是每一則都有
  （2026-11-28 試了 4 則都沒有，使用者給了一則有的）。清單裡回覆都是 article、「顯示回覆」沒有標題；推薦區塊開頭是一格
  **只有 `h2[role="heading"]`、沒有 article** 的格子，後面全是推薦貼文。Doomn't 從這一格開始裁掉（`[data-xc-discover]`），
  標題被虛擬清單拿掉時維持上次的裁切。
- 對話框：發文（`/compose/post`）、看圖（`/status/<id>/photo/1`）等開著時網址會變，但底下原本的頁面還在；
  對話框是 `[aria-modal="true"]`（`role="dialog"`）。

## 1b. Explore、趨勢、新聞

- Explore：`/explore`、`/explore/tabs/for_you|trending|news|sports|entertainment`。分頁是**連結**（`a[role="tab"][href]`），
  不像首頁的分頁。版面：容器 > [上方固定區（搜尋框 `SearchBox_Search_Input` + `nav[role="navigation"]` 分頁列）, 空 div, 內容（`section`）]。
- 各分頁裡只有新聞和趨勢，**沒有貼文清單**（2026-11-27 每個分頁捲 6 次，貼文 0 則）。
  Trending 分頁最上面有一張「Global Trending」推廣卡（有圖的格子），接著 30 個趨勢；Explore 分頁是 3 則新聞 + 6 個趨勢。
- 新聞和趨勢都是 `[data-testid="trend"]`（`div role="link"`，**沒有 href**）：
  - 趨勢有「⋯」（`[data-testid="caret"]`）：`trend > div > [排名・分類, 標題 div[dir]（粗體）, ⋯, 有時還有發文數]`。
  - 新聞沒有「⋯」：`trend > div > div > [文字（標題 div[dir] + 頭像・時間・發文數）, 縮圖]`。
- 點趨勢 → 搜尋頁 `/search?q=…&src=trend_click&vertical=trends`；下方分頁（熱門、最新、使用者、媒體、列表）的連結都保留 `src=trend_click`。
  自己打字搜尋的 src 不同。
- 點新聞 → `/i/trending/<id>`：容器 > [工具列, 空 div, 摘要（標題、更新時間、Grok 摘要、X 自己的「Grok 可能出錯」說明）, 空 div,
  `nav[role="navigation"]`（熱門／最新，連結）, 貼文清單（`section`）]。
- 右側欄（`[data-testid="sidebarColumn"]`）：「Today's News」= `[data-testid="news_sidebar"]` 的父元素（圓角框），每則是
  `[data-testid^="news_sidebar_article_"]`（`div role="link"` > div > div > [標題 div[dir], 頭像・時間]）；
  「What's happening」= 含 `[data-testid="trend"]` 的 `section` 的父元素。兩個框在同一個父元素下，新聞在前。
  **各頁面不一樣**：通知頁只有趨勢，Explore 只有新聞，首頁兩個都有。
- 搜尋框的建議清單（`[role="listbox"]`）沒有 `trend`，不受「只留標題」影響。

## 2. 貼文

- `article[data-testid="tweet"]`，在 `cellInnerDiv` 裡。
- 貼文自己的時間：`a[href*="/status/<id>"] > … > time`，在第一個 `[data-testid="User-Name"]` 裡。
- 引用的貼文：整塊是 `div[role="link"]`，裡面也有 `User-Name` 和 `time`，但它的 `time` **不在 `/status/` 連結裡**。
  所以只認「在 /status/ 連結裡、不在 div[role="link"] 裡」的 time。
- 轉推：`[data-testid="socialContext"]`，連結和 ID 是原貼文的（比較舊），所以 ID 大小不是時間順序。
- 推廣貼文：**沒有實際看到**。依印象它沒有 `<time>` 永久連結，所以拿不到 ID、不會被計算。
- 推薦追蹤：`[data-testid="UserCell"]`，沒有 article，不會被計算（這次也沒在時間軸裡看到）。

## 2b. 自己的貼文清單（2.57，2026-12-02）
使用者：「把 X 當成完全不同的東西，只從它拿資料」。之前直接改 X 的虛擬清單（截斷、往上移、藏圖片）一直造成貼文跳動，所以改成：
- **x/hook.js**（manifest 的 `"world": "MAIN"`、document_start）：包住 `XMLHttpRequest`（X 用 XHR，不是 fetch）。
  - X 自己的 GraphQL 時間軸請求：回應（有 `"instructions"` 的）和請求樣板（網址、標頭、body）用 `window.postMessage({ dx: "resp" })` 交給 content.js。
  - 擋 X 的下一頁：X 原本的清單 display: none 後會一直往下載入（9 秒 4 次）。content.js 送 `{ dx: "block", on: true }` 後，
    帶 `cursor` 的時間軸請求先不送出、存起來（parked）；content.js 要下一頁時送 `{ dx: "release", cursor }`，對得上的那個才送出。
  - 為什麼不自己照樣板重發：標頭 `x-client-transaction-id` 是 X 每個請求自己算的。HomeTimeline（POST）重用舊的照樣 200，
    但 SearchTimeline（GET）重用會 404。所以下一頁一律用 X 自己發的請求；X 8 秒內都沒發才照樣板重發（`{ dx: "fetch" }`）。
- **各地方用的請求**（`opMatches`）：為你推薦 = HomeTimeline（沒有 `tag`）、釘選的主題 = HomeTimeline（有 `tag`）、追蹤中 = HomeLatestTimeline、
  列表 = ListLatestTweetsTimeline、搜尋和趨勢 = SearchTimeline、個人頁 = UserOriginalsTimeline／UserTweetsAndReplies（`User*`）、
  新聞故事底下的貼文 = GenericTimelineById（Explore 的新聞列表也是這個，但沒有貼文，用「有沒有貼文」分開）。
- **資料格式**：`instructions[]` → TimelineAddEntries.entries（`tweet-*`、對話串 `*-conversation-*` 的 `content.items[]`、`cursor-bottom-*`）、
  TimelinePinEntry（個人頁置頂）。貼文 `tweet_results.result`（可能包一層 TweetWithVisibilityResults → `.tweet`）：
  `legacy.full_text`＋`display_text_range`、`note_tweet`（長文）、`legacy.extended_entities.media[].type`（photo／video／animated_gif）、
  `card.legacy.name`、`quoted_status_result`、`legacy.retweeted_status_result`（轉推）、作者 `core.user_results.result.core.{name,screen_name}`、
  頭像 `.avatar.image_url`、數字 `legacy.{reply,retweet,quote,favorite}_count`、`views.count`。推廣貼文（`promotedMetadata`）不要。
- **畫面**：X 的 section 加 `data-xc-xlist`（display: none），前面插 `#xc-feed`。卡片是 `<a href="/帳號/status/ID">`，
  一般點擊改成 `history.pushState` + `popstate`（X 的路由會接手，不重新載入整頁，Doomn't 的狀態才留得住）。
  從貼文回來時 X 會把捲動位置設回它自己的，所以 1.5 秒內多捲幾次回原本的位置。
- **卡片的按鈕**（2.59）：X 的喜歡／轉推／書籤 GraphQL 動作要帶 `x-client-transaction-id`（X 自己的程式算的防機器人驗證碼），
  自己發一律 404；不破解、不重用這個驗證碼。改成按 X 自己的按鈕：喜歡、轉推按藏起來的 X 清單裡同一則貼文的
  `[data-testid="like|unlike|retweet|unretweet"]`（轉推再按選單的 `retweetConfirm`／`unretweetConfirm`）；
  X 清單的貼文沒有書籤按鈕（在分享選單裡，選項沒有 data-testid），只有貼文頁有（`bookmark`／`removeBookmark`），
  所以蓋上「處理中…」、站內換頁到貼文頁按，再 history.back()。貼文頁先用快取畫出舊狀態，要等 1 秒多才是最新的（一開始誤判過）。
  X 的頁面不能放進 iframe（試過，被擋）。回覆、引用用 `/intent/post?in_reply_to=ID`、`/intent/post?url=貼文網址`。
- 拿不到資料（6 秒內 X 沒有發第一批，例如擴充功能重新載入後 X 用快取）：照常顯示 X 原本的清單，不擋 X 的下一頁。

## 2c. 安靜的閱讀器（2.60，2026-12-02）
使用者看過設計稿後決定：「全部重來」，安靜的閱讀器；額度和批次「feels limiting unlike instagram and youtube I can still browse」。
- **拿掉**：所有額度（為你推薦、主題、趨勢和新聞）、冷卻、計數器、這一輪的副本（xRead）、新聞故事每 2 小時 10 則、Explore 和右欄的「顯示趨勢」收合、
  故事頁的「顯示貼文」、「你已經看完了」（追蹤中紅線以下藏起來）、按鈕代按（藏起來的 X 清單的 like/retweet、貼文頁的 bookmark）。
  舊的 storage 鍵（xBudgets、xLimits、xLimitsOn、xNews、xRead）和 localStorage 鍵第一次執行時清掉。
- **清單**：每頁 20 則（xPageSize 預設，滑桿 10～100）。不再湊滿一頁才顯示：有幾則先畫幾則，底下「載入中…」；滿一頁後先在背景拿下一頁。
  拿下一頁還是靠 x/hook.js 扣住 X 自己的請求、要的時候放行（GET 的搜尋、個人頁照樣板重發會 404，這部分沒辦法拿掉）。
  2026-12-02 量：X 的首頁時間軸也改成 GET 了（HomeTimeline、HomeLatestTimeline），但照樣板重發照樣 200；
  個人頁 UserOriginalsTimeline 重發也 200，只有 SearchTimeline 重發 404。所以「能不能重發」看請求的 op（`replayable`），不看 POST／GET；
  「顯示最新貼文」除了搜尋都有。
- **第 1 頁記下來**（`xFeedCache = { 地方的 key: { at, posts, sig } }`，最多 12 個地方）：整頁載入時先畫存著的（v.cached），
  X 的第一批來了：還在最上面（scrollY ≤ 300）就直接換；已經往下捲了先放著（v.fresh），按「顯示最新貼文」或「下一頁」才換。
  2026-12-02 量（首頁整頁載入）：分頁列 5.0 秒出現，X 的 section 7.9 秒才出現（大概是資料到了才畫），自己的清單 8.3 秒。
  清單要放在 section 前面，所以首頁的存檔幾乎和新資料同時到，效果有限；X 先畫出 section 的地方才有用。
- **故事頁**：只藏 section 的話，故事容器裡包著它的那一塊還有約 600px 的空白，改成藏容器裡包著 section 的那個子元素。
  而且故事頁的 X 清單不能 display: none：X 的虛擬清單會一直重畫（3 秒只有 3 格畫面、5 秒裡 4.8 秒是長任務），
  改用「高度 0 + overflow: clip + visibility: hidden」。個人頁（4 秒裡 7 秒長任務）、搜尋（3.3 秒）也一樣，首頁比較輕，
  所以 `[data-xc-xlist]` 一律改成裁切。
  但裁切時 X 不會自己要下一頁（它的格子有真實高度、畫面也捲不到），而搜尋的下一頁只能用 X 自己發的請求：
  搜尋要下一頁的那幾秒加 `data-xc-pull`（display: none），X 發了、x/hook.js 放行、回來後再拿掉。
  但光是 display: none，X 還是不發（量：第 3 頁以後等 16 秒都沒發，畫面停在「載入中」再變成「載入失敗」）；
  display: none 之後再對 window 發一個 `resize` 事件，X 才會重新量清單、發下一頁的請求。
  所以 pull 一開始推一次 resize，等的時候每 2 秒再推一次。
  推了也不一定馬上發：量到從 pull 開始到 X 發出請求要 2.5～30 秒不等（合成的 scroll 事件也一樣慢），
  所以搜尋每次最多等 30 秒（PULL_WAIT_MS），等不到之後 X 才送來的那一頁存在 xPages，下一輪直接接上。
  因為一直先拿好下一頁，平常讀完一頁時下一頁多半已經到了。
  2.60.0 實測（搜尋 matcha，一頁剛出來 3 秒就按下一頁）：第 2～5 頁各 12～32 秒才出來，沒有失敗、沒有重複；
  首頁、個人頁、新聞故事同樣連翻 5 頁都在 0.5～1.6 秒內。
- 量 long task 時同一時間只開一個 X 分頁：同網站的分頁共用一個 renderer，別的分頁的負載也會算進來
  （一起開時故事頁閒置量到 4.7 秒/10 秒，單獨量只有 0.1 秒）。
  另外：X 同時只會有一個下一頁的請求，如果它先前發的那個還扣在 x/hook.js（cursor 不是這次要的），推也不會再發。
- **追蹤中**：第一則「上次以前看過」的貼文上面插 `.xc-feed-line`（「上次看到這裡」），之後的卡片 `.xc-old`（半透明），照常可以翻頁。
- **按鈕**：2.60.0 卡片下有回覆、轉推、喜歡、書籤，都是打開貼文頁、把 X 自己的那顆按鈕框成橘色（`data-xc-hint`）。
  使用者（2.60.1）：不需要框起來告訴我是哪顆，為什麼不能直接在清單上按？——能在清單上按的方法只有代按 X 自己的按鈕
  （自己發動作要 x-client-transaction-id，見 2b），那則不在藏起來的 X 清單裡時得跳到貼文頁再跳回來。問過之後使用者選「拿掉這排按鈕」：
  卡片只剩文字，要互動就點進貼文用 X 自己的按鈕。Doomn't 不按任何 X 的按鈕。
- **卡片**：2.60.0 沒有頭像；2.60.1 使用者要「像 YouTube 一樣小小的放在名稱旁邊」：名稱前 18px 圓形（固定大小，圖片晚到高度也不變），
  網址是 user_results 的 `avatar.image_url`（舊的是 `legacy.profile_image_url_https`），只收 pbs.twimg.com；引用的貼文也有。
  X 自己的清單（回覆、通知）問過後也改成一樣：Tweet-User-Avatar 那一欄（40px，連對話串的連接線）`data-xc-avcol` 不顯示，
  User-Name（flex row）加 `data-xc-av`，::before 畫 18px，圖片網址放 `--xc-av`。貼文頁那則本身不改。
- **太長的貼文**（2.61）：使用者要預設收起、加「展開」。問過後：主文超過 8 行留 6 行、引用的超過 4 行留 3 行（-webkit-line-clamp），
  卡片最後一個「展開／收起」兩塊一起，在清單裡展開。行數 = scrollHeight ÷ line-height，畫完和 resize 時量（收起時 scrollHeight 還是全文高度）；
  展開過的 ID 記在 expanded，換頁回來照樣展開。
- **預覽小視窗**（2.62）：使用者要「停在小圖示上看圖片影片」。問過後：影片靜音自動播放、多張排成格子，引用的貼文、🔗 連結、X 自己的清單都要。
  卡片：GraphQL 的 `extended_entities.media`（`media_url_https`、`original_info`、`video_info.variants` 挑位元率最低的 mp4）、
  `card.legacy.binding_values`（title、vanity_url／domain、*_image_large 的 image_value）。網址只收 pbs.twimg.com、video.twimg.com。
  X 自己的清單：小圖示是 User-Name 的 ::after，沒有元素，所以滑鼠超過最後一個子元素的右邊就算停在上面；
  圖片從藏起來那塊的 `tweetPhoto img` 拿，影片看 `video` 的 src：GIF 是 video.twimg.com 的 mp4（能播），一般影片是 blob:（X 自己的播放器，
  2026-12-02 量到藏起來時照樣載入），只能放 poster 加 ▶。
- **換頁的閃動**（2.62.1）：使用者說從貼文按上一頁時畫面會怪一下，要把所有切換組合都檢查。用 requestAnimationFrame 每一格記錄
  （網址、畫面裡看得到的 X article 數、#xc-feed 的位置、卡片數、html 的 class、scrollY）量到：
  - 貼文 → 上一頁（首頁、第 3 頁、個人頁、故事頁）、側欄 Explore／首頁、首頁換分頁：X 先畫它自己的清單，0.3～0.7 秒後才換成 Doomn't 的
    （update() 是 MutationObserver 之後 150ms 才跑）；接著 Doomn't 的清單先出現在最上面、0.15～0.4 秒後才捲回原位。
    改成：網址變成可能是清單的地方（maybeFeedPath，加上 /i/trending/<id>）或按了首頁的另一個分頁，馬上加 xc-feed-wait（藏 X 的 section），
    等待中每次畫面更新前（requestAnimationFrame）就跑 update()；分頁要等 aria-selected 換過去才算數（pendingTab），不然畫的是舊分頁。
    捲回原位改成換上清單的同一格就捲，之後 2.5 秒內 X 自己再捲走（故事頁 1 秒後會），在 scroll 事件裡馬上捲回來；
    使用者按滑鼠、滾輪、按鍵就不再管（mousedown 也算，按「下一頁」時不會被捲回去）。
  - 從卡片打開貼文 → 回覆 → 回覆視窗後面的背景畫成首頁的樣子（直接開貼文頁就正常）。原因：goTo 的 pushState({}) 沒有 X 路由要的
    `state.key`（X 自己的是 `{ key: "6 碼", state: {...} }`）。加上隨機 key 就正常。
  - 頁數、捲動位置回來時都對（第 3 頁、y=1800 → 一樣）。不能測：在回覆視窗按「回覆」送出（會真的發文）。
  - 修完重量：上一頁（首頁、第 3 頁、個人頁、故事頁）、側欄、首頁換分頁都不再出現 X 的 article；清單換上的那一格就在原位置，3 秒內不再跳。
    換到還沒載入過的分頁（追蹤中、主題）時，X 自己載入要約 2 秒，這段時間只有 X 的載入圈圈。
  - 使用者：漏了 Global Trending。Explore → Trending 最上面的卡片 → `/i/jf/global-trending/home`，清單是 GenericTimelineById（跟故事頁一樣，重發 200）。
    上面的分類卡（News、Technology、Memes…）和主題按鈕是 button、沒有 href、沒有 aria-selected，點了網址不變、只換清單，
    所以 key 用 X 最近一次沒有 cursor 的請求的 `timelineId`（onXResponse 記在 globalTid）。
    按了分類卡／主題按鈕（X 清單外面的 button）到新資料來之前，X 會先畫它自己的新清單（量到 0.7 秒），所以按下去就 xc-feed-wait（pendingGlobal）。
    修完重量：X 的清單全程沒露出來，但 X 換上新清單（新的 section）比它的回應早約 0.1～0.2 秒到，那幾格用的還是舊的 timelineId，
    舊分類的卡片又閃了一下。改成：按下去之後 section 換了、新的回應還沒來就先等（pendingGlobalSec）；section 沒換（國家選單、捲動箭頭）照常顯示。
    切回看過的分類（Technology → News）X 會重新要一次（有新的沒有 cursor 的回應），清單會換對。
  - 使用者：搜尋 → 點貼文 → 返回，跑到首頁。瀏覽器的上一頁正常；是 X 左上角的返回（`app-bar-back`）：goTo 的 pushState + popstate
    在 X 的路由是 POP，不算站內點進來的，X 以為前面沒有站內頁面，就 replace 成 /home（state 帶 isReplace、previousPath）。
    首頁點進去時看不出來（本來就回首頁），個人頁、故事頁、Global Trending 一樣會跑到首頁。
    改成：記下 goTo 打開的網址，在那一頁按 X 的返回就改成 history.back()。
    翻頁沒有重複、貼文 → 上一頁回到同一個分類、同一頁、同一個位置。
  - 換分頁時卡片先畫、0.2 秒後 X 的請求樣板到了才多出「顯示最新貼文」那一列、整排往下推：改成看地方的種類（搜尋以外都有）。
  內文用襯線字（Georgia／Songti TC）17px；引用的貼文是左邊一條線。
- Explore、右欄（加寬時本來就不顯示）的趨勢照 X 原本的樣子。

## 3. Doomn't 的做法（x/content.js）

（2.60.0 以前的做法：額度、副本、新聞上限、Explore 收起都已經拿掉，留著當紀錄。）

- 計算「看到」：IntersectionObserver（多個 threshold），至少 50% 在畫面裡、或是佔了半個畫面以上（很長的貼文）、停留 1 秒。
  每次掃描時新的 article 才 observe，已經不在頁面上的 unobserve。
- **額度分開算**（2026-11-28）：`chrome.storage.local.xBudgets = { foryou, "topic:<圖示代碼>", news }`，上限在 `xLimits`
  （預設 100／每個主題 50／趨勢和新聞合計 50，小視窗滑桿 10～200）。主題分頁沒有 ID，用**被選取時的圖示**（svg path 的 d 算雜湊）分辨：
  跟著主題走，調整順序、換語言都不變（一開始用位置分，使用者要求要綁定主題）。量過 Politics、Stocks、Business、AI、News 的圖示都不同。
  滑桿調小：已超過就立刻冷卻；冷卻中調大不提早解鎖。舊版的單一 `xBudget` 第一次讀到時搬成 foryou。
  小視窗的「貼文額度」開關（`xLimitsOn`，預設開；localStorage `doomntXNoLimits` 給整頁載入用）：關掉時 `budget` 一律是 null，
  不計數、不鎖、不截斷，新聞故事不限則數、貼文直接顯示，X 自己的新貼文按鈕和「顯示 N 則」那一格不藏（`html.xc-nolimit`）。
  「冷卻結束後載入 N 則」的按鈕也照額度分開記（為你推薦用完時，主題分頁不顯示）。
  **ID 只記這一輪的**（2.51.4）：原本跨輪保留（上一輪算過的不再算），但主題的動態更新慢、同樣的貼文一直回來，
  Stocks 顯示了 75 則才在第 50 則截斷（25 則免費）。現在同一輪裡重複出現不重算，下一輪再出現就照算。
- **額度是「載入就算」**（2026-11-28 改）：原本「一半在畫面裡、停留 1 秒」才算，但快速往下滑時每一則都停不到 1 秒，
  實測 44 則只算了 2 則。現在每次檢查時由上往下看清單，沒算過的貼文第一次出現在清單裡就算；額度用完後清單切在第一則
  沒算過的貼文（`[data-xc-limit]`，那一格換成「這一輪看完了」，用紅線那套裁切），已經算過的照常顯示、往回捲也在。
  額度用完時還沒判斷過的格子先 `visibility: hidden`（保留高度），整頁載入時沒算過的新貼文不會先閃一下。
  已經到上限卻沒在冷卻（例如上限改小）時，立刻開始冷卻。
- X 自己的「顯示 N 則新貼文」浮動按鈕（`[role="status"]` 裡的 button，平常就在 DOM 裡、沒有新貼文時高度 0）：
  按了會在最上面放一批新貼文，額度用完時它們都沒算過，清單從最上面切掉、看過的全部不見。所以在算額度的首頁分頁一律藏起來，
  換成自己的 `#xc-more-top`：用完時倒數（按不下去），冷卻結束後「載入 50 則新貼文」= 點 X 的按鈕 + 左側「首頁」連結
  （`AppTabBar_Home_Link`，在首頁時點它會捲回最上面並載入新貼文）+ 捲到最上面。清單底部「這一輪看完了」也有同一顆倒數。
- 這一輪看過的貼文副本（`chrome.storage.local.xRead`）：X 的「為你推薦」每次重新整理都給新的貼文，看過的不會再出現，
  所以每算一則就存一份（作者 `User-Name` 第一個連結、帳號從它的 href、頭像 `Tweet-User-Avatar img`、`time[datetime]`、
  `tweetText`、`tweetPhoto img`、影片 `videoComponent`/`videoPlayer` 的封面、`card.wrapper` 的圖和標題、
  引用的貼文 `div[role="link"]`、`socialContext`；都排除引用的貼文裡面的）。截斷的那一格先畫副本卡片（`.xc-read`），
  這一頁清單裡出現過的不重複畫。文字用 **textContent**：X 的 @提及包在區塊元素裡，innerText 會在前後斷行。
  長貼文存到的是 X 已經截短的版本（「顯示更多」之前），點卡片打開原文。新的一輪算第 1 則時清掉。
  每份副本記下來源（`src`：foryou、tab<第幾個分頁>、trend:<關鍵字>、story:<id>），截斷處只畫同一個來源的；
  不然主題分頁會出現為你推薦的貼文（2026-11-28 使用者回報）。補回來的不知道來源，當成 foryou。
  **副本用「來源 + ID」分辨**：同一則可能在為你推薦和主題都看過，兩邊各一份；只看 ID 去重複會把一邊弄丟（少了 11 則）。
  空副本（存的時候 X 還沒畫出影片封面或圖片，例如只有影片的貼文）：貼文還在頁面上時重新抓，不在了就用 ID 查；
  連結預覽要有圖或標題才算內容。補齊是非同步的，等查詢時副本清單可能被同步換新，要在當下用來源 + ID 重新找位置。
  卡片清單只在內容改過（readVersion）或貼文組合變了才重畫。
  「這一頁清單裡出現過」（不重複畫成卡片）：正常捲動時累加，切的位置變了（X 換了一批）就重設。
- 頭像：X 只在貼文接近畫面時才畫頭像（`Tweet-User-Avatar` 裡沒有 img、也沒有背景圖），畫面下方先載入的貼文存不到頭像
  （100 則裡 17 則）。補法：貼文捲進畫面時補進副本；畫卡片時借同一個帳號其他副本的頭像；都沒有就用 ID 查（只補頭像）。
- 自己的浮動元素（計數器、倒數按鈕）在對話框開著時藏起來（`html.xc-modal`），不然會蓋在發文視窗上面。
- 播放符號用 CSS 畫：「▶」在開了 Twemoji 時會被畫成藍色方塊的表情符號。
  沒有副本的（例如這個功能之前算的、只有 ID）：由 `background.js` 用 ID 向 X 的嵌入服務
  `cdn.syndication.twimg.com/tweet-result?id=…&token=…` 查回內容補上（只送 ID）。從 X 的頁面直接 fetch 會被 X 的
  CSP 擋（Failed to fetch），所以要由背景程式查（manifest 的 host_permissions）。2026-11-28 實測 49 則全部補回來。
  回傳欄位：`user.{name,screen_name,profile_image_url_https}`、`created_at`、`text` + `display_text_range`（HTML 跳脫，
  要解碼）、`mediaDetails[].{type,media_url_https}`、`quoted_tweet`、`card.binding_values`。
- 「在哪裡」（currentSurface）：首頁為你推薦／主題／追蹤中／列表、趨勢貼文頁、新聞故事頁、Explore。
  共用額度算為你推薦、主題、趨勢貼文、故事頁（按了「顯示貼文」以後）。對話框開著時沿用開之前的網址，而且不算。
- 額度狀態 `chrome.storage.local.xBudget`，所有分頁共用；`localStorage.doomntXLockedUntil` 讓整頁載入時一開始就蓋住（不閃）。
- 新聞上限 `chrome.storage.local.xNews = { windowStart, ids }`；同一則在同一個時段只算一次；用完時 `localStorage.doomntXNewsFull`。
- 收起清單（Explore、故事頁）：容器**用「高度 0 + overflow: clip + visibility: hidden」藏，不能用 display: none**：
  display: none 讓每一格高度變 0，X 的虛擬清單以為畫面沒填滿，一直載入、畫新貼文，頁面會卡住（故事頁凍結 45 秒）。
  裁切時格子還有真實高度，X 不會補；頁面捲不下去也不會再載入；裁切範圍外 IntersectionObserver 看不到，不會算進額度。
  `#xc-block` 加在 section 最後面（故事頁放在自己的「顯示貼文」那一格裡）。上面的「閱讀頭條」連結會在 sessionStorage 留標記，
  Explore 載入時直接展開。
- Explore 收起：藏 `nav` 和內容；展開後「只留標題」是全站的 CSS（Explore 和右側欄），非新聞／趨勢的格子藏內容，
  第 10 個趨勢以後用跟紅線一樣的裁切。從 Explore 點進新聞或趨勢再回來維持展開，去其他頁面才收起。
- 紅線：`[data-xc-line]::before`。紅線以下不能只藏格子（絕對定位，會留下一大片空白），改成把容器高度裁到紅線那一格
  （`[data-xc-cut]`，高度用 `--xc-cut`，`min-height: 0`、`overflow: clip`）。捲到底時 X 只會多載入一兩格。
  **不能用 `overflow: hidden`**：容器會變成可捲動的區域，`scrollIntoView`（X 的鍵盤導覽、捲動還原）會捲動容器裡面，
  紅線以下的貼文就被捲進畫面。
- 計數器、封鎖畫面、「你已經看完了」都是自己的元素；放進 X 的元件（section、cellInnerDiv）時只 append，不改 X 自己的子元素。
- 文字顏色：從 `<body>` 讀前景、背景色（X 的「顯示」設定有三種背景），寫到 `--xc-fg`、`--xc-bg`。
- 計數器：首頁放在分頁列右端，但釘選了分頁時最後一個分頁的名字會延伸到右端（4 個分頁時「Official NVIDIA」到 x=622，
  計數器會從 584 開始）；放不下、或其他頁面，就放在中間那欄下方正中間。
- 2026-11-27～28 在真實頁面測過（額度、冷卻、新聞上限、時段暫時改小）：故事頁＋趨勢＋為你推薦共用計數、一起封鎖、
  另一個分頁同步、冷卻和新聞時段到了自動解開、列表和追蹤中封鎖時照常、白底模式下自己的按鈕。

## 3a. 清單不顯示圖片、分頁（2026-12-01 量的）
- 圖片：照片 `[data-testid="tweetPhoto"]`（多張圖是可以左右滑的 ScrollSnap 輪播，可能超過 4 張）、影片 `videoComponent`／`videoPlayer`（外面也包一層 tweetPhoto）、
  連結卡片 `card.wrapper`（大卡 `card.layoutLarge.media` 是整張圖、標題疊在圖上；小卡 `card.layoutSmall.media` 是左邊小圖）。
  圖片那一塊和引用的貼文一起包在一個 `div[aria-labelledby]` 裡，所以從圖片往上爬，爬到「再上一層就會包含文字、作者、按鈕列、連結卡片或引用的貼文」為止，
  那一塊加 `data-xc-media` 整個藏起來；作者那一行 `[data-testid="User-Name"]`（flex row：名字、@帳號 · 時間）加 `data-xc-emoji`，`::after` 顯示 🖼️／🎬／🔗（引用的貼文的圖，加在引用的作者那一行）。貼文頁那則本身（ID 等於網址的 ID；它的 article tabindex 是 -1）不藏。
- 分頁：清單容器往上移（`margin-top` 負值）再用 `clip-path` 切掉上面，X 的虛擬清單看的是格子實際在畫面上的位置，照樣畫出畫面裡的那一段（往上移 8000px 測過）。
  下界跟額度、紅線共用 `wantCut`（同一個容器取最上面的）。每則的位置在它出現時記下來，排出順序算每一頁的上下界。
  分頁按鈕 `#xc-pager` 放在 section 後面。藏圖片後貼文變矮，捲動時瀏覽器的捲動錨定會把 scrollY 往回調幾百 px，畫面不會跳。
  從貼文回上一頁：頁數還在，但 X 自己還原的捲動位置會差一些。
  第 2 頁以後貼文會跳（2026-12-02）：(1) 順序原本每次依記下的位置重新排，位置是不同時間記的，第 N 則會換人、上下界跟著變 → 改成依第一次出現的先後；
  (2) 圖片原本是貼文畫出來後才由 JS 藏，貼文先高後矮，X 重新排位置 → 改成在 MutationObserver 裡（瀏覽器畫出來之前）就藏。試過用 CSS 的 :has() 藏，但每次重新計算樣式要 0.5～0.7 秒，捲動卡住，不能用；
  (4) 按「上一頁」回到很前面的頁時，那一頁第一則不在頁面上，記下的位置是之前量的（差過 1242px）：先用畫面上的貼文平均移動了多少推估，
  而且換頁後到第一則出現在頁面上之前（最多 1.5 秒）清單先藏著（`data-xc-settling`）。
  (5) 已經在最上面時按換頁，捲動位置沒變、沒有 scroll 事件，X 不會畫新的那一段（畫面空白）：換頁後自己發 scroll 事件。
  (3) 開始的位置變動時（X 重新量上一頁的高度），容器的 margin 改了瀏覽器的捲動錨定會暫停，所以自己把捲動位置反向調整同樣的距離。

## 3a2. 右欄拿掉、中間加寬（2026-12-02）
- 首頁除外（3.9.3，使用者 2026-12-11 要回來的）：/home 不加 xc-wide，右欄是 X 原本的全部方塊，貼文欄 600px。
- 右欄 `[data-testid="sidebarColumn"]` 直接 display: none。中間的 `primaryColumn` 有 max-width 600px，往下第 2 層（首頁）／第 4 層（個人頁）的 div（class 亂碼）也有，
  兩個都要拿掉清單才會變寬；後者用 JS 找 computed max-width 600px 的元素加 `data-xc-wide`。X 的虛擬清單會自己重新量每格的高度。
- 私訊（/messages、/i/chat）是另一種版面，不加 `html.xc-wide`。

## 3b. 外觀開關（舊 Twitter 主題、Twemoji）

- X 的強調色（預設藍 `rgb(29, 155, 240)`）大多寫在 react-native-web 產生的 atomic class 規則裡（`.r-xxxx { color: … }`，
  主要在 `<style id="react-native-stylesheet">`，約 4000 條），少數直接寫在元素的 `style` 上（貼文裡的連結、@提及、「顯示更多」、
  選取中分頁的底線、進度條）。
- react-native-web 會**把新規則插在樣式表中間**（照優先順序分組），不一定加在最後面：只看「新增在最後面的規則」會漏掉。
  做法：規則數變了就整份重看，用 selectorText 跳過處理過的。
- 自己的 `<style>` **不要用 insertRule、也不要搬動**：`<style>` 被移動或重新插入時瀏覽器會重建它的樣式表，insertRule 加的規則全部不見。
  改寫 textContent。選擇器加上 `html.xc-classic` 前綴和 `!important`，不用排在 X 的樣式後面。
- 只換藍色：其他強調色（黃 255,212,0、粉紅 249,24,128、紫 120,86,255、橘 255,122,0、綠 0,186,124）和按讚、轉推的顏色是同一組。
- 舊 Twitter 主題 = 舊的夜間模式 Dim。X「純黑」模式的顏色 → Dim（x/content.js 的 PALETTE）：
  背景 0,0,0 → 21,32,43（#15202B，黑色的文字顏色不換：只出現在白色按鈕上）、22,24,28 → 25,39,52、搜尋框 32,35,39 → 37,51,65、
  分隔線 47,51,54／51,54,57 → 56,68,77（#38444D）、捲軸 62,65,68 → 61,84,102、停用文字 89,93,98 → 91,112,131、
  次要文字 113,118,123 → 136,153,166（#8899A6）、主要文字 231,233,234 → 白。
  窄視窗（約 700px 以下）按左側「發文」會整頁打開發文畫面，底色是另一個顏色 20,20,20（`.r-cl2sl0`）→ 也換成 21,32,43（2026-12-03 量到）。
  這時量到的卡頓都是 X 自己的：打開約 0.09 秒（react-root 的 onclick）、按返回回首頁約 0.45 秒（X 的 onpopstate 重畫首頁），
  藍色樣式表在打開發文框、表情符號選單時都沒有變長（規則在首頁就有了），沒有「晚一步才換色」的閃爍。
- 寬視窗按左側「發文」是對話框（`[aria-modal="true"]`），它前面的兄弟元素是遮罩，顏色寫在元素上：`rgba(0, 0, 0, 0.5)`。
  以前 recolorInline 會把它換成 `rgba(21, 32, 43, 0.5)`：跟頁面同色，背景不變暗、對話框像浮在動態上；而且換色比 X 晚約 0.5 秒
  （127ms 出現黑色遮罩，644ms 變深藍），畫面先暗再亮回來（2026-12-03 量到）。遮罩不換。
  打開時的卡頓是 X 自己的：react-root 的 onclick 約 0.33 秒、接著 MessagePort 約 0.17 秒；關掉時 X 的 onpopstate 約 1 秒。
  `<body>` 的背景、文字、捲軸顏色直接寫在 body 的 style 上。X 的「Dim」本來就是 #15202B；白底模式顏色對不上，只換藍色。
- 「發文」按鈕：`SideNav_NewTweet_Button`、`tweetButtonInline`、`tweetButton`（純黑模式是白底黑字，舊 Twitter 是藍底白字）。
- Chrome 深色模式下 `<a>` 的預設顏色是 158,158,255（淡紫），X 的很多 a、div 繼承到，但畫面上看不到，不用換。
- 字型：X 用 `TwitterChirp, -apple-system, …`，寫在很多條 class 規則上，所以直接蓋掉 `body *` 的 font-family。
- 表情符號：X 網頁版用系統的表情符號（文字，不是圖片），所以用字型就能換。Twemoji 字型（fonts/TwemojiMozilla.ttf）
  用 `unicode-range` 限定表情符號的字元，放在字型清單最前面；X 的 CSP 不會擋擴充功能的 web_accessible_resources 字型。
  字型是 2022 年的 v0.7.0（Emoji 14），更新的表情符號會退回系統樣式。

## 4. 自我檢查（common/health.js）

- `xTabs`：分頁列有兩個以上分頁、有一個是選取的。
- `xTimeline`：時間軸有貼文（「為你推薦」被封鎖時不檢查）。剛載入時偶爾會因為還在載入而失敗一次。
- `xPostId`：多數貼文讀得到自己的 ID。
- `xExplore`：Explore 的搜尋框、分頁列（nav）、內容（section）都找得到。
- `xStory`：新聞故事頁找得到分頁列（nav），有標上 `data-xc-story`。
- 對話框開著時不檢查（網址不代表底下的頁面）。

## 5. 如果 X 改版，先檢查這些

- `[data-testid="primaryColumn"]`、`[role="tablist"]` / `[role="tab"]` / `aria-selected` 的順序
- `section` 底下的結構和 `[data-testid="cellInnerDiv"]` 的絕對定位（紅線的裁切靠 translateY）
- `article[data-testid="tweet"]`、時間連結 `/status/<id>`、引用貼文的 `div[role="link"]`
- `[data-testid="pillLabel"]`（新貼文提示）
- 主題分頁被選取時的 `<svg>` 圖示（分辨主題和列表）
- `/search?…src=trend_click`、`/i/trending/<id>`、Explore 的 `nav[role="navigation"]` + `section`
- `[data-testid="trend"]`、`[data-testid="caret"]`、新聞和趨勢內部的層數（只留標題的 CSS 靠固定的層數）
- `[data-testid="news_sidebar"]`、`news_sidebar_article_…`、`[data-testid="sidebarColumn"]`
- `[aria-modal="true"]`（對話框）
- 沒辦法測過：窄視窗（右側欄消失、手機版下方導覽列）、白底和 Dim 模式下自己的按鈕顏色、推廣貼文

## 舊版 Twitter 主題、藍色的 #標籤（2026-12-02）
- 使用者：X 標誌換成鳥；彈出視窗叫 legacy Twitter theme，一個開關同時開深藍配色、鳥、Twemoji。原本的「舊 Twitter 主題」和「Twemoji」兩個開關合併成 xClassic
  （Helvetica 字型照使用者選的保留）；舊的 xTwemoji 設定不再讀。
- 藍鳥：2.83.0 起用 Twitter 原本的藍鳥（Simple Icons 的 path，24×24；2026-12-10 使用者要的），之前是 Doomn't 自己畫的小鳥。
- 左上角標誌：`header[role="banner"] h1[role="heading"] > a[href="/home"] > div > svg`（52×52 的連結、50×50 的 div、裡面 50×30 的 svg）。
  svg 藏起來（visibility），div 放藍鳥背景圖（--xc-bird，content.js 從同一份 path 做出 data URL）。載入畫面 #placeholder 也換。
- 分頁小圖示：在 <head> 最後面加 link#xc-favicon（rel=icon、SVG）。（Claude in Chrome 操作中的分頁會被它自己換成它的圖示，量不到 X 原本的。）
- 卡片的內文原本是純文字。#標籤、@提及用文字比對（存著的舊資料也有），連結用 entities.urls（長貼文是 note_tweet.entity_set.urls）的 display_url → expanded_url。
  卡片本身是 <a>，裡面的 <a> 自己處理點擊、stopPropagation；#標籤 → /search?q=%23…&src=hashtag_click（Doomn't 的搜尋清單），@提及 → 個人頁，連結 → 新分頁開 expanded_url。

- 使用者：圖片、影片的表情符號換成文字。🖼️ 🎬 🔗 📊 → img vid link poll（多張 img×3），每一塊一個細灰框（11px 粗體）；
  X 自己的清單是 User-Name 的 ::after，同一行的幾塊在同一個框裡（偽元素只能有一個框）。
- 搜尋換關鍵字再返回（$SPY → $NVDA）：舊關鍵字的卡片多停 0.16～0.24 秒。原因一：比網址只比路徑（都是 /search），改成連查詢字串一起比。
  原因二（改完重量還是 0.08～0.16 秒）：網址改了之後 X 有一段 70～150ms 的長工作，requestAnimationFrame 要等它跑完才輪到，
  這段時間畫面停在舊的卡片。改成只換查詢字串（同一個路徑）時，在 MutationObserver 裡（X 改畫面的同一個工作）直接 update()。
  換了路徑的不這樣做：那時畫面可能還是上一頁的（個人頁也有分頁列，會被當成首頁），照舊等下一格。
- 量到的小陷阱：收起來的長貼文，被藏住那幾行的連結 getBoundingClientRect 還在，但位置落在下一張卡片上（elementFromPoint 拿到的是下一張）。

## 個人預覽（2026-12-02）
- 使用者：滑鼠停在頭像、名稱上要有個人預覽（以前 X 有）。Doomn't 的卡片不是 X 的元素，X 的預覽不會出現，所以自己畫：
  大頭像（_200x200）、名稱、認證勾勾（Doomn't 自己畫的圓形打勾，藍／金／灰）、@帳號、自我介紹、正在跟隨／跟隨者，沒有追蹤按鈕。頭像、名稱點了開個人頁。
- 使用者資料（SearchTimeline 量的）：`profile_bio.description`、`relationship_counts.{following,followers}`、`is_blue_verified`、
  `verification.verified_type`（Business／Government），`legacy` 是空的；舊格式的 legacy.description／friends_count／followers_count 也讀。
- X 自己的清單：小頭像原本畫在 User-Name 的 ::before，在 X 的名稱連結外面，停在上面沒有 X 的預覽。改畫在名稱連結（`a[role=link]`）
  裡第一層那一排（名稱＋認證，flex row）的最前面，停在小頭像上就是停在 X 的連結上，X 的預覽照樣跳出來。

## 貼文頁的樹狀回覆（2.66，2026-12-04）

- 資料：X 的 `TweetDetail`（GET，變數 focalTweetId、referrer、rankingMode 等，沒有 count）。沒有 cursor 時 entries 依序是
  上層貼文 `tweet-<id>`…、貼文本身 `tweet-<id>`、一串串回覆 `conversationthread-<id>`（module，items 是那串的回覆，常常只有一則，
  有時多一兩層、最後一個是 cursorType `ShowMore` 的 cursor）、`cursor-bottom-…`（更多回覆）、`tweetdetailrelatedtweets-…`（推薦）。
  每則的 `legacy.in_reply_to_status_id_str` 是上一層、`legacy.reply_count` 是回覆數。X 每次都給 cursor-bottom，就算已經沒有回覆了。
- 更深的回覆：照 X 的請求樣板、把 focalTweetId 換成那一則、拿掉 x-client-transaction-id 再發一次：200、資料完整
  （回應裡它自己的回覆一樣是 conversationthread）。下一批是同一個 focalTweetId 加 cursor。
- X 的格子：貼文本身那一格（article 的 tabindex 是 -1）裡面也有回覆框（`tweetTextarea_0`）；上層貼文、每則回覆各一格，
  回覆之間還有高度 0 的空格子。沒有回覆時最後一格是 200px 的空白格。
- X 的清單容器寫著 inline `min-height`（例如 980px），回覆的格子藏起來也不會變小：用 `data-xc-cut` 裁到貼文本身那一格的底。
- 換頁（點了一則回覆）：網址先變，同一個畫面 X 就清掉舊的格子，約 0.7～1.1 秒後才畫出新的一頁（X 自己的長工作）。
  Doomn't 的舊回覆在網址變了、新的一格還沒出來時就拿掉；新的一格一出來，在 MutationObserver 裡馬上畫好上層貼文和回覆
  （存著的資料就夠：每則都記著上一層），不然晚一步補上，位置會跳好幾下（量到 0.2 秒、跳 4 次）。
- 捲得很遠時，X 的虛擬清單會把畫面外的格子全部拿掉（量到 0 格，貼文本身那一格也沒了）：同一則就照舊，裁切也維持上次的，
  樹照樣重畫（用 #xc-treplies 前面那個 section 當位置）。原本那時不重畫，在下面按「顯示更多回覆」：請求發了、資料也到了（36 則），畫面不變。

- 按上一頁回來時，貼文本身那一格先是 197px，約 0.8 秒後 X 畫好回覆框變成 302px，中間不一定有 DOM 變動：裁切只在
  MutationObserver 裡算會慢一步，回覆蓋在貼文下半部。改用 ResizeObserver 看那一格，同一格畫面改好裁切。
- 按下一頁到一則回覆的頁面：上層貼文那幾格藏起來以後，X 要晚一格畫面（約 15ms）才把貼文本身的 translateY 改成 0，
  中間那一格貼文往下跳約 200px。樹狀模式下貼文本身那一格 `transform: none`，裁切也從 0 算。
- 捲動位置：X 回到貼文頁時只會還原它自己的格子（都藏起來了），量到回來落在別的位置（例如離開時 324、回來 10），
  history.back 來回幾次還一次多跑 77px（剛好是上一頁上層貼文串的高度）。改成 Doomn't 自己記：每一筆歷史
  （路徑）使用者自己捲到哪裡，按上一頁／下一頁（isTrusted 的 popstate）回到那一頁時用跟清單一樣的 restoreScroll 捲回去。
  不能用 `history.state.key` 當鍵：按 X 的返回回來、那一頁畫好的時候，history.state 有時還是前一頁的（量到前一頁的 key 配上這一頁的路徑）。
- 線穿過字（2.66.1，使用者回報）：底下有回覆的那一則，頭像下面那條線（卡片左邊 8px）從頭像一路畫到卡片底，
  內文從卡片最左邊開始，第一個字就壓在線上。作者那一行以外（內文、引用、展開）往右縮 24px，跟名稱對齊，線走在左邊的空白。
- 最上面一層回覆不接線（2.66.2，使用者要的）：進了貼文頁，回覆當然都是回這一則，接到貼文本身的那條長線反而讓人看不清誰回誰。
  最上面一層靠左（對齊貼文本身的內容），線只畫在回覆之間。上層貼文串（打開回覆時上面那串）照舊接線。
- 新分頁第一次打開貼文頁，X 自己要約 8 秒才畫出來，超過 FEED_WAIT_MS（6 秒）就改回 X 原本的清單（2.66.3 前）。
  改成 X 畫出貼文本身那一格才開始算等多久。

## 關掉演算法推薦、下一頁等 5 秒、每頁 10／30 則（2.67，2026-12-05）

- 使用者要的：關掉「為你推薦」和 Explore／趨勢（預設開），回覆區照常；下一頁等 5 秒（上一頁不用）；每頁只有 10 或 30 則（預設 10，舊設定 20 以下當 10）。
- 「為你推薦」：首頁分頁列的第一個（`[role=tablist] > [role=presentation]:first-child`）用 CSS 藏；停在「為你推薦」時對第二個分頁
  （追蹤中）`click()`，走跟使用者按分頁一樣的路（click 監聽先把 X 的清單藏起來等）。X 會記住選的分頁。
- Explore 的結構：`primaryColumn > div > [搜尋框和分頁列（nav）, 高度 0 的 div, 內容（section、h1）]`。只留第一個 div，裡面的 nav 也藏。
- 新聞故事頁 `/i/trending/<id>`、Global Trending：`history.replaceState` 換成 `/explore` 再發 popstate（X 的路由跟著換），上一頁不會回到那裡。

## 回覆／轉推／喜歡的數字（2.68，2026-12-05）

- 使用者要的：清單和樹狀回覆的卡片都顯示，小灰圖示（自己畫的簡單線條）加縮寫數字，0 也顯示，引用的貼文不顯示。
- 資料：`legacy.reply_count`、`retweet_count`、`favorite_count`。存著的舊快取沒有這些欄位就不畫，X 的新資料到了才有。
- 放在作者那一行最右邊（margin-left: auto、flex: none），名稱太長時名稱和 @帳號先省略。每個數字最少 34px 寬，大部分對得齊。

## 頭像改回 X 的大小（2.71，2026-12-05）

- 使用者要的：頭像跟 X 一樣 40px。Doomn't 的卡片：頭像放左邊一欄（`position: absolute`、不寫 top，上下照它在作者那一行的位置，有「某某轉推了」也跟著往下），內容在右邊一欄（左邊留 72px，樹狀回覆 52px）。引用裡的頭像維持 18px。
- 上面 128 行那段（X 自己的清單改成 18px 小頭像，`data-xc-avcol`／`data-xc-av`）拿掉了：通知、回覆等 X 自己的清單照 X 原本的頭像欄和對話串連接線。
- 樹狀回覆：每層往右縮 32px（TSTEP），頭像中心 x = 20px，線在 left 19px、從頭像底下 54px 開始；回覆的彎線 left -13px、寬 10px、高 30px（卡片上方 10px + 頭像一半 20px）。貼文本身那一格的彎線（left 3px）剛好接到最後一則上層貼文的線（16 + (depth-1)×32 + 19 = depth×32 + 3），不用改。

## 清單卡片：圓角、之間留空（2.72，2026-12-05）

- 使用者看過範例頁（滿版／淡底色／細框線／底色加框線）選了淡底色：`#xc-feed > .xc-post` 圓角 16px、間距 12px、離欄位兩邊 12px，底色是 `color-mix(var(--xc-fg) 5%, transparent)`（滑過去 7%），沒有框線。
- 圓角和間距、回覆要不要也做成卡片，使用者沒有選，用範例頁推薦的：中等，只改清單，貼文頁的樹狀回覆不變。

## 回覆也做成卡片（2.73，2026-12-05）

- 使用者要的：樹狀回覆和上層貼文也是清單那種淡底色圓角卡片（16px），卡片之間 8px。頭像在卡片裡 x = 10px，線在 left 29px，從頭像底下（54px）穿過卡片底下的空白（bottom: -8px）接到下一層。
- 每層往右縮 40px（TSTEP），回覆的彎線 left -11px、寬 9px，彎到卡片左邊（不是頭像）。#xc-tanc 左右留 12px，貼文本身那一格的彎線 left 1px、寬 13px（12 + (depth-1)×40 + 29 = depth×40 + 1）。
- `.xc-tnode` 用 display: flow-root，卡片的 margin-bottom 才不會跑出去（每張卡片底下都是 8px，線的長度才算得準）。

## 回覆改成一層包一層的卡片、不畫線（2.74，2026-12-05）

- 使用者看過範例頁（每則各一張＋線／A 一層包一層／B 共用一張小卡片）選了 A，而且不要線。
- `#xc-treplies .xc-tnode` 整則（連同底下的回覆）是一張卡片，`.xc-tkids` 在卡片裡往右縮 24px；底色半透明，越裡面疊越亮。最上面一層不包。
- 上層貼文（#xc-tanc）一則一張卡片排成一列，不縮排；貼文本身那一格也不縮了（拿掉 TSTEP、--xc-fdepth、data-xc-anc 和所有線）。
- 收起：卡片左邊那 24px 的空白（.xc-tline）照樣可以點，滑過去變亮一點。

## Vimium 的 j／k 從貼文回來後被拉回去（2.74.1，2026-12-05）

- 使用者回報：點進貼文、按上一頁回首頁後，Vimium 的 j／k 捲不動（滑鼠可以）。
- 量到：Vimium 把 j／k 的 keydown 攔下來（頁面 window／document 的 capture 監聽一個都沒收到），所以 userScrolled 沒更新，
  捲回原位的那 2.5 秒裡（restoreScroll 的 scroll 監聽），每次捲動都被拉回存著的位置（979 → 902）。
- 改成也看捲動本身：一次動不到 150px（平滑捲動、方向鍵）就當作使用者在捲，停止拉回；X 把位置設回它記的位置是一次跳很遠，照樣拉回。
  修完量：回來在 962，按 j 到 1442、3 秒後還在 1442；不按的話停在原位，k 照樣往上。

## 存的資料分帳號（2.74.3，2026-12-05）

- Instagram 同時登入兩個帳號時格狀版面會混在一起（2.74.2 修了），X 也一樣只存一份：xFollowing（「追蹤中」看過的貼文、上次看到這裡）和 xFeedCache（每個地方的第 1 頁）。
- 改成 `xFollowing:帳號`、`xFeedCache:帳號`，帳號 ID 讀 cookie 的 twid（`u%3D` 後面的數字，不是 HttpOnly，2026-12-05 確認讀得到）。帳號在頁面開始時決定（X 切換帳號會整頁重新載入），之後 cookie 換了就不存。
- 舊的不分帳號的資料：第一個打開的帳號接手，然後刪掉。

## 藏起右下角的 Grok、Chat 浮動按鈕（2.75，2026-12-09）

- 使用者要的：一個開關（xHideDrawers），預設開。左側選單的 Grok、Chat 照常。
- X 的結構：`[data-testid="GrokDrawer"]`（裡面 `button[data-testid="GrokDrawerHeader"]`）、`[data-testid="chat-drawer-root"]`（裡面 `button[data-testid="chat-drawer-main"]`），
  兩個都在一個 fixed、高度 0 的外層裡。整個 drawer 用 display: none 藏起來。html.xc-hide-drawers 一開始就加（預設開），讀到設定是關的再拿掉。

## 譯文（2.76，2026-12-09）

- X 用 Grok 翻好的譯文附在貼文資料裡：`tweet_results.result.grok_translated_post_with_availability`。
  `is_available: true` 時有 `data.translation`、`data.entities.urls`（跟 legacy 一樣是 t.co）、`data.source_language`、`destination_language`（跟著 X 的介面語言）。
  另外有 `is_translatable`：可以翻但沒附譯文的（大多數中文貼文），X 原本的畫面要按「翻譯貼文」才去要，那要打 X 的翻譯 API，Doomn't 不做。
- 2026-12-09 量：首頁 164 則裡 10 則有附（日文、西班牙文）。同一則貼文過一陣子才會有譯文。
- 卡片預設顯示譯文，底下一行「由日文翻譯 · 顯示原文」可以切換（content.js 的 postText，切過的記在 showOriginal）。引用的貼文也一樣。
- Chrome 內建的 Translator API 在 X 的網頁裡沒有（Chrome 158，`'Translator' in self` 是 false）。

## Grok 翻譯 API（2.77，2026-12-09）

- X 的「翻譯貼文」按鈕：`POST https://api.x.com/2/grok/translation.json`，內容 `{"content_type":"POST","id":"<貼文 ID>","dst_lang":"en-GB"}`（dst_lang 是 X 介面的語言，`<html lang>`）。
  X 自己發的帶 authorization、x-csrf-token、x-twitter-auth-type、x-twitter-active-user、x-twitter-client-language、x-client-transaction-id、timezone。
- 使用者 2026-12-09 同意試不帶 x-client-transaction-id 的請求：X 接受（200）。登入標頭用 X 自己最近一個 /i/api/ 請求帶的（hook.js 的 authHeaders）。
- 回應是一行一個 JSON：`{"result":{"content_type":"POST","text":"…","entities":{}}}`。第一次翻的貼文是串流，一個詞一行（每段接在前一段後面）；
  翻過的一次一整行。沒有 source_language，用貼文的 legacy.lang。譯文裡的 t.co 照原文的 entities 換回畫面上的網址。
- 要翻的：只看 X 的 is_translatable（2.77.1；2.77.0 還會翻語言跟介面不同的）。使用者要照 X 設定裡選的語言（設定 → 語言 → App and post languages，
  可以勾好幾個）：勾了的語言的貼文不翻，其他的翻成 X 介面的語言。X 把這個設定存在伺服器（流程 uls_content_and_app_language_selector），
  網頁的 localStorage、cookie 裡沒有，所以 Doomn't 不自己讀，交給 X 算的 is_translatable。2026-12-09 使用者的設定只勾了 British English。
- 只翻畫出來的卡片，一次 2 個；存 chrome.storage.local 的 xTrCache（{ v, lang, items }，最多 400 則，介面語言換了就不用）。
  連續 3 次不是 200 就這次不再要。貼文頁最上面那則是 X 自己畫的，照 X 原本的「翻譯貼文」按鈕。

## 看得懂的語言（2.78，2026-12-09）

- 使用者在 X 設定裡勾了繁體中文，is_translatable 還是一樣（中文 70 則全是 true），X 的語言設定沒有作用。改成 Doomn't 自己設：
  彈出視窗 X 的「看得懂的語言」（xKnownLangs，X 的語言代碼陣列；沒選過就是瀏覽器語言加英文，使用者是 zh、en）。
- 要翻的：legacy.lang 不在 xKnownLangs、也不是 X 介面語言；und、zxx、q** 不翻。沒有假名的 ja 當 zh（X 會把中文短句判成日文）。
  X 自己附的譯文（grok_translated_post_with_availability）也照這個規則，看得懂的語言不顯示。
- 改了設定：清單和貼文頁重畫（feedSig、tVersion）。

## 簡體 → 繁體、用量上限（2.79，2026-12-09）

- 使用者不想讀簡體。「看得懂的語言」的中文拆成 zh-Hant（繁體中文）、zh-Hans（简体中文）；2.78 存的 zh 當繁體。
  X 都標 zh，Doomn't 數只有一種寫法才有的常用字（約 480 對，x/content.js 的 ZH_HANS、ZH_HANT）：簡體字多就是簡體，一樣多（包含都沒有）當繁體。
- 看得懂繁體、看不懂簡體：簡體貼文用 Grok 譯成 dst_lang zh-TW（試過：台灣用語的繁體）；反過來是 zh-CN。其他語言照樣譯成 X 介面的語言。
  存著的譯文記 to（譯成什麼），跟現在要的不一樣就重新要。
- 翻譯 API 的用量上限：每 15 分鐘 100 次（x-rate-limit-limit: 100，reset 是秒數時間戳記；2026-12-09 測試時用完，回 429「Rate limit exceeded」code 88）。
  X 自己的「翻譯貼文」按鈕應該也算在裡面。429 或 remaining 0：停到 reset（xTrPause，其他分頁也照著等），沒翻的留在佇列，時間到了接著翻。

## 簡體 → 繁體改在本機轉（2.80，2026-12-09）

- 使用者要的：簡體中文用本機轉換，不送 Grok（也就不佔每 15 分鐘 100 次的額度，馬上顯示）。其他語言照樣用 Grok。
- x/s2t.js（content script，x/content.js 之前載入）的 doomntS2T：
  - 字的對照：macOS ICU 的 Hans-Hant 逐字跑 U+4E00～U+9FFF，只收一字對一字的，2514 字（2026-12-09 用 Swift 的 applyingTransform 產生）。
  - 一字對多字的（发→發／髮、干→乾／幹、复→復／複、系→係、准→準、历→曆、制→製、余→餘、面→麵、只→隻、松→鬆……）先用 PHRASES 的常用詞換。
  - 里：後面是「的、面、頭、邊」、標點、空白或結尾，前面不是「公、千、萬、英、海、華、鄰、故」，就換成裡（LI）。
  - 只換字，不換成台灣用語（软件 → 軟件，不是軟體）。#標籤也會換字，點了搜的是繁體的標籤。
- 卡片底下照樣是「由簡體中文翻譯 · 顯示原文」。x/content.js 的 trOf：要譯成 zh-TW 的就用 doomntS2T，不排進 Grok 的佇列。
- 2.80.1：X 自己畫的貼文（貼文頁最上面那則、通知等）也轉：`[data-testid="tweetText"]` 有 lang 屬性（zh），x/content.js 的 convertNative 直接改文字節點，
  記住原文和轉好的（X 重畫換回原文就再轉；設定改成不用轉就換回原文）。藏起來的 X 原本的清單不轉（checkVisibility）。不加切換原文的按鈕，
  要看原文得把「简体中文」勾進看得懂的語言。名字（User-Name）不轉。

## 鍵盤快速鍵（2.81.0，2026-12-10）

- X 的快速鍵表在 `/i/keyboard_shortcuts`。j／k、Enter、l r t b s u x o、`.` 都作用在 X 自己清單裡選中的貼文；
  首頁上 X 的清單藏起來後連一個可見的 article 都沒有，所以 Doomn't 自己接這些鍵（content.js 的 kItems／kMove／kAct），其他鍵不碰。
- `h` 是 Doomn't 加的上一頁（X 只有 g h）。圖片檢視（/photo/N，也是 aria-modal）開著時 h 可以關掉它；其他視窗、選單開著時不動作。
- 貼文頁貼文本身的按鈕列：`reply, retweet, like, bookmark, （分享，沒有 data-testid）`；已按過是 `unlike`／`removeBookmark`／`unretweet`。
- `?` 打開 Doomn't 的快速鍵清單（2.82.0），取代 X 的那張；清單內容在 common/i18n.js 的 X_KEYS，彈出視窗共用，改快速鍵時要一起改。
- 測試：Vimium 攔走 j／k，按 i 之後它的提示框（iframe）又會擋住 Claude in Chrome（Cannot access a chrome-extension:// URL），
  所以是暫時拿掉 isTrusted 檢查、用模擬按鍵測的（測完已還原）。l、b 會真的按讚／存書籤，沒有實際按過，只確認按鈕找得到。

## 換回 X 自己的清單（3.0.0，2026-12-10）

使用者要的：不要卡片、用 X 自己的清單，保留分頁、藏圖片、藍色主題和藍鳥。**以上 2b、2c、樹狀回覆、卡片等各節（2.57～2.83）只是紀錄，程式已經拿掉。**
- 分頁（content.js 的 syncPages）：只動裝格子的容器（負 margin-top + clip-path + 高度），上下界用畫面上格子的 translateY，不動任何格子。
  在 MutationObserver 裡就算好（畫出來之前）。量到：下一頁、上一頁、第一頁、捲動、從貼文回來都不跳。
- 以前（2.54～2.56）會跳的主因：X 在格子放進頁面的同一個工作裡（componentDidMount）就量高度，MutationObserver 來不及藏圖片，
  X 先量到有圖片的高度（差 752px），之後再修正、自己 scrollBy。改成 x/hook.js 攔 appendChild／insertBefore，
  放進去的同一刻發 doomnt-cell 事件（DOM 事件是同步的，跨得過 isolated world），content.js 當場藏好。
- X 從貼文回來時最晚 3.7 秒還會自己改一次捲動位置 → restoreScroll 守 4.5 秒。
- X 的 j／k 會選到被裁掉的貼文，而且 X 記著自己選的（改焦點沒用）→ 頁尾、頁首擋下 j／k，選到頁外時擋下 l 等動作鍵（pageKey）。
- 譯文：X 自己會附一些（「Translated from…」），剩下的由 translateNative 放在 tweetText 後面；引用的貼文不翻（拿不到 ID）。

## 貼文跳動、新貼文 5 分鐘一次（3.1.0，2026-12-10）

- 捲動時畫面跳走 620px 再跳回：貼文剛放進頁面時圖片只是空框（`a[href*="/photo/"] > div > div[style*="padding-bottom"]`），
  還沒有 tweetPhoto 標記，沒被藏到，X 量到多 620px、scrollBy，之後再捲回來。空框也算圖片就好了（scanArticle）。
- 第 2 頁以後上面插入新貼文：margin 補了一次，X 又 scrollBy 同樣的距離 → x/hook.js 包住 window.scrollBy，扣掉已經補的（doomnt-scrollby 事件、data-doomnt-owed）。
- 新貼文的藍色按鈕：`[role="status"] button [data-testid="pillLabel"]`，在最上面時 X 把它 aria-hidden 移出畫面，往上捲才出現。
- 冷卻時間記在 localStorage 的 doomntXRefreshAt（所有 X 分頁共用）。
- 測試重新整理太多次，X 會回「Something went wrong」。

## 捲到最上面、切分頁時的跳動（3.3.0，2026-12-10）

- 捲到最上面時 X 才塞進「Show N posts」那一列，高度 100 → 0 → 48px，貼文晃三次（中間兩次只改 style，childList 的 observer 看不到，
  所以另外用 `moves` 看格子的 style）。那一列改成裁掉，清單上面固定一列 48px 的 #xc-new 代替，按它等於按 X 那一列。
- 藍色按鈕（pillLabel）按了只會回到最上面，要再按「Show N posts」才會載入，所以直接藏起來。
- 第一次載入的分頁：X 先用估的高度（每則 250px）排，約 0.1 秒後改正 → 排好前 data-xc-loose 先不顯示。
- 切回看過的分頁：X scrollBy 175 再 -223 → 剛切過去 1.5 秒內、還在最上面時 x/hook.js 不執行 scrollBy（data-doomnt-owed="all"）。

## 視覺檢查（3.5.1，2026-12-10）

- 個人頁換頁後分頁列的藍線露在標題列下面：PAGE_TOP 60 → 52（標題列高 53px）。
- 個人頁的 /media 現在預設是影片清單（一般貼文格子），也要分頁；照片格狀沒有貼文 ID，自然不分頁。
- Grok 譯文裡的 < > & 是 HTML 寫法，要轉回來；譯文和原文一樣（X 判錯語言）就不顯示。
- 開發文視窗時整頁左移 2.5px 是 X 自己的（html margin-right 10px，捲軸沒收起來），不處理。

## 不提示有圖、點進貼文等 5 秒（3.6.0，2026-12-10）

- 使用者藏圖片是為了少做「這則值不值得看」的決定，所以小標籤和預覽小視窗整個拿掉；沒有文字的貼文才寫「圖片／影片／連結」（data-xc-emoji）。
- 貼文頁那則：holdMedia 在貼文放進頁面、還沒畫出來之前就標 data-xc-hold（圖片先模糊、上面放標誌，位置不變所以不跳）。離開記 imgLeave，等到了記 imgShown。
- 影片不自動播：用 pause() 擋，X 會在同一刻再 play()，一秒互打幾十次。改成 x/hook.js 包住 HTMLMediaElement.play，
  不是使用者按的就回 NotAllowedError（和瀏覽器擋自動播放一樣），X 就停下來、顯示播放鍵。
- 3.7.0：小標籤要回來（沒有預覽）；點進貼文圖片一直模糊，點了圖片才開始 5 秒（startHold）。點擊在 window 的 capture 階段攔下，X 收不到。

## 各自倒數、視覺檢查（3.8.0，2026-12-10）

- 每張圖、每支影片各自倒數（holdUnit）；看圖視窗左右滑到還沒點的圖也要等（holdViewer，`swipe-to-dismiss`）。窄視窗的看圖視窗是整頁，沒有 aria-modal。
- 多張圖時灰階的 filter 會蓋掉模糊（都放在 img 上）→ 模糊的範圍改成整格，選擇器也加重。
- 從貼文按上一頁卡 0.35～0.76 秒：convertNative 對每一格叫 checkVisibility（逼瀏覽器重排）→ 只看 lang 是 zh／ja 的。修完剩 0.3 秒左右是 X 自己的。
- GIF 按播放沒反應：播放鍵不在影片那一層 → hook.js 改看按的位置在不在影片範圍裡。
- 模糊時捲動每格 17ms（60fps），沒有變慢。

## 重新整理不能繞過 5 分鐘、載入時的閃動（3.9.0，2026-12-11）

- 首頁第一份貼文：XHR POST graphql HomeTimeline／HomeLatestTimeline，沒有 cursor；26～87 萬字。倒數中重新整理或開新分頁，
  x/hook.js 不送出這個要求，改把存著的那一份回應（IndexedDB `doomnt`／`feed`，只在這台電腦）交給 X（sendHome、answer）。
  沒有存或是倒數開始以前的就正常載入。X 只聽 readystatechange。「顯示 N 則貼文」拿到的新貼文也併進存著的那一份。
  只重放 X 自己拿過的回應，不自己造要求。
- 按上一頁先看到 600px 窄的貼文：xc-wide 太晚加 → widenColumn 在 doomnt-cell 和主要的 observer 裡同步跑。
- 分頁按鈕比貼文先出現：`#xc-pager { display: flex }` 蓋掉 [hidden]；貼文還沒畫好就不顯示。YouTube 訂閱內容也一樣（格子高度 0 時）。
- 按上一頁：X 先用估的位置排，差 40px 以上就先不顯示（v.was）；貼文頁第一段空隙以後的格子先藏（settleReplies，最多 0.8 秒）。
- 開貼文 0.1 秒後跳 5～11px：X 的 scrollIntoView → hook.js 擋掉。
- 捲軸消失時整頁左右移 5px：`scrollbar-gutter: stable`；開發文視窗移 2.5px：`margin-right: 0`。
- 模糊的影片按了只開始倒數，不播放：按在 [data-xc-hold] 裡不算「使用者要播」。
- 灰階不再影響貼文裡的 emoji。
- 還是 X 自己的：第一次載入的空白 0.5～0.8 秒。（切個人頁分頁的跳動 3.9.1 修了）

## 個人頁換分頁停在同一個位置（3.9.1，2026-12-11）

- X 換分頁時捲動位置不動，但內容先變成只有轉圈、整頁變短，瀏覽器把位置往上擠，之後也不回來：每次停的地方都不同。
- pinProfileTab：網址換成同一個人的另一個分頁，就在畫出來之前捲到分頁列剛好在標題列（53px）下面；
  primaryColumn 同時留 min-height（xc-ptab），還在載入、沒有貼文的分頁也捲得到。
- 按上一頁不算換分頁：照舊回到原本的位置。剛按過上一頁就點分頁，算換分頁（popAt 歸零）。
- 錄影量過：往下捲過、在最上面、快速連點、空的分頁、從貼文按上一頁、切完馬上自己捲，都沒有一格停在別的地方。

## 逐頁視覺檢查（3.9.2，2026-12-11）

- 第 2 頁以後按上一頁：貼文出現、消失、再出現。X 排好後還會 scrollBy 幾千 px（Doomn't 不讓它捲），接著把貼文畫到別的地方約 0.2 秒。
  等它捲過、又排好才顯示（bigBy、v.okAt）。代價：清單出現後空白約 0.65 秒（X 自己要這麼久才排好）。
- 點開回覆：3.9.0 的 settleReplies 把主貼文自己藏起來 0.2 秒 → 只看主貼文下面的格子。
- X 把書籤搬到 /i/history（書籤和「喜歡的」兩個分頁）：沒有分頁、按上一頁會跳 → viewInfo 加上。
- 舊 Twitter 主題：Global Trending 頁是純黑的，顏色寫成 rgba(0, 0, 0, var(--jbgo)) → RGB_RE 的透明度也認 var(--…)。
- 灰階：Explore 的新聞縮圖（aria-label="trend-image"）、橫幅、Global Trending 分類的圖（img.jf-element.object-cover）也變黑白。
- 標籤「img img」→「img×2」（joinTags）。
- 量的方法：每格畫面用 elementFromPoint 取樣 18 點，變了又變回去就是閃動；再加 layout-shift。取樣 120 點會把頁面拖到 11fps，不要用。
- 沒測到：窄視窗（resize_window 沒作用）、觸控板慣性捲動。

## 首頁改成只改資料、不碰清單（3.10.0，2026-12-11）

使用者受夠了一個一個修畫面問題。大部分來自分頁（裁 X 的清單、搶捲動位置），所以首頁換做法：
- x/hook.js 改 X 拿到的回應：伺服器一批（20～90 則）切成 10／30 則一段，段尾放自己的 cursor（dx:…）。X 往下要下一批的請求先不送（hold），
  按「再看 N 則」才處理：dx: 的用剩下的回覆、不送出去；真的 cursor 才送 X 自己的請求。content.js 不裁、不藏、不捲清單。
- 新貼文：輪詢的回應拿掉貼文、cursor 還原（withhold），X 不會在上面插東西。按了那一列＝按 X 的 Home。
- 圖片還是在 doomnt-cell 裡藏，沒有從資料拿掉：試過，網址會露出來，按上一頁時看過的貼文圖會跑回來。
- 切分頁、按上一頁時 X 會分兩次捲，但貼文同時移，**畫面上不動**；只看 scrollY 會誤以為在跳，擋它才真的會跳。
- 「新貼文」那一列不能佔高度（section 固定 padding-top 48px、那一列疊在上面），不然晚一步放進去，X 記的位置就差 48px。
- 右欄按上一頁後會被 X 墊得比貼文還高，底下多一段空白 → absolute + clip。
- 併過新貼文的回應，往上的 cursor 要移到最上面，不然 X 不再往下載入。
- 有別的擴充功能也會包 XMLHttpRequest（覆蓋 responseText 的 getter）：改回應要用 defineProperty 的 value，不能用 getter 再讀原本的。
- 量到：進出貼文 25 次以上，差 4px 以內、沒有空白；切分頁差 2px 以內；連續捲動 307 格沒有抖動；連按「再看」10 次沒有重複的貼文。
- 個人頁、搜尋、列表等還是舊的分頁。
- 按上一頁有時要等 0.35～1.3 秒（曾量到 3～4 秒）：long-animation-frame 量到的時間幾乎全是 X 的 main.js，doomnt-cell 一次只有 9～13ms。
  電腦忙的時候（load 8、剛重開機）更慢，量之前先看 uptime。
- 按「顯示新貼文」（3.10.2）：回應前面加 TimelineClearCache，X 清空清單，只留最新 10／30 則，剩下的新貼文和以前載入過的都要再按「再看」。
  倒數期間的輪詢每次拿到的貼文不一樣（為你推薦），不能累積，不然按一次會多出好幾倍（量到 78 則）：只用按下那一次拿到的。
- 「再看」要等 20 秒（3.10.1，MORE_WAIT_S）；其他清單的下一頁還是 5 秒。
- 模糊只蓋住圖片本身（3.10.3，fitUnit）：只有一張圖或一支影片時，從 tweetPhoto／影片往上找寬度一樣的那一層。直的圖 286px 寬，原本整排 957px 都模糊。
  多張圖照舊一格一格。

## 第二輪視覺檢查（3.10.4，2026-12-12）

- 列表頁（/i/lists/ID）卡在第 1 頁、下一頁不能按：列表頁也用 ListLatestTweetsTimeline，3.10.0 的首頁做法把它的回應也切段、下一批也擋住。
  改成只在首頁（請求當時網址是 /home）才切、才擋；X 在列表頁要 Doomn't 的 dx: cursor 時當場回覆。
- 首頁右欄：首頁⇄貼文、Explore、個人頁、列表，每一格欄寬都對（首頁 600＋右欄，其他 990 沒有右欄）。
- 列表頁：下一頁、第 2 頁進出貼文、上一頁不閃；按上一頁先空白約 0.7 秒（和個人頁一樣，等 X 排好）。
- 沒測到：窄視窗（resize_window 沒作用）、純黑主題（要改 X 的顯示設定）。
- 「再看」改回等 5 秒（3.10.7，2026-12-17，使用者要的）。

## 所有貼文清單都改成「再看 N 則」（3.10.8，2026-12-17）
- 使用者要個人頁、Explore（搜尋、新聞故事）也用首頁的做法。hook.js 的 HOME_OP 加上 User*Timeline、UserTweets*、UserMedia、
  UserHighlightsTweets、Likes、Bookmarks、SearchTimeline、GenericTimelineById；key 加上 userId／timelineId／rawQuery+product。
- 回應裡沒有貼文的（照片格狀 VerticalGrid、Explore 的趨勢列表）照 X 原本的。「顯示新貼文」的合併只在首頁。
- 量到（每頁：位置 300、800 點進貼文再上一頁、再看、再上一頁）：個人頁、個人頁換分頁、搜尋熱門／最新、列表、書籤、新聞故事
  都回到原位（差 ≤2px）、沒有空白格；再看都是 +8～10 則。

## 「Commentary account」標籤被當成圖片（3.10.12，2026-12-25）
- 貼文頁的作者名字底下，評論／模仿帳號有一行「Commentary account」「Parody account」，前面的 13px 小圖示用 div[style*="padding-bottom: 100%"] 撐出來，
  scanArticle 把它當成還沒載入的圖片框，整行被模糊、加上橘線。現在寬度小於 48px 的框不算。
- 量到：標籤正常顯示，同一則的真正圖片照樣模糊（1 個）；個人頁 7 則貼文沒有露出任何圖片。
