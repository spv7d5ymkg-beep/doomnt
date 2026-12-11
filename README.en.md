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

- Post lists are X's own (with its Like, Reply and Repost buttons), split into pages: 10 or 30 posts per page (pick in the toolbar popup) with "« First / ← Previous / Next →" instead of endless scrolling. Next waits 5 seconds (click again to cancel). Home isn't paged: a "Show 10 more" button at the bottom adds posts below after 20 seconds. Pages cover profiles, Lists, bookmarks, search results, news stories and Global Trending. Going back from a post returns you to the same page and position
- New posts ("Show N posts", `.`, or clicking Home or the current tab again) load at most once every 5 minutes; a fixed row above the home feed shows the countdown, and X's floating blue pill is hidden. Reloading the page or opening a new tab doesn't get around it
- Images, videos and large link previews in lists and replies become a small tag after the time (img, img×3 for several, vid, link). In an opened post they are blurred: click one and wait 5 seconds to see it (no wait if you saw it in the last 10 minutes); videos don't autoplay
- Following draws a line where you stopped last time ("You read up to here"); older posts below it fade. There is no line on your first visit
- "Turn off algorithmic feeds" (on by default, can be switched off in the toolbar popup): Home's For You tab is hidden and Home always opens on Following; Explore keeps only the search box, and trends, news stories and Global Trending are gone (opening one takes you to Explore). Replies under posts stay
- With that switch off, Explore, trends and news stories look the way X shows them, with no caps; posts under a trend or news story use the reader too
- On a post's page, the recommended posts under the replies (Discover more) are hidden
- The right column (search box, trends, who to follow, Premium, footer links) is gone and the post column widens to fill the space (not on Home or Messages; search and trends are in Explore on the left)
- Legacy Twitter theme switch (off by default): brings back the old Dim night mode (navy background, Twitter blue, blue Tweet button), the Twitter bird in the top-left corner and on the tab (a trademark of X Corp.; Doomn't is not affiliated with X), Twemoji for emoji (the font ships with the extension, nothing is loaded from other sites), and the Helvetica font
- Posts outside "Languages you read" (your browser language and English by default; change it from the Doomn't icon in the toolbar) are translated: Simplified Chinese is converted to Traditional locally, everything else goes through Grok into X's interface language (the same service as X's Translate post button), with a switch back to the original
- X's own keyboard shortcuts work as usual, with `j`/`k` kept inside the current page. Doomn't adds `h` to go back and `?` for the full list (also in the toolbar popup). With Vimium, press `i` first
- The floating Grok and Chat buttons at the bottom right are hidden by default (the left sidebar's stay); turn this off from the Doomn't icon in the toolbar

## Usage stats

- Click the Doomn't icon in the toolbar: the top shows how long you spent on YouTube, Instagram and X today, how many times you opened each, whether that is more or less than yesterday, and a bar chart of the last 7 days
- Time only counts while the tab is in front and the window is focused; coming back after more than 30 seconds counts as a new open
- The data stays on your computer, is never sent anywhere, and only the last 8 days are kept
- Export under "Data for analysis" saves more detailed daily numbers to a file (length of each visit, how far you scrolled, how often paging and countdowns were used; never what you looked at). These also stay on your computer, and are kept

## Greyscale

- Click the Doomn't icon in the toolbar and turn on Greyscale at the top of Settings; it applies to YouTube, Instagram and X at once: videos and images turn black and white while text, emoji, the interface and profile pictures keep their colors (off by default)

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
