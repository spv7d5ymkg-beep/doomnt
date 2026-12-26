# Instagram 網頁版運作方式（Doomn't 開發筆記）

改 `instagram/content.js`、`instagram/style.css` 之前先讀這份。內容都是在真實網站上量出來的（2026-11），
Instagram 改版後可能失效；發現不一樣就更新這份文件。

## 1. 換頁（路由）

- Instagram 是單頁應用程式：站內換頁不重新載入，網址先變，舊的 `<main>` 會多留 0.3～1 秒，
  然後整個被**新的 `<main>` 元素**取代（不是重用）。標在舊 `<main>` 上的屬性會跟著消失。
- 自己觸發換頁：`history.pushState(null, "", path)` + `dispatchEvent(new PopStateEvent("popstate"))`。
  已確認可用：`/`、`/?variant=following`、`/p/ID/`、`/stories/帳號/`、`/explore/`、`/direct/inbox/`。
- **站內切換到 `/`（首頁）不可靠**：從 `/?variant=following` 用 pushState 回 `/`，Instagram 有時會顯示空的首頁
  （「Get fresh updates here when you follow accounts」+ 推薦帳號），沒有限時動態列也沒有貼文，而且同一份文件裡會一直這樣。
  所以「限時動態」按鈕用整頁載入；其他路徑回到首頁遇到這個狀態時由 `healEmptyHome()` 重新載入。
  切換到 `/?variant=following` 則每次都正常。
- **`/` → `/?variant=following` 時 `<main>` 是同一個元素**（不會換新的），舊的演算法動態會多留約 4 秒，
  期間往下捲還會繼續載入舊動態的貼文；之後裡面的動態容器才整個換成追蹤中動態。
  換的只有 `<article>` 本身，外層容器是沿用的（不能用容器分辨新舊）。
  切換時記下當下的貼文，其中還有任何一篇在頁面上就代表還沒換（`feedSwapping()`），這段期間不收也不捲。
- 換頁時 Instagram 會佔住主執行緒 0.3～1 秒（畫面凍結）。要讓使用者馬上看到反應，
  先改畫面，等瀏覽器畫完一格（`requestAnimationFrame` → `setTimeout 0`）再換網址。
- 換頁的資料來自 `/ajax/navigation/`，第一次 0.5～2 秒，同一頁第二次約 0.3 秒（有快取）。
- 整頁載入時，資料直接寫在 HTML 的 `<script type="application/json">` 裡
  （例如限時動態名單 `xdt_api__v1__feed__reels_tray.tray`）；站內換頁時沒有這些。
- `/stories/帳號/` 直接用網址載入會出現「以某某身分觀看？」；用 pushState 開則是單人播放器，看完自動關閉。
- `#splash-screen`：初始 HTML 裡的全螢幕載入畫面（z-index 100）。

- **分頁在背景時**（切到別的分頁）Chrome 暫停畫面更新、放慢計時器，Instagram 不會把捲到的內容畫出來。
  背景捲動讀到的資料是不完整的 → 掃描、載入都用 `whenVisible()` 等回到前景；等待上限的計時不算背景時間。

## 2. 首頁

- `<main>` 是直向 flex、`justify-content: center`（內容少會被推到中間）。
- 結構：`main > 列(flex) > [動態欄, 右側推薦欄]`；動態欄裡「限時動態列」和「貼文區塊」是兄弟。
- `?variant=following` = 追蹤中動態（照時間排）；沒有參數 = 演算法動態。
- 動態是虛擬清單：頁面上同時只有 3～8 個 `<article>`，其餘被移除、留空白佔位。
  往下捲才會載入下一批；每一批渲染會造成 100～280ms 的卡頓（Instagram 自己的成本，藏起來也一樣）。
  → 背景捲動越少越好（快取接上就停，見 `caughtUp`）。
- 限時動態列：橫向虛擬清單，頁面上只有畫面附近 11～17 個 `<li>`，靠 `scrollLeft` 換內容。
  剛載入時捲動區可能還沒有橫向溢出。外圈 `<canvas>` 彩色 = 沒看過、灰色 = 看過。
  被藏起來的元素 `innerText` 是空的，要用 `textContent`。

## 3. 貼文

- 貼文頁 `/p/ID/`：`main > div > [貼文卡片, 更多貼文…]`。卡片依比例有自己的 `max-width`，不要覆蓋。
  載入時卡片先是 32×32 的轉圈，之後才是完整內容。
- 「更多貼文」的資料和貼文一起回來，縮圖一建立就下載，擋不掉，只能藏。
- Instagram 的對話框（`[role="dialog"]`）：影片放在 4:5 的 padding-bottom 框裡。

