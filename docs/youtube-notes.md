# YouTube 網頁版運作方式（Doomn't 開發筆記）

改 `youtube/content.js`、`youtube/style.css` 之前先讀這份。內容是在真實網站上量出來的（2026-11）。

## 1. 換頁

- 單頁應用程式。每種頁面是 `ytd-page-manager` 底下的一個元件（`ytd-browse`、`ytd-search`、`ytd-watch-flexy`…），
  換頁時舊的加上 `hidden`、不會移除，之後回來會重用。所以查詢要限定在 `ytd-page-manager > :not([hidden])` 裡。
- `ytd-browse[page-subtype]`：`home`、`subscriptions`、`channels`、`history`…
- 換頁事件：`yt-navigate-finish`（另外仍用 250ms 輪詢和 MutationObserver 補漏）。
- 頁面不允許 `eval`（Trusted Types），測試腳本不能用字串組程式。

## 2. 播放頁

- **整頁載入時先出現簡化版面** `#player.skeleton.flexy > #player-wrap > #player-api > #movie_player`，
  影片已經在裡面播放；幾秒後 `ytd-watch-flexy` 才建立，播放器被搬進去。兩者尺寸不同就會跳一下
  → 簡化版面要和正式版面用同一套尺寸。簡化版面沒有捲軸（寬度差 12px）→ `scrollbar-gutter: stable`。
- 影片畫面（`video.html5-main-video`）的寬高、位置是 YouTube 用 JS 寫在 style 上的，版面變了常慢 1～2 秒才重算。
  `.html5-video-container` 本身高度是 0。→ 用 CSS 讓容器和影片都填滿播放器，比例交給 `object-fit: contain`。
- `ytd-watch-flexy` 的屬性決定版面：`is-two-columns_`（寬度 ≥ 約 1000px）、`theater`、`fullscreen`、
  `live-chat-present-and-expanded`（直播；舊名 `live-chat-present`）。屬性名稱會改，改了規則就失效。
- 主持人關掉聊天室的直播（「Chat is disabled for this live stream.」）：`ytd-live-chat-frame` 還在，但帶 `collapsed`、`hide-chat-frame`，
  YouTube 自己 `display: none`（2026-12-10 量）。自我檢查的 ytLiveChat 曾因此誤報（2.80.2 修）。
- 直播是否有聊天室要等正式版面載入後才知道（簡化版面階段分不出來）。
- 迷你播放器：`#movie_player` 被搬到右下角（400×225），同一個元素。

## 3. 清單

- 新版影片項目是 `yt-lockup-view-model`（class 都是 `ytXxxViewModel…`），舊版是 `ytd-video-renderer`（搜尋）、
  `ytd-playlist-video-renderer`、`ytd-grid-video-renderer`。兩種要同時支援。
- 頭像 `.ytLockupMetadataViewModelAvatar` 預設 `display: none`，藏著時圖片不會載入。
- 搜尋結果（2026-11 起）也改成 `yt-lockup-view-model`，直接放在 `ytd-item-section-renderer #contents` 底下，
  文字列的順序和訂閱內容不同：①頻道（`yt-avatar-stack-view-model`，自帶頭像）・觀看次數・時間 ②空白
  ③影片說明 ④章節／AI 摘要框（`lockup-attachments-view-model > yt-expandable-metadata-view-model`，有展開按鈕）
  ⑤「4K」「字幕」標籤。所以「最後一列」不是觀看次數那列（要找有分隔符號的列），
  「第一個文字欄位」也不是頻道名稱。字級寫在各文字欄位上，整列本身是 10px。
  Shorts 區塊是 `grid-shelf-view-model`（已經被藏）。
- 訂閱內容：`ytd-rich-grid-renderer > #contents` 底下是 `ytd-rich-item-renderer`（影片）、
  `ytd-rich-section-renderer`（區塊）、`ytd-continuation-item-renderer`（載入更多；藏起來就不會再載入）。
- 觀看紀錄一頁可能有 150～200 支影片：每次檢查都會掃過全部，任何「每支影片寫一次」的動作都很貴。

## 4. 頂端列

