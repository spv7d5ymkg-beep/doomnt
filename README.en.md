# Doomn't

English | [繁體中文](README.md)

A Chrome extension that stops endless scrolling on YouTube and Instagram. It hides short videos and algorithm-driven feeds, leaving only what you choose to watch.

## YouTube

- No Shorts anywhere (sidebar, home, search results, subscriptions, channel tabs); `/shorts/` links open in the regular player instead
- The home page recommendations are gone, leaving just the search bar and your subscriptions
- Subscriptions are split into pages of 15 videos with "« First / ← Previous / Next →" buttons instead of endless scrolling; Next → waits 5 seconds (the button counts down; click again to cancel), while « First and ← Previous are instant
- Text-only lists across the site: subscriptions, search results, channel pages, playlists, Watch Later, history, the You page and the playlist panel on the watch page drop thumbnails and playlist covers, one video per row (title; channel • views • upload time • length)
- Subscriptions drop the "Most relevant" shelf; a red line separates today's uploads from earlier ones, labeled "EARLIER"
- Avatars and channel banners still show; video rows get the channel's small avatar before its name. Blocks that feature other channels (featured channels, channels in search results) are one per row like videos, with the subscribe button next to the name
- The top of a channel page (banner, channel info, tab bar) scrolls away with the page instead of collapsing in layers or overlapping the content below; hovering a video doesn't autoplay a preview
- Removes recommended videos next to the player, end-screen suggestions and autoplay; scrolling in fullscreen no longer pushes the control bar up (it used to reveal a grid of suggestions); turns off ambient mode (the glow around videos in dark mode)
- Removes unrelated recommendation shelves from search results, and the Explore section from the sidebar

## Instagram

