# iOS 版（iPhone Safari 擴充功能）

同一份程式碼。`.github/workflows/ios.yml` 在 GitHub 的 macOS 機器上用 `safari-web-extension-converter`
把擴充功能包成 iOS app（自己的電腦不用裝 Xcode），編譯成沒有簽名的 `.ipa`，放到 Releases（`ios-版本-編號`）。
push 到 main 會自動重編；也可以在 Actions 分頁手動執行「iOS build」。

## 安裝（免費 Apple ID）

1. 照 SideStore 官網（sidestore.io）的步驟裝好 SideStore（第一次要用電腦配對一次）。
2. 手機 Safari 打開 Releases，下載最新的 `Doomnt-x.y.z.ipa`。
3. SideStore → My Apps →「+」→ 選剛下載的 `.ipa`。
4. 設定 → App → Safari → 延伸功能 → Doomn't：打開，「其他網站」或 youtube.com / instagram.com / x.com 設成「允許」。
5. 免費 Apple ID 簽的 app 7 天過期：SideStore 會在手機上自己續簽（打開 SideStore 按 Refresh 也可以）。
   過期了擴充功能會停用，重新續簽就好，設定和使用紀錄不會不見。

## 用電腦版網頁

內容腳本都是照電腦版網頁寫的（`docs/*-notes.md` 量的都是電腦版）。iPhone 預設開手機版：
YouTube 會轉到 `m.youtube.com`（Doomn't 不會在那裡執行），Instagram 和 X 的手機版畫面結構也不一樣。
所以三個網站都要開電腦版：設定 → App → Safari →「要求電腦版網站」→ 加入 youtube.com、instagram.com、x.com
（或在網站上按網址列的「大小」→「要求電腦版網站」）。

## 跟 Chrome 版不同的地方

- 工具列按鈕：在網址列的「大小」選單（或延伸功能圖示）裡，按下去一樣是 popup。
- 使用時間統計：iOS 的「視窗在前面」判斷跟電腦不同，數字可能跟 Chrome 版有落差。
