# Doomn't

English | [繁體中文](README.md)

A Chrome extension that stops endless scrolling on YouTube and Instagram, and blocks adult boards on 4chan. It hides short videos and algorithm-driven feeds, leaving only what you choose to watch.

## YouTube

- No Shorts anywhere (sidebar, home, search results, subscriptions, channel tabs); `/shorts/` links open in the regular player instead
- The home page recommendations are gone, leaving just the search bar and your subscriptions
- Subscriptions are split into pages of 15 videos with "← Previous / Next →" buttons instead of endless scrolling
- Text-only lists across the site: subscriptions, search results, channel pages, playlists, Watch Later, history, the You page and the playlist panel on the watch page drop thumbnails and playlist covers, one video per row (title; channel • views • upload time • length)
- Subscriptions drop the "Most relevant" shelf; a red line separates today's uploads from earlier ones, labeled "EARLIER"
- Avatars and channel banners still show; video rows get the channel's small avatar before its name. Blocks that feature other channels (featured channels, channels in search results) are one per row like videos, with the subscribe button next to the name
- The top of a channel page (banner, channel info, tab bar) scrolls away with the page instead of collapsing in layers or overlapping the content below; hovering a video doesn't autoplay a preview
- Removes recommended videos next to the player, end-screen suggestions and autoplay; turns off ambient mode (the glow around videos in dark mode)
- Removes unrelated recommendation shelves from search results, and the Explore section from the sidebar

## Instagram

- The home page shows only stories by default; the sidebar's Home button is replaced by "Stories" and "Posts" buttons, the latter showing posts from accounts you follow
- While the home page loads, an animated Doomn't logo is shown; the stories appear all at once when everything has loaded
- Stories are no longer a sideways-scrolling row: everyone's avatar wraps into rows so you see them all at once, unseen first and seen ones faded at the end
- Clicking an avatar plays only that person's stories, with no other accounts on the sides, and returns to the homepage when they finish
- Opening a post from a profile no longer shows the previous/next post arrows on either side, so you can't flip through post after post
- Posts mode is a three-column grid like the Explore page, 12 posts per page with "← Previous / Next →" buttons instead of endless scrolling; hovering a tile shows the account, likes and comments, and clicking opens the full post in a popup over the grid (it never leaves the page)
- The grid remembers the posts it last loaded, so switching back to Posts shows them instantly while newer posts load in the background and appear at the top
- Posts from before today are dimmed (back to normal on hover), so you can tell at a glance which ones are new
- Hides Reels; a single Reel opens as a regular post page, so you can't keep swiping
- The Explore grid is cleared, leaving just the search
- Suggested accounts on the right of the homepage (and your account above them) are hidden by default and the rest is centered; turn this off from the Doomn't toolbar icon
- The floating Messages button in the bottom-right corner is hidden by default; turn the option off to show it on the homepage and in the Posts grid
- Removes ads, suggested posts, and "More posts from …" under a post

## 4chan

- Hides all adult boards on the home page, plus every board under Misc except /pol/; the board list at the top of each page too
- Opening or clicking a link to these boards sends you back to the 4chan home page
- Popular threads on the home page always show SFW content only, with the toggle removed
- Click the Doomn't icon in the toolbar to turn the 4chan filter on or off (on by default)

## X

- Algorithmic posts have separate budgets: 100 posts per round on For You, 50 on each pinned X topic, and 50 shared by trend and news posts. Once one fills up, no new posts show there for 2 hours (the loaded ones stay readable) and the end of the feed says when new posts return. Adjust the limits with sliders in the toolbar popup (10–200; raising one during a pause waits until it ends). The "Post limits" switch in the popup turns them all off (no cap, nothing counted, no news story cap; turning it back on resumes the old counts)
- Doomn't draws the post lists itself: X's own list is hidden and Doomn't only takes the data from X (through your signed-in X, read-only), so the list no longer jumps around. This covers every Home tab, profiles, Lists, search results, trends and the posts under news stories. Click a card to open the post the way X does; going back returns you to the same page and position. Cards have Reply, Repost (Repost / Quote), Like and Bookmark buttons: Reply and Quote open X's compose box; Like, Repost and Bookmark are done by X's own buttons (Bookmark briefly opens the post page in the background, about 3 seconds)
- A post counts once it's shown in the list (as far as the page you've turned to); the same post never counts twice, reposts count, promoted posts and Who to follow are neither shown nor counted
- Posts you've seen this round are saved: after a refresh X serves new posts, but the list still starts with this round's posts. Once the budget is used, the end of the list shows how long until more; after the pause, "Load 50 new posts" starts a new round
- Images, videos and link preview images are left out; a small icon after the time shows what's there (🖼️, 🖼️×3 for several, 🎬 video, 🔗 link, 📊 poll), and you see them by opening the post. X's own lists elsewhere (replies, notifications) do the same
- Lists are split into pages of 50 posts, shown only once a whole page has loaded, with "← Previous / Next →" instead of endless scrolling; change the page size with a slider in the toolbar popup (10–100). Feeds without a budget have "Show latest posts" at the top of page 1
- The right column (search box, trends, who to follow, Premium, footer links) is gone and the post column widens to fill the space, so each post is shorter (not on Messages; search from Explore on the left)
- The budget also starts over after 2 hours away from those feeds; a "12 / 50" counter shows while you're on them
- Following, your pinned Lists, search, notifications, messages and post pages keep working during the pause; the pause screen links to the headlines
- On a post's page, the recommended posts under the replies (Discover more) are hidden
- Explore opens with just the search box; trends sit behind "Show trending" and show as plain headlines (top 10 trends, no images or post counts). The sidebar's news and trends are collapsed the same way
- Up to 10 news stories every 2 hours (reopening one doesn't count again); a story shows its summary, and the posts under it sit behind "Show posts" and count toward the trends & news budget
- Following gets a red line where last visit's posts start; everything below it is hidden behind "You're caught up" (with a button to show them anyway). There is no line on your first visit
- Click the Doomn't icon in the toolbar to see this round's count and when For You opens again (read-only, it can't be turned off)
- Look switches (off by default): Classic Twitter theme brings back the old Dim night mode (navy background, Twitter blue, blue Tweet button) and the Helvetica font; Twemoji shows emoji with Twitter's open-source Twemoji designs (the font ships with the extension, nothing is loaded from other sites)

## Usage stats

- Click the Doomn't icon in the toolbar: the top shows how long you spent on YouTube, Instagram, 4chan and X today, how many times you opened each, whether that is more or less than yesterday, and a bar chart of the last 7 days
- Time only counts while the tab is in front and the window is focused; coming back after more than 30 seconds counts as a new open
- The data stays on your computer, is never sent anywhere, and only the last 8 days are kept

## Greyscale

- Click the Doomn't icon in the toolbar and expand YouTube, Instagram, 4chan or X under Settings to turn on Greyscale for that site: the whole site turns black and white, including videos and images (off by default)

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