- `#masthead-container` 是 fixed（z-index 2020）；`ytd-masthead #background` 原本是半透明加 `backdrop-filter: blur`，
  捲得快時模糊跟不上。有些頁面另有 `#frosted-glass`。
- 顏色變數：深色模式下 `--yt-sys-color-baseline--base-background`（#0f0f0f）；`--yt-spec-base-background` 不存在。
  深色模式看 `html[dark]`。

## 5. 寫程式時的規則（踩過的坑）

- `check()` 每 250ms 和每次 DOM 變動都會跑。裡面**任何寫入都要先比較**：
  `classList.toggle`、`dataset.x = …`、`el.hidden = …`、`setAttribute` 就算值一樣也會產生屬性變動。
  曾經因為每次都寫 `data-ytc-duration`，觀看紀錄頁閒置時 4 秒內 9000 次變動、只剩 11fps。
- CSS 變數不存在時會用後備值：用之前先在頁面上確認它真的有值（深色模式曾因此變成白色頂端列）。
- `height: 100%` 需要上層有明確高度（曾因此讓影片高度變成 0）。
- 改播放器相關規則後要測：一般、劇院、迷你播放器、直式影片、播放清單、直播、整頁載入與站內點進來。

## 全螢幕往下滑（2026-12-03 量的）

- 全螢幕時播放器有 `ytp-fullscreen`、`ytp-fullscreen-grid-peeking`（`--ytp-grid-peek-height: 0px`）。在播放器上滾動會加上 `ytp-grid-scrolling`，
  `--ytp-grid-scroll-percentage` 從 0 往上加，`.ytp-chrome-bottom` 的 `bottom` 跟著它算，控制列往上移（590 → 525…，視窗高 649），
  捲到底變成 `ytp-fullscreen-grid-active`，這時沒在捲的話控制列是 `display: none`。推薦格 `.ytp-fullscreen-grid` 早就藏了，只剩控制列被推走。
- 是滾輪（wheel）事件帶動的：在 window 的捕獲階段 preventDefault + stopImmediatePropagation（只在 `#movie_player.ytp-fullscreen` 裡），
  class、變數都不會變，控制列不動。
- 測試：擴充功能的瀏覽器工具在真的全螢幕下不能用（截圖、執行 JS 都失敗），改成在頁面裡把 `document.fullscreenElement` 和
  `Element.prototype.requestFullscreen` 換成假的，再按播放器的全螢幕按鈕：YouTube 照樣進入全螢幕版面。測完重新載入頁面。


## 訂閱內容：分頁按鈕比影片先出來（2.74.4，2026-12-05）

- 使用者回報：分頁按鈕比影片清單先出現。
- 量到（從「媒體庫」站內點到訂閱內容，每一格記錄）：0 支影片時分頁按鈕就出現了，約 1.8 秒後影片才出來。
  原因是「沒有『載入更多』＝到底」：清單還是空的時候也沒有「載入更多」，被當成最後一頁。改成至少有一支影片才算到底。
- 同時發現：站內換頁時 YouTube 先畫影片、網址晚一點才改成 /feed/subscriptions，分頁只在網址對的時候跑。
  改成不看網址，訂閱內容的清單在頁面上就分頁。在畫面畫出來之後量（rAF 裡再 setTimeout 0），影片和分頁按鈕同一格出現，沒有 100 支沒分頁的畫面。

## 「通知我」讓清單跳 28px（3.9.2，2026-12-11）

- 首播影片的按鈕晚 0.12 秒才搬到文字列 → moveActions 在 MutationObserver 裡馬上搬；按鈕比文字高 4px，用負的 margin 補。

## 第二輪視覺檢查（3.10.5，2026-12-12）
- 播放頁的播放清單面板：長度顯示成「3:553:55」。YouTube 的長度標籤裡寫了兩次（看得到的和給螢幕閱讀器的連在一起，沒有換行），
  listify 整段照抄 → 只取開頭的第一個時間。訂閱內容、搜尋結果也確認過。
- 播放清單頁、播放清單的播放頁、直播（有聊天室）版面正常；直播也套到灰階。
- 沒測到：全螢幕（自動化點全螢幕鍵會被瀏覽器擋，只出現提示）、深色（要改 YouTube 的外觀設定）。