## 4. 堆疊順序

- 很多外層區塊是 `z-index: 0`，會把裡面的 fixed 元素困住。要讓元素浮到我們的版面上，
  得把那些祖先改成 `z-index: auto`（`.igc-unstack`、`.igc-unstack-post`）。
- 我們的層級：格狀版面 1、載入動畫 3、訊息按鈕 5、貼文遮罩 19、貼文視窗 20、關閉鈕 21。
- 右下角的「訊息」浮動按鈕（2026-12-03 量到改版）：`position: fixed` 的 div（251×56）> div > `[role="button"]`（裡面有 svg）。
  以前按鈕就在 fixed 那層的正下方，markDm 只看上一層，改版後找不到、按鈕又露出來；現在往上找最多 5 層的第一個 fixed。
  旁邊的頭像（27×27 的 `[role="button"]`）也在同一個 fixed 裡。

## 5. 左側選單

- 收合 72px，滑鼠移上去展開（用行內 style 做動畫）。「首頁」是清單裡的 `a[href="/"]`
  （最上面的標誌也是 `a[href="/"]`，但不在清單裡）。

## 6. 寫程式時的規則（踩過的坑）

- `classList.add/toggle` 就算沒變也會產生屬性變動紀錄 → 一律用 `setClass()`。
- `check()` 每 250ms 和每次 DOM 變動都會跑：裡面的每個動作都要「沒變就不動」，不然會自己觸發自己。
- 量「有沒有露出來」要用 `checkVisibility({visibilityProperty: true, opacityProperty: true})`。
- 不要假設元素會被重用，也不要假設會被換掉：每次都重新找，並檢查 `isConnected`。
- 文字比對要同時有中文和英文（介面語言會變）；能用結構、位置、aria-label 就不要用文字。
- 測試一定要在真的 Instagram 上做；不要打開沒看過的限時動態（會留下觀看紀錄）。
- 各種操作的正常時間（超過就是有問題）：切換限時動態／貼文 0.3～1 秒；打開貼文 0.4～2 秒（先出現載入動畫）；
  關閉貼文馬上；閒置時 60fps、沒有長任務。

## 7. 自我檢查（common/health.js）

每個頁面穩定後（換頁 7 秒後、分頁在前景）會跑一組只看 DOM 的檢查，結果存在 `chrome.storage.local.health`，
彈出視窗顯示。新增或修改功能時，同時在 `CHECKS` 裡加一項對應的檢查（該有的元素在不在、該藏的有沒有露出來），
並在 `common/i18n.js` 加上它的名稱。驗證方式：到那一頁等 9 秒，看 `<html data-doomnt-health>`（空字串 = 全部通過，
列出的是沒過的檢查名稱）。三個網站共用這一份。

## 窄視窗的探索頁（2026-12-03）
- 使用者：探索頁把視窗拉窄，推薦格子跑出來。量到（視窗 714px）：窄版的搜尋列變成 `main > nav`，推薦格子是 `main > div`（裡面沒有搜尋框），
  寬版的規則 `main > div > div:nth-child(n + 2)` 抓不到。加上 `main > div:not(:has(input))`。
- 窄版的 main 是 `justify-content: center`，只剩搜尋列時跑到畫面中間：探索頁改成 flex-start。
- 點了搜尋框網址變成 `/explore/search/`，推薦格子照樣在：igc-explore 也包含這個網址。
- 窄版的搜尋結果在 nav 裡、搜尋框那一格的下一格（overflow: auto），外層固定 68px 高，結果只露出 16px（推薦格子藏起來之前也是）：
  撐成 `calc(100vh - 140px)`。
- 同一個窄視窗量 YouTube（595px）：首頁、搜尋結果、播放頁（推薦移到影片下面，照樣藏著，捲到底只有留言）都正常；
  X（670px）：首頁、Explore 正常。這個分頁的視窗用 resize_window 調不了大小，沒量到寬版。

## 格狀版面的快取分帳號（2.74.2，2026-12-05）

- 使用者回報：同時登入兩個 Instagram 帳號時，「貼文」格狀版面的貼文會混在一起（兩邊追蹤的人沒有重疊）。
- 原因：快取（igGridCache2）只有一份，切換帳號後整頁重新載入，先把另一個帳號存的貼文放進來，新載入的再接上去。
- 改成 igGridCache3 = { 帳號 ID: { at, posts } }，帳號 ID 讀 cookie 的 ds_user_id（不是 HttpOnly，2026-12-05 確認讀得到），最多存 5 個帳號。
  頁面開著時換了帳號（記憶體裡的是原本帳號的貼文）就不存。舊的 igGridCache2 丟掉，第一次打開會從頭載入。

