(function () {
  const { t } = doomntI18n; // 介面語言（common/i18n.js）
  // 只在文字不同時才改：每次都改會觸發 MutationObserver，又跑一次檢查
  const setText = (el, s) => {
    if (el.textContent !== s) el.textContent = s;
  };

  // 只在真的有變時才改 class：classList.toggle 就算沒變也會產生一筆屬性變動
  const setClass = (el, name, on) => {
    if (el.classList.contains(name) !== on) el.classList.toggle(name, on);
  };

  // ---------- 首頁空白處的圖片：每次載入頁面隨機一張 ----------
  // style.css 用 --ytc-home-img 當首頁的背景圖；英文介面用 images/en/ 裡的英文版
  const POSTERS = ["poster-1.png", "poster-2.png", "poster-3.png", "poster-4.png", "poster-5.png", "poster-6.png", "poster-7.png", "poster-8.png"];
  const poster = POSTERS[Math.floor(Math.random() * POSTERS.length)];
  function setPoster() {
    const dir = doomntI18n.lang === "en" ? "images/en/" : "images/";
    document.documentElement.style.setProperty("--ytc-home-img", 'url("' + chrome.runtime.getURL(dir + poster) + '")');
  }
  setPoster();
  doomntI18n.onChange(() => {
    setPoster();
    paginateSubscriptions(); // 分頁按鈕的文字
  });

  // ---------- 路徑規則 ----------
  const SHORTS_RE = /^\/shorts\/([\w-]+)/; // /shorts/影片ID → 改開一般播放頁
  const CHANNEL_SHORTS_RE = /^(\/(?:@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+))\/shorts\/?$/; // 頻道 Shorts 分頁
  const BLOCK_RE = /^\/(feed\/(trending|explore)|gaming)(\/|$)/; // 探索類頁面

  function redirectTarget(p) {
    let m = p.match(SHORTS_RE);
    if (m) return "/watch?v=" + m[1];
    m = p.match(CHANNEL_SHORTS_RE);
    if (m) return m[1];
    if (BLOCK_RE.test(p)) return "/";
    return null;
  }

  // ---------- 點擊 Shorts 連結：直接改開一般播放頁，避免先載入 Shorts 播放器 ----------
  window.addEventListener(
    "click",
    (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest && e.target.closest("a[href]");
      if (!a) return;
      let url;
      try {
        url = new URL(a.href, location.href);
      } catch {
        return;
      }
      if (url.hostname !== location.hostname) return;
      const t = redirectTarget(url.pathname);
      if (!t) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      location.assign(t);
    },
    true
  );

  // ---------- 側邊欄探索區（用 JS 判斷，不只靠 CSS :has） ----------
  // 首次載入時 Chrome 不一定會重新套用 :has()，所以每次檢查都直接標記
  const EXPLORE_PATH_RE = /^\/(feed\/(trending|explore|storefront|courses_destination)|gaming|podcasts|channel\/(UC-9-kyTW8ZkZNDHQJ6FgpwQ|UC4R8DWoMoI7CAwX8_LjQHig|UCYfdidRxbB8Qhf0Nx7ioOYw|UCEgdi0XIXXZ-qJOFPf4JSKw))(\/|$)/;
  const EXPLORE_TITLE_RE = /^(探索|Explore)$/;

  function isExploreSection(sec) {
    const title = sec.querySelector("#guide-section-title");
    if (title && EXPLORE_TITLE_RE.test(title.textContent.trim())) return true;
    for (const a of sec.querySelectorAll("a[href]")) {
      if (a.hostname === location.hostname && EXPLORE_PATH_RE.test(a.pathname)) return true;
    }
    return false;
  }

  function hideGuideExplore() {
    for (const sec of document.querySelectorAll("ytd-guide-section-renderer")) {
      setClass(sec, "ytc-hidden", isExploreSection(sec));
    }
  }

  // ---------- 關閉自動播放 ----------
  let lastAutoplayClick = 0;
  function disableAutoplay() {
    const btn = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
    if (!btn) return;
    const now = Date.now();
    if (now - lastAutoplayClick < 2000) return; // 避免狀態還沒更新就連點兩次又打開
    lastAutoplayClick = now;
    (btn.closest("button") || btn).click();
  }

  // ---------- 全螢幕時滾輪不動 ----------
  // 全螢幕在播放器上滾動，YouTube 會把底部控制列往上推，露出下面的推薦格（.ytp-fullscreen-grid，style.css 已經藏起來），
  // 只剩控制列被推走、空出一塊（播放器加上 ytp-grid-scrolling，--ytp-grid-scroll-percentage 跟著變；2026-12-03 量到）。
  // 是滾輪事件帶動的：在它到 YouTube 之前擋掉就不會動
  window.addEventListener(
    "wheel",
    (e) => {
      const player = e.target.closest && e.target.closest("#movie_player");
      if (!player || !player.classList.contains("ytp-fullscreen")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true, passive: false },
  );

  // ---------- 播放頁：留言卡在上一支影片時自動修正 ----------
  // 換影片後，YouTube 偶爾沒有重新抓留言，留言區還是上一支影片的。
  // 每則留言的時間連結都帶著所屬影片的 ID（?v=…&lc=…），用它判斷留言是不是這支影片的：
  // - 全部屬於別支影片：先藏起來（換影片的那一瞬間也會這樣，藏起來剛好不會看到舊留言）
  // - 連續 3 秒都還是這樣：自動重新整理頁面，影片從目前的秒數接著播
  // 同一支影片 1 分鐘內最多自動重新整理一次，避免一直重新整理。
  // 有時舊留言身上的影片 ID 會被換成新影片的，只有文字還是舊的，所以也比對留言文字：
  // 每次確認留言正確時記下前 5 則的文字；換到別支影片後，顯示的留言和上一支記下的
  // 重複（至少 2 則；只有 1 則留言時就比那 1 則），也當成卡住。
  const STALE_RELOAD_KEY = "ytc-stale-comments-reload";
  let staleSince = 0;
  let lastComments = null; // { vid, texts }：上一次確認正確的留言
  function checkStaleComments() {
    const vid = new URLSearchParams(location.search).get("v");
    const comments = document.querySelector("ytd-comments#comments");
    if (!vid || !comments) return;
    const ids = new Set();
    for (const a of comments.querySelectorAll('ytd-comment-thread-renderer a[href*="lc="]')) {
      try {
        const v = new URL(a.href, location.href).searchParams.get("v");
        if (v) ids.add(v);
      } catch {}
    }
    const texts = [...comments.querySelectorAll("ytd-comment-thread-renderer #content-text")]
      .slice(0, 5)
      .map((e) => e.textContent.trim())
      .filter(Boolean);
    let textStale = false;
    if (lastComments && lastComments.vid !== vid && texts.length) {
      const repeated = texts.filter((t) => lastComments.texts.includes(t)).length;
      textStale = repeated >= Math.min(2, texts.length);
    }
    const stale = (ids.size > 0 && !ids.has(vid)) || textStale;
    setClass(comments, "ytc-stale-comments", stale);
    if (!stale) {
      staleSince = 0;
      if (texts.length) lastComments = { vid, texts };
      return;
    }
    if (!staleSince) staleSince = Date.now();
    if (Date.now() - staleSince < 3000) return;
    try {
      const last = JSON.parse(sessionStorage.getItem(STALE_RELOAD_KEY) || "null");
      if (last && last.vid === vid && Date.now() - last.at < 60000) return;
      sessionStorage.setItem(STALE_RELOAD_KEY, JSON.stringify({ vid, at: Date.now() }));
    } catch {}
    const video = document.querySelector("video");
    const url = new URL(location.href);
    if (video && video.currentTime > 1) url.searchParams.set("t", Math.floor(video.currentTime) + "s");
    redirecting = true;
    location.replace(url.href);
  }

  // ---------- 訂閱內容：分頁，每頁 15 支影片 ----------
  // 訂閱內容的影片都排在同一個格狀清單裡，YouTube 不會移除捲過去的影片，
  // 所以直接依清單順序分頁：不在這一頁的影片用 display: none 藏起來。
  // 這一頁滿 15 支後，藏起清單最後的「載入更多」，YouTube 就不會再往下載入，
  // 頁面自然停在分頁按鈕。分組標題（「最新」）和「最相關」區塊只在第 1 頁顯示。
  // Shorts 已被 style.css 藏起來，不算在內。從影片頁返回時留在原本的頁數，重新整理回到第 1 頁。
  const SUBS_PAGE_SIZE = 15;
  let subsPage = 0;

  // 點「訂閱內容」連結（側邊欄等）：回到第 1 頁。瀏覽器的上一頁不經過這裡，會留在原本的頁數。
  window.addEventListener(
    "click",
    (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest && e.target.closest("a[href]");
      if (!a || a.closest("#ytc-pager")) return;
      let url;
      try {
        url = new URL(a.href, location.href);
      } catch {
        return;
      }
      if (url.hostname !== location.hostname || url.pathname !== "/feed/subscriptions") return;
      subsPage = 0;
      // 已經在訂閱內容頁時 YouTube 不一定會換頁，直接重新分頁、捲回頂端
      if (location.pathname === "/feed/subscriptions") {
        paginateSubscriptions();
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    },
    true
  );

  function isShortsItem(item) {
    return !!item.querySelector('a[href^="/shorts/"]');
  }

  // 上傳時間只有「3 小時前」這種相對時間：換算成大約的上傳時刻，判斷是不是今天（今天 00:00 以後）。
  // 認不出來的（即將直播、直播中）回傳 null，不影響分隔線。
  const AGO_UNITS = {
    秒: 1e3, 分鐘: 6e4, 小時: 36e5, 天: 864e5, 週: 6048e5, 個月: 2592e6, 年: 31536e6,
    second: 1e3, minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6, year: 31536e6,
    // 英文介面有時用縮寫（「1h ago」「3d ago」「2mo ago」）
    s: 1e3, sec: 1e3, m: 6e4, min: 6e4, h: 36e5, hr: 36e5, d: 864e5, w: 6048e5, wk: 6048e5, mo: 2592e6, y: 31536e6, yr: 31536e6,
  };
  // 前面可能有「已串流」「直播時間：」「Streamed」等字；單位後面可能有複數的 s（hours、hrs）
  const AGO_RE =
    /^\D{0,12}?(\d+)\s*(秒|分鐘|小時|天|週|個月|年|second|minute|hour|day|week|month|year|sec|min|hr|wk|mo|yr|s|m|h|d|w|y)s?\s*(?:前|ago)$/i;

  function uploadedToday(item) {
    for (const span of item.querySelectorAll("span")) {
      if (span.children.length) continue;
      const text = span.textContent.trim();
      const m = AGO_RE.exec(text);
      if (!m) continue;
      // 這段文字是 YouTube 產生畫面當下的相對時間，之後不會更新（分頁開著跨過午夜、或回到快取的訂閱頁時），
      // 所以從第一次看到這段文字的時刻往回算，不是從現在
      if (item.dataset.ytcAgo !== text) {
        item.dataset.ytcAgo = text;
        item.dataset.ytcAgoSeen = Date.now();
      }
      // 「2 小時前」是 2～3 小時之間（YouTube 無條件捨去），取中間值
      const unit = AGO_UNITS[m[2].toLowerCase()];
      const uploaded = Number(item.dataset.ytcAgoSeen) - (Number(m[1]) + 0.5) * unit;
      return uploaded >= new Date().setHours(0, 0, 0, 0);
    }
    return null;
  }

  // 訂閱內容大致照時間排，但直播、首播有時會排在比較前面。
  // 找一個位置，讓線上「更早」的影片加上線下「今天」的影片最少（排錯的幾支不會把線拉走）。
  function splitTodayEarlier(items) {
    const flags = items.map(uploadedToday);
    let after = flags.filter((f) => f === true).length; // 線下（含這一支以後）今天的影片數
    let before = 0; // 線上「更早」的影片數
    let best = null;
    let bestErr = Infinity;
    let seenToday = false;
    for (let i = 0; i < items.length; i++) {
      if (seenToday && flags[i] === false && before + after < bestErr) {
        bestErr = before + after;
        best = i;
      }
      if (flags[i] === true) {
        seenToday = true;
        after--;
      } else if (flags[i] === false) {
        before++;
      }
    }
    return best === null ? [null, null] : [items[best - 1], items[best]];
  }

  function paginateSubscriptions() {
    const browse = document.querySelector('ytd-browse[page-subtype="subscriptions"]');
    const contents = browse && browse.querySelector("ytd-rich-grid-renderer > #contents");
    if (!contents) return;
    const start = subsPage * SUBS_PAGE_SIZE;
    const end = start + SUBS_PAGE_SIZE;
    let rank = 0;
    const videos = [];
    for (const el of contents.children) {
      const tag = el.tagName;
      if (tag === "YTD-RICH-ITEM-RENDERER") {
        if (isShortsItem(el)) continue;
        setClass(el, "ytc-off-page", rank < start || rank >= end);
        rank++;
        videos.push(el);
      } else if (tag === "YTD-RICH-SECTION-RENDERER") {
        setClass(el, "ytc-off-page", subsPage > 0);
      }
    }
    // 今天和更早的影片之間畫一條紅線：標在線下第一支影片上，線上那支影片拿掉底線
    const [lastToday, firstEarlier] = splitTodayEarlier(videos);
    // 兩個標記分開更新：載入更多影片後線可能往下移一支，原本線下的那支變成線上那支，
    // 它舊的「線下」標記一定要拿掉，否則會出現兩條紅線
    for (const el of contents.querySelectorAll(":scope > .ytc-last-today, :scope > .ytc-first-earlier")) {
      if (el !== lastToday) setClass(el, "ytc-last-today", false);
      if (el !== firstEarlier) setClass(el, "ytc-first-earlier", false);
    }
    if (firstEarlier) {
      setClass(lastToday, "ytc-last-today", true);
      setClass(firstEarlier, "ytc-first-earlier", true);
    }
    const pageFull = rank >= end;
    // 這一頁滿了就藏起「載入更多」，還沒滿就讓它出現、繼續載入
    const more = contents.querySelector(":scope > ytd-continuation-item-renderer");
    if (more) setClass(more, "ytc-off-page", pageFull);

    let pager = browse.querySelector("#ytc-pager");
    if (!pager) {
      pager = document.createElement("nav");
      pager.id = "ytc-pager";
      pager.innerHTML =
        '<button type="button" data-go="0"></button><button type="button" data-go="-1"></button><span></span><button type="button" data-go="1"></button>';
      pager.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-go]");
        if (!btn || btn.disabled) return;
        // 下一頁要等 5 秒（common/nextwait.js）；上一頁馬上換
        if (Number(btn.dataset.go) > 0) {
          const tag = subsTag();
          doomntNextWait.toggle(tag, paginateSubscriptions, () => {
            if (subsTag() !== tag) return; // 換了地方或頁
            subsPage++;
            paginateSubscriptions();
            window.scrollTo({ top: 0, behavior: "instant" });
          });
          return;
        }
        doomntNextWait.cancel();
        // 第一頁（data-go="0"）馬上跳回去；上一頁往前一頁
        subsPage = btn.dataset.go === "0" ? 0 : Math.max(0, subsPage - 1);
        paginateSubscriptions();
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    }
    if (contents.nextElementSibling !== pager) contents.after(pager);
    // 沒有「載入更多」了：訂閱內容已經到底。一支影片都還沒有的時候是還沒載入，不是到底
    // （之前這時會先顯示分頁按鈕約 1.8 秒，影片才出來，2026-12-05 使用者回報）
    const lastPage = !more && rank > 0 && rank <= end;
    // 屬性都是「有變才寫」：這個函式每次檢查都會跑
    const setProp = (el, k, v) => {
      if (el[k] !== v) el[k] = v;
    };
    // 這一頁還在載入時先不顯示；影片的格子有了但還是空的（從別頁點進訂閱內容，高度 0）也一樣
    const drawn = !!videos[start] && videos[start].offsetHeight > 0;
    setProp(pager, "hidden", !drawn || (!pageFull && !lastPage));
    const [first, prev, label, next] = pager.children;
    setProp(first, "disabled", subsPage === 0);
    setText(first, t("first"));
    setProp(prev, "disabled", subsPage === 0);
    setText(prev, t("prev"));
    setText(label, t("page", { n: subsPage + 1 }));
    setProp(next, "disabled", !pageFull || lastPage);
    doomntNextWait.label(next, subsTag(), lastPage ? t("noMoreVideos") : t("next"));
  }
  const subsTag = () => location.pathname + "|" + subsPage;

  // ---------- 清單模式：影片長度與觀看次數（style.css 藏起了全站的縮圖） ----------
  // 影片長度（播放清單則是影片數）只印在縮圖上，所以複製到每支影片文字列的最後。
  // 觀看次數原本靠旁邊的小圖示辨認，縮圖拿掉後只剩一個數字，所以在數字後面補上「次觀看」。
  const LIST_ITEMS =
    "yt-lockup-view-model, ytd-video-renderer, ytd-playlist-video-renderer, ytd-playlist-panel-video-renderer";
  const VIEWS_RE = /^[\d.,]+\s*[萬億KMB]?$/i;

  function metaRow(item) {
    switch (item.tagName) {
      case "YTD-VIDEO-RENDERER":
        return item.querySelector("#metadata-line");
      case "YTD-PLAYLIST-VIDEO-RENDERER":
      case "YTD-PLAYLIST-PANEL-VIDEO-RENDERER":
        return item.querySelector("#byline-container");
    }
    // 跳過「查看完整播放清單」連結和「字幕」「4K」等標籤那幾列，放在觀看次數那一列
    const rows = [...item.querySelectorAll(".ytContentMetadataViewModelMetadataRow")].filter(
      (r) => !r.querySelector('a[href^="/playlist"], .ytContentMetadataViewModelBadge')
    );
    // 搜尋結果的觀看次數那一列後面還有影片說明、章節兩列：找最後一個有分隔符號（「・」）的列
    const withDelim = rows.filter((r) => r.querySelector(":scope > .ytContentMetadataViewModelDelimiter"));
    if (withDelim.length) return withDelim[withDelim.length - 1];
    return rows[rows.length - 1];
  }

  function viewsSuffix(el) {
    // 文字本身已經寫了（直播的「44 人正在觀看」）就不用再加
    if (/觀看|\bviews?\b|\bwatching\b/i.test(el.textContent)) return "";
    const label = el.getAttribute("aria-label") || "";
    if (/觀看/.test(label)) return " 次觀看";
    // 要有數字，免得「PewView」這種頻道名稱也被當成觀看次數
    if (/\d.*\bviews?\b/i.test(label)) return " views";
    if (el.children.length || !VIEWS_RE.test(el.textContent.trim())) return "";
    return /^zh/i.test(document.documentElement.lang) ? " 次觀看" : " views";
  }

  function listify() {
    for (const item of document.querySelectorAll(LIST_ITEMS)) {
      const row = metaRow(item);
      if (!row) continue;
      for (const el of row.querySelectorAll("span, [aria-label]")) {
        if (el.closest("ytc-duration, .ytc-avatar")) continue;
        const suffix = viewsSuffix(el);
        if (el.classList.contains("ytc-views") !== !!suffix) el.classList.toggle("ytc-views", !!suffix);
        if (suffix && el.dataset.ytcSuffix !== suffix) el.dataset.ytcSuffix = suffix;
      }
      const badge = item.querySelector("yt-thumbnail-badge-view-model, ytd-thumbnail-overlay-time-status-renderer");
      let text = badge ? badge.textContent.trim().split("\n")[0].trim() : "";
      // 標籤裡可能寫了兩次（看得到的和給螢幕閱讀器的連在一起，「10:5010:50」，2026-12-12 量到）：只取第一個時間
      const time = text.match(/^\d{1,2}(?::\d{2}){1,2}/);
      if (time) text = time[0];
      // 滑鼠停在影片上時 YouTube 會開始預覽，縮圖上的長度暫時被換掉或拿掉，
      // 所以記住這支影片上一次讀到的長度（換成別支影片時才更新），預覽期間照樣顯示
      const key = item.querySelector("a[href]")?.getAttribute("href") || "";
      if (/\d/.test(text) || item.dataset.ytcDurationFor !== key) {
        // 沒變就不寫：寫 dataset 就算值一樣也會產生屬性變動，每次檢查、每支影片都寫的話整頁會很卡
        if (text && (item.dataset.ytcDuration !== text || item.dataset.ytcDurationFor !== key)) {
          item.dataset.ytcDuration = text;
          item.dataset.ytcDurationFor = key;
        }
      } else {
        text = item.dataset.ytcDuration || text;
      }
      // 自訂標籤（不是 span）：YouTube 用 span:last-of-type 決定分隔符號，不會被打亂
      for (const old of item.querySelectorAll("ytc-duration")) if (old.parentElement !== row) old.remove();
      let dur = row.querySelector(":scope > ytc-duration");
      if (!text) {
        if (dur) dur.remove();
        continue;
      }
      if (!dur) {
        dur = document.createElement("ytc-duration");
        row.append(dur);
      }
      // 正在直播：長度的位置寫的是「直播」，包一層紅底標籤
      const live = /^(直播|LIVE)$/i.test(text);
      if (dur.textContent !== text || !!dur.querySelector(".ytc-live") !== live) {
        dur.textContent = text;
        if (live) {
          const tag = document.createElement("span");
          tag.className = "ytc-live";
          tag.textContent = text;
          dur.replaceChildren(tag);
        }
      }
    }
    moveAvatars(document.querySelectorAll("yt-lockup-view-model .ytLockupMetadataViewModelAvatar"));
  }
  // 頻道頭像：原本在標題左邊、跟縮圖一樣大，搬到頻道名稱前面當小頭像。
  // 頭像藏著的時候 YouTube 不會載入圖片，所以要真的搬過去顯示，不能只用 CSS 借它的圖。
  // 在 MutationObserver 裡馬上搬還沒搬的：等 listify（最多每 150ms 一次）的話，站內換頁時影片先出現、
  // 頭像晚 0.3～0.5 秒才補上，文字還會被往右推（使用者 2026-12-17 回報「頭像有時有、有時沒有」）
  function moveAvatars(avatars) {
    for (const avatar of avatars) {
      const lockup = avatar.closest("yt-lockup-view-model");
      if (!lockup || lockup.querySelector("yt-collection-thumbnail-view-model")) continue;
      // 只看第一列：搜尋結果的頻道名稱自帶頭像（yt-avatar-stack-view-model），
      // 第一個文字欄位是後面那列影片說明，不能把頭像搬過去
      const name = lockup
        .querySelector(".ytContentMetadataViewModelMetadataRow")
        ?.querySelector(":scope > .ytContentMetadataViewModelMetadataText:first-child:not([aria-label])");
      if (!name) continue;
      for (const old of name.querySelectorAll(":scope > .ytc-avatar")) if (old !== avatar) old.remove();
      if (avatar.parentElement !== name) {
        avatar.classList.add("ytc-avatar");
        name.prepend(avatar);
      }
    }
  }
  // 首播的「通知我」等動作按鈕：原本另起一列、拉滿整列寬，搬到文字列最後（「即將直播」旁邊）。
  // 在 MutationObserver 裡馬上搬：晚了下面整排會往上跳 28px（2026-12-11 量到）
  function moveActions() {
    for (const actions of document.querySelectorAll("yt-lockup-view-model lockup-attachments-view-model")) {
      // 搜尋結果的章節／摘要框也有按鈕（展開），但它是 style.css 要藏的，不是動作按鈕
      if (!actions.querySelector("button") || actions.querySelector("yt-expandable-metadata-view-model")) continue;
      const row = metaRow(actions.closest("yt-lockup-view-model"));
      if (row && actions.parentElement !== row) row.append(actions);
    }
  }

  // ---------- 主檢查 ----------
  let redirecting = false;
  function check() {
    if (redirecting) return;
    const p = location.pathname;
    const t = redirectTarget(p);
    if (t) {
      redirecting = true;
      location.replace(t);
      return;
    }
    hideGuideExplore();
    const root = document.documentElement;
    setClass(root, "ytc-playlist", p === "/watch" && new URLSearchParams(location.search).has("list"));
    if (p === "/watch") {
      disableAutoplay();
      refitPlayer();
      fixVideoSize();
      checkStaleComments();
    } else {
      staleSince = 0;
    }
    // 不看網址：站內換到訂閱內容時，YouTube 先把影片畫出來、網址晚一點才改（2026-12-05 量到 100 支影片沒分頁、整整顯示約 0.4 秒）。
    // 訂閱內容的清單在頁面上就分頁（換到別頁後它藏著留在頁面上，照樣分頁也沒關係）
    paginateSubscriptions();
    // listify 要掃過頁面上每一支影片（觀看紀錄一頁有 200 支）。頁面載入時 DOM 每一格都在變，
    // 每一格都掃一次會把畫面拖到 15fps；改成最多每 LISTIFY_GAP 掃一次（250ms 的輪詢會補上最後一次）
    const now = Date.now();
    if (now - lastListify >= LISTIFY_GAP) {
      lastListify = now;
      listify();
    }
  }
  const LISTIFY_GAP = 150;
  let lastListify = 0;

  // ---------- 版面改變後，讓播放器重新計算大小 ----------
  let lastFitHref = "";
  function refitPlayer() {
    if (location.href === lastFitHref) return;
    lastFitHref = location.href;
    // 頁面元素是陸續載入的，分幾次觸發
    for (const ms of [0, 300, 1000, 2500]) {
      setTimeout(() => window.dispatchEvent(new Event("resize")), ms);
    }
  }

  // ---------- 影片畫面小一號時，立刻修正 ----------
  // 推薦欄拿掉後，YouTube 有時仍用「有推薦欄」時的寬度初始化影片畫面：外框大小是對的，
  // 影片畫面卻小一號（例如 674 寬放在 1064 寬的外框裡），半秒多後才自己長回來，看起來像縮了一下。
  // 影片畫面大小一改變就檢查；比外框小一圈（寬、高都對不上，直式影片只有寬度不同不算）就立刻請播放器重算。
  let watchedVideo = null;
  let lastVideoFix = 0;
  const videoResize = new ResizeObserver(() => fixVideoSize());
  function fixVideoSize() {
    const player = document.querySelector("ytd-watch-flexy:not([hidden]) #movie_player");
    const video = player && player.querySelector("video");
    if (!video) return;
    if (video !== watchedVideo) {
      videoResize.disconnect();
      videoResize.observe(video);
      watchedVideo = video;
    }
    const p = player.getBoundingClientRect();
    const v = video.getBoundingClientRect();
    let stale = false;
    if (v.width && Math.abs(v.width - p.width) >= 2 && Math.abs(v.height - p.height) >= 2) stale = true;
    if (!stale || Date.now() - lastVideoFix < 200) return;
    lastVideoFix = Date.now();
    window.dispatchEvent(new Event("resize"));
  }

  let pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      check();
    });
  }

  check();
  setInterval(check, 250);
  window.addEventListener("popstate", check);
  window.addEventListener("yt-navigate-finish", check);
  new MutationObserver(() => {
    moveActions();
    moveAvatars(document.querySelectorAll("yt-lockup-view-model .ytLockupMetadataViewModelAvatar:not(.ytc-avatar)"));
    schedule();
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
})();