- The home page shows only stories by default; the sidebar's Home button is replaced by "Stories" and "Posts" buttons, the latter showing posts from accounts you follow
- While the home page loads, an animated Doomn't logo is shown; the stories appear all at once when everything has loaded
- Stories are no longer a sideways-scrolling row: everyone's avatar wraps into rows so you see them all at once, unseen first and seen ones faded at the end
- Clicking an avatar plays only that person's stories, with no other accounts on the sides, and returns to the homepage when they finish
- Opening a post from a profile no longer shows the previous/next post arrows on either side, so you can't flip through post after post
- Posts mode is a three-column grid like the Explore page, 12 posts per page with "« First / ← Previous / Next →" buttons instead of endless scrolling, and Next → also waits 5 seconds; hovering a tile shows the account, likes and comments, and clicking opens the full post in a popup over the grid (it never leaves the page)
- The grid remembers the posts it last loaded, so switching back to Posts shows them instantly while newer posts load in the background and appear at the top
- Posts from before today are dimmed (a little brighter on hover, but still dimmer than today's), so you can tell at a glance which ones are new
- Hides Reels; a single Reel opens as a regular post page, so you can't keep swiping
- The Explore grid is cleared, leaving just the search
- Suggested accounts on the right of the homepage (and your account above them) are hidden by default and the rest is centered; turn this off from the Doomn't toolbar icon
- The floating Messages button in the bottom-right corner is hidden by default; turn the option off to show it on the homepage and in the Posts grid
- Removes ads, suggested posts, and "More posts from …" under a post

## X

- A quiet reader: Doomn't draws the post lists itself. X's own list is hidden and Doomn't only takes the data from X (through your signed-in X, read-only), so the list no longer jumps around. This covers every Home tab, profiles, Lists, search results, trends, the posts under news stories, and Global Trending (each category separately)
- Each post is a rounded card (slightly lighter than the background, with gaps between cards; on post pages, replies to a reply sit as smaller cards inside it), text only: author (with an X-sized avatar on the left; hover the avatar or name for a profile preview with bio and following/follower counts, click to open the profile), time, reply/repost/like counts right after the time (small gray icons, read only), the post in a book-style font (hashtags, @mentions, $cashtags and links in blue: they open the search, the profile, or the site in a new tab), and any quoted post. Long posts start collapsed (6 lines shown when longer than 8, 3 lines for quoted posts longer than 4); "Show more" expands them in the list and "Show less" folds them back. Images, videos and link previews become a small tag after the time (img, img×3 for several, vid for video, link, poll). Hover over img, vid or link for a small preview window (several photos in a grid, videos playing muted, links with their preview image and title); open the post to see it in full. X's own lists elsewhere (replies, notifications) also leave images out with the same hover previews (regular videos show only their cover there)
- No caps: no budgets and no countdowns. Lists are split into pages of 10 posts with "« First / ← Previous / Next →" instead of endless scrolling; whatever X has sent shows right away, and the next page loads in the background. Next → waits 5 seconds (the button counts down; click again to cancel), while « First and ← Previous are instant. Pick 10 or 30 posts per page in the toolbar popup. page 1 starts with "Show latest posts" (except search results, which need a page refresh)
- Page 1 of each feed is remembered: if X's page is ready before its new posts are, last time's page shows first and X's new posts replace it when they arrive (if you've already scrolled down, they wait until you press "Show latest posts")
- Following draws a line where you stopped last time ("You read up to here"); older posts below it fade (a little brighter on hover, still dimmer than new ones) but you can keep reading. There is no line on your first visit
- Click a card to open the post the way X does; going back returns you to the same page and position. Cards have no Reply, Repost or Like buttons: to interact, open the post and use X's own buttons
- Replies on a post page form a tree, like Reddit: the post itself stays as X shows it (with its Like button and reply box), and replies become the same text-only cards, nested: the replies to a reply sit as cards inside its card, one step to the right, with no lines. X sends only a level or two at a time, so a reply with more under it shows "Show replies (N)", which loads them in place. Click the blank strip on a card's left to fold that reply and everything under it into one row, and click again to unfold; past 8 levels it becomes "Continue this thread →". When you open a reply, the posts it answers are drawn above it, one card each, (up to 6, with a link to earlier ones); after opening a reply, going back returns you to where you had scrolled
- "Turn off algorithmic feeds" (on by default, can be switched off in the toolbar popup): Home's For You tab is hidden and Home always opens on Following; Explore keeps only the search box, and trends, news stories and Global Trending are gone (opening one takes you to Explore). Replies under posts stay
- With that switch off, Explore, trends and news stories look the way X shows them, with no caps; posts under a trend or news story use the reader too
- On a post's page, the recommended posts under the replies (Discover more) are hidden
- The right column (search box, trends, who to follow, Premium, footer links) is gone and the post column widens to fill the space (not on Messages; search and trends are in Explore on the left)
- Legacy Twitter theme switch (off by default): brings back the old Dim night mode (navy background, Twitter blue, blue Tweet button), the Twitter bird in the top-left corner and on the tab (a trademark of X Corp.; Doomn't is not affiliated with X), Twemoji for emoji (the font ships with the extension, nothing is loaded from other sites), and the Helvetica font
- Posts outside "Languages you read" (your browser language and English by default; change it from the Doomn't icon in the toolbar) are translated: Simplified Chinese is converted to Traditional locally, everything else goes through Grok into X's interface language (the same service as X's Translate post button), with a switch back to the original
- X's keyboard shortcuts work on Doomn't's cards: `j`/`k` select the next/previous post (blue outline), `Enter` opens it, `.` returns to page 1 or loads the newest posts, `o` opens its photo; `l` likes and `b` bookmarks (opens the post and presses the button), while `r` reply, `t` repost, `s` share and `u`/`x` the post menu (mute, block) leave the last step to you. Doomn't adds `h` for going back. Press `?` for the full list (also in the toolbar popup). With Vimium, press `i` first
- The floating Grok and Chat buttons at the bottom right are hidden by default (the left sidebar's stay); turn this off from the Doomn't icon in the toolbar

## Usage stats

- Click the Doomn't icon in the toolbar: the top shows how long you spent on YouTube, Instagram and X today, how many times you opened each, whether that is more or less than yesterday, and a bar chart of the last 7 days
- Time only counts while the tab is in front and the window is focused; coming back after more than 30 seconds counts as a new open
- The data stays on your computer, is never sent anywhere, and only the last 8 days are kept

## Greyscale

- Click the Doomn't icon in the toolbar and expand YouTube, Instagram or X under Settings to turn on Greyscale for that site: the whole site turns black and white, including videos and images (off by default)

## Self-check

- Sites change, and features can silently stop working. On every page Doomn't checks that what it relies on is still there and what it hides is still hidden
- Click the Doomn't icon in the toolbar: each site under Settings has a dot, green when everything works and orange when a feature may be broken; expand the site to see which
- A check must fail twice in a row before it is flagged; the results stay on your computer

## Language

- The interface is available in English and Traditional Chinese: click the Doomn't icon in the toolbar and pick one from the "Language" menu; open tabs switch right away
- Until you pick one, it follows Chrome's language: Chinese if Chrome is set to Chinese, English otherwise

## Install

No coding needed, takes about 2 minutes.

1. **Download**: click the green **Code** button at the top of this page, then **Download ZIP**.
2. **Unzip**: open the ZIP to get a folder (e.g. `doomnt-main`). Put it somewhere it won't get deleted, like your Documents folder. The folder has to stay there after installing.
3. **Open the extensions page**: type `chrome://extensions` in Chrome's address bar and press Enter.
4. **Turn on Developer mode**: flip the "**Developer mode**" switch in the top-right corner.
5. **Load the extension**: click "**Load unpacked**" in the top-left, pick the folder from step 2 (the one with `manifest.json` inside), and click "Select".
6. **Done**: once Doomn't shows up in the list, it's installed. Open or reload YouTube or Instagram to see it work.

Tips:

- To keep the icon in the toolbar, click the puzzle-piece icon to the right of the address bar, then the pin next to Doomn't.
- Chrome sometimes asks you to "disable developer mode extensions"; click "Keep" or just close it.
- Edge, Brave and other Chromium-based browsers install the same way (Edge's address is `edge://extensions`).

## Update to a new version

1. Download the new version as in steps 1–2 of "Install" and replace the folder's contents with the new files.
2. Open `chrome://extensions` and click reload (↻) on Doomn't.
3. Reload your YouTube and Instagram tabs.

## Uninstall

Open `chrome://extensions`, click "Remove" on Doomn't, then you can delete the folder.