## 2026-12-08 全面檢查（使用者說 Instagram 改版了）

- 都正常：首頁限時動態（換行排列、看過的變淡排後面，整頁載入約 4.5 秒，第一次沒快取時 10 秒以上）、點頭像只播那個人的（用看過的測）、
  「貼文」格狀版面（切換 0.4 秒、滑過去有帳號／讚數／留言數、點了用浮動視窗開）、貼文頁下方「更多貼文」藏起來、探索頁只剩搜尋、
  /reels/ 導回首頁、訊息按鈕藏起來、自我檢查（data-doomnt-health）全部通過。
- 改版的地方：個人頁格子的連結變成 `/帳號/p/ID/`、`/帳號/reel/ID/`（以前是 `/p/ID/`）。POST_PAGE_RE、hideMorePosts 本來就認得帳號在前面的格式，不用改；
  點下去對話框的網址還是 `/p/ID/`。
- 壞掉的：從個人頁開貼文時左右的「上一篇／下一篇」箭頭。箭頭的 svg 裡多了 `<title>Next</title>`／`<title>Go back</title>`，按鈕的 textContent 不是空的，
  hidePostNav 用「沒有文字」認箭頭就認不出來。改用 innerText（看得到的按鈕的 innerText 不含 svg 的 <title>，在「More options」按鈕上確認過）。
  這個視窗 1025px 寬，Instagram 自己不顯示這兩個箭頭（外層 display: none），resize_window 調不了大小，所以寬視窗的實際效果沒量到。

## Following 的格子重排（3.9.2，2026-12-11）

- 快取的格子先顯示，動態載入後新貼文插到最前面，整頁往後挪兩次（約 3 秒、5 秒後）。
  現在：等動態接上快取才顯示（最多 4 秒）；顯示後這一頁不再插新貼文（pageItems、frozen），離開再回來或換頁才更新。

## 灰階晚一步才生效（3.9.4，2026-12-11）

- 內容圖要等 load 事件才標 data-doomnt-gray，所以先彩色一下。改成 gray.css 照網址判斷：路徑裡 -15/ 是內容圖、-19/ 是頭像、
  s150x150 是精選動態封面。每格量過（個人頁、貼文、探索）：沒有一格是彩色的。限時動態沒開來測。

## 第二輪視覺檢查（2026-12-12）
- /reels/ 導回首頁；/reel/ID/ 改成 /p/ID/，灰階有套到。
- Following：重新整理後空白約 4 秒（FRESH_WAIT_MAX），出現後逐格記錄沒有一格移動。沒辦法確定當時有沒有新貼文，重排的修正還不算真的驗過。
- 沒測到：深色（跟著系統設定）、私訊、限時動態（不開真的）。

## 限時動態 → 貼文時露出頁尾（3.10.14，2026-12-26）
- 使用者回報「限時動態切到貼文時，Instagram 原本的版面又閃出來」。量法：每一格記錄側邊欄右邊所有看得到的 span/img/a/canvas/video
  （排除 #igc-* 和 nav）。慢慢點（限時動態載好後才點）量不到；**整頁載入後很快就點「貼文」**才出現：
  頁尾連結（Meta、About、Blog… 34 個，`footer[role="contentinfo"]`）露在載入動畫下面 1～3 秒。
  原因：html.igc-grid 只藏 main，main 這時還很矮，頁尾就排進畫面裡。
- 現在 html.igc-grid 也藏頁尾。量到：同樣的操作從頭到尾 0 個露出。
- 還看到：限時動態頁剛載入的 0.4 秒「訊息」浮動按鈕會先出現一下（[data-igc-dm] 還沒標上），沒有處理。

## 離開限時動態時露出原本的一列限時動態（3.10.15，2026-12-26）
- 使用者回報限時動態 → 訊息又閃出原本的版面。我這裡的換頁很快、舊的 <main> 幾乎馬上被換掉，所以量不到；
  模擬「舊 main 還在、igc-stories-only 已經拿掉」（在首頁直接拿掉 class 量一格）：原本那一列限時動態（12 個頭像）和一則動態貼文立刻露出來。
  藏那一列的規則只在 igc-stories-only 底下，離開首頁時 class 先拿掉、舊 main 還要 0.3～1 秒才換掉（電腦慢、網路慢時更久）。
- 現在 `html:not(.igc-stories-only) main:has([data-igc-tray])` 整個藏起來（限時動態列只會在首頁的 main 裡）。
  同樣的模擬：0 個露出。實際換頁（→ 訊息、→ 個人頁、→ 貼文、上一頁回來）都沒有露出原本的限時動態列或貼文。
