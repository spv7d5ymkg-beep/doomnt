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
    `position: absolute` + `transform: translateY(…)`。**DOM 順序就是畫面順序。**
  - 虛擬清單：捲動時離畫面遠的格子會被拿掉、再放回來。
- 上方「有新貼文」浮動提示：`[role="status"]` 裡的 `button`，內容有 `[data-testid="pillLabel"]`。

## 2. 貼文

- `article[data-testid="tweet"]`，在 `cellInnerDiv` 裡。
- 貼文自己的時間：`a[href*="/status/<id>"] > … > time`，在第一個 `[data-testid="User-Name"]` 裡。
- 引用的貼文：整塊是 `div[role="link"]`，裡面也有 `User-Name` 和 `time`，但它的 `time` **不在 `/status/` 連結裡**。
  所以只認「在 /status/ 連結裡、不在 div[role="link"] 裡」的 time。
- 轉推：`[data-testid="socialContext"]`，連結和 ID 是原貼文的（比較舊），所以 ID 大小不是時間順序。
- 推廣貼文：**沒有實際看到**。依印象它沒有 `<time>` 永久連結，所以拿不到 ID、不會被計算。
- 推薦追蹤：`[data-testid="UserCell"]`，沒有 article，不會被計算（這次也沒在時間軸裡看到）。

## 3. Doomn't 的做法（x/content.js）

- 計算「看到」：IntersectionObserver（多個 threshold），至少 50% 在畫面裡、或是佔了半個畫面以上（很長的貼文）、停留 1 秒。
  每次掃描時新的 article 才 observe，已經不在頁面上的 unobserve。
- 額度狀態 `chrome.storage.local.xBudget`，所有分頁共用；`localStorage.doomntXLockedUntil` 讓整頁載入時一開始就蓋住（不閃）。
- 封鎖：CSS 藏掉 `section > div`（整個時間軸容器，X 也就不會再載入），`#xc-block` 加在 section 最後面。
- 紅線：`[data-xc-line]::before`。紅線以下不能只藏格子（絕對定位，會留下一大片空白），改成把容器高度裁到紅線那一格
  （`[data-xc-cut]`，高度用 `--xc-cut`，`min-height: 0`、`overflow: hidden`）。捲到底時 X 只會多載入一兩格。
- 計數器、封鎖畫面、「你已經看完了」都是自己的元素；放進 X 的元件（section、cellInnerDiv）時只 append，不改 X 自己的子元素。
- 文字顏色：從 `<body>` 讀前景、背景色（X 的「顯示」設定有三種背景），寫到 `--xc-fg`、`--xc-bg`。

## 4. 自我檢查（common/health.js）

- `xTabs`：分頁列有兩個以上分頁、有一個是選取的。
- `xTimeline`：時間軸有貼文（「為你推薦」被封鎖時不檢查）。剛載入時偶爾會因為還在載入而失敗一次。
- `xPostId`：多數貼文讀得到自己的 ID。

## 5. 如果 X 改版，先檢查這些

- `[data-testid="primaryColumn"]`、`[role="tablist"]` / `[role="tab"]` / `aria-selected` 的順序
- `section` 底下的結構和 `[data-testid="cellInnerDiv"]` 的絕對定位（紅線的裁切靠 translateY）
- `article[data-testid="tweet"]`、時間連結 `/status/<id>`、引用貼文的 `div[role="link"]`
- `[data-testid="pillLabel"]`（新貼文提示）