## 頭像有時晚出現（3.10.6，2026-12-17）
- 使用者回報頭像「有時有、有時沒有」。站內換到訂閱內容、你、頻道頁時，影片列先出現，頭像 0.3～0.5 秒後才搬到頻道名稱前面
  （listify 限流成 150ms 一次，頁面忙時更久），出現時還把文字往右推。
- moveAvatars 拆出來，在 MutationObserver 裡馬上搬還沒搬的（:not(.ytc-avatar)）。量到：換頁後頭像的位置第一格就在。
- 剩下的：圖片網址是 YouTube 自己捲到才填（lazy load），換頁後 0.15～0.35 秒是空的圓。訂閱內容三頁慢慢捲過，沒有一個一直不出現。

## 個人中心的「媒體庫」不見了（3.10.9，2026-12-18）
- /feed/you 的播放清單區塊現在是 grid-shelf-view-model（標題＋篩選鈕＋三欄），和 Shorts 區塊同一種元件，被藏 Shorts 的規則一起藏掉。
- 個人中心的 grid-shelf-view-model 不藏，除非裡面有 ytm-shorts-lockup-view-model。搜尋「cats」量過：Shorts 元件 45 個，看得到 0 個。
- 這一區的影片數 YouTube 沒給（縮圖標籤只有圖示），所以不會顯示「N 部影片」；/feed/playlists 有。

## 頭像整頁不見：不再搬元素（3.10.10，2026-12-19）
- 重現：在訂閱內容 → 首頁（或「你」）→ 再點訂閱內容，15 支影片的頭像全部不見，重新整理才回來。
- 原因：YouTube 更新清單時重複使用同一列，重畫頻道名稱的文字，把 content.js 搬進去的頭像一起刪掉，也不會再生一個。
  3.10.6 的 moveAvatars 沒解決這個，已拿掉。
- 現在頭像留在原位，用 CSS 格線（`.ytLockupMetadataViewModelHost` display: grid、文字容器 display: contents）排到頻道名稱前面。
  頻道頁（第一個欄位是觀看次數，有 aria-label）、搜尋結果（自帶頭像）、播放清單（疊圖）不放。
- 量到：同樣的來回、往後翻頁、捲到底，頭像都在；和頻道名稱的垂直中心差 0px。

## YouTube 改版：影片外框變成橫排 flex（3.10.11，2026-12-20）
- `ytd-rich-item-renderer`（class 現在是 ytdRichItemRendererHost，裡面沒有 #content，直接是 yt-lockup-view-model）變成 display: flex、row，
  用 ::before 畫的「更早」跑到標題左邊。`.ytc-first-earlier` 加 flex-direction: column。往後在這個元素上用 ::before/::after 要記得它是 flex。
- 頻道首頁「為你推薦」多出沒有名稱的頭像（3.10.10 造成）：觀看次數前面有藏著的小圖示，:first-child 認不到；改成「第一個文字欄位有 aria-label」。
- 合作影片的兩段名稱黏在一起（「Marques Brownleeand The Studio」）：中間補 4px。
- 看過正常：訂閱內容（第 1、2 頁）、首頁、個人中心、觀看記錄、頻道首頁／影片／播放清單、搜尋、播放頁。

## 側邊欄改版：整個併成一個區塊（3.10.13，2026-12-25）
- 展開的側邊欄現在只有一個 ytd-guide-section-renderer：首頁、Shorts、你（觀看記錄、播放清單、稍後觀看）、訂閱的頻道、
  「⋯ 更多」（Premium、Music、Kids、Labs，加上電影、音樂、直播、排行榜 /feed/charts、遊戲、Podcast、Playables、會員）。
  舊的做法「區塊裡有探索連結就整區藏」把整個側邊欄藏光，只剩 Terms／Privacy。
- 現在：區塊裡全是探索連結才整區藏，不然只藏探索的那幾項（ytd-guide-entry-renderer）。
- 縮小版側邊欄（左邊那一排圖示，YouTube 拿掉了文字）多了「⋯ 更多」，點了是 ytd-popup-container 裡的 yt-list-item-view-model 選單：
  探索項目用 CSS 藏。
