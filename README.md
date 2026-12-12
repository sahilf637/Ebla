# Ebla

A personal reading tracker that can read your own PDFs. It tracks your time and pages
automatically and shows your reading habits. It runs fully offline as an Android app or an
installable web app, and nothing leaves your device.

<p align="center">
  <img src="docs/screenshots/home.jpg" width="200" alt="Home: continue reading, today's minutes, pages and streak">
  <img src="docs/screenshots/library.jpg" width="200" alt="Library: a bookcase with Reading, Want to Read and Finished shelves">
  <img src="docs/screenshots/reader.jpg" width="200" alt="Reader: highlights in three colours and a selected word with its meaning">
  <img src="docs/screenshots/dictionary.jpg" width="200" alt="Offline dictionary sheet for a selected word">
</p>
<p align="center">
  <img src="docs/screenshots/stats.jpg" width="200" alt="Statistics: yearly goal, daily goal, streaks and weekly reading time">
  <img src="docs/screenshots/notes.jpg" width="200" alt="Notes: highlights, notes and saved words in one place">
  <img src="docs/screenshots/papers.jpg" width="200" alt="Papers: research papers pinned to a corkboard with tags">
  <img src="docs/screenshots/news.jpg" width="200" alt="News: newspaper issues stacked by publication">
</p>
<p align="center">
  <img src="docs/screenshots/home-dark.jpg" width="200" alt="Home in dark mode">
  <img src="docs/screenshots/library-dark.jpg" width="200" alt="Library in dark mode">
  <img src="docs/screenshots/reader-dark.jpg" width="200" alt="Reader with highlights, dark app theme">
  <img src="docs/screenshots/settings.jpg" width="200" alt="Settings: five colour themes, goals and reading options">
</p>

<sub>Screenshots use demo data: a sample book written for this README and public-domain classics.</sub>

## What it does

- **Reads your PDFs**: scroll or book mode with page-flip, pinch and double-tap zoom that fits a column to the screen.
- **Tracks reading on its own**: time, pages, sessions, streaks and your best reading hours, with no timers to start.
- **Highlights and notes**: select text to highlight it in four colours, add a note or copy it. Everything is collected in Notes.
- **Built-in dictionary**: select a word to see its meaning instantly, even offline (WordNet), with Wiktionary and Wikipedia when online.
- **Goals and stats**: books per year, minutes per day, weekly and yearly charts, monthly recaps.
- **Rooms for different reading**: a bookcase for books, a corkboard for research papers and a newsstand for newspapers.
- **Reminders**: on time on Android, even when the app is closed.
- **Private**: no account and no server. Back up and restore everything as one file.

## Run on your PC

```bash
npm install
npm run dev
```

Open http://localhost:5173. Use "Install app" in Chrome/Edge to get it as a desktop app.

## Use it on your phone

- **Same Wi-Fi (quick test):** `npm run dev` prints a `Network:` URL. Open it on your phone.
  Reading works, but "install" and offline mode need HTTPS.
- **Installed app (recommended):** run `npm run build` and host the `dist/` folder on any static
  host (GitHub Pages, Netlify, Cloudflare Pages). Then open it on your phone and choose
  "Add to Home screen". Your PDFs and data stay on the device. Nothing is uploaded.

## Data

Everything lives in IndexedDB on that device. Use **Settings → Your data → Export backup**
to save a copy or move it to another device.

## Rooms

- **Books**: shelves for Reading, Want to Read, Finished and Abandoned, plus ♥ favorites.
- **Papers**: a sortable list with tags, for research papers.
- **News**: one stack per publication, with issues grouped by date. Old read issues can be cleaned up.

When you upload a PDF, its type is guessed from the file name, date and first page. You can change it.

## Reminders (fully offline)

- **While the app is open**, even in a background tab or window, reminders show as real system notifications.
- **When the app is closed**, install it in Chrome. It then checks in the background using Periodic Background Sync.
  This is best effort, and the browser decides the timing.
- **Always on time**: Reminders → Export adds them to your phone or PC calendar as repeating events with alerts.

## How tracking works

- Time counts only while the reader is open, visible, and you've touched or scrolled it in
  the last 5 minutes (you can change this in Settings).
- A page counts as read after 5 seconds on it (you can change this in Settings).
- Sessions under 10 seconds are ignored.

## Pixel art

A script generates the bookcase, newsstand and corkboard textures, so there are no image files to edit by hand:

```bash
node scripts/make-art.mjs
```

It writes light and dark versions into `src/assets/art/`.

## Android app (APK)

The Android app is the same web app wrapped with [Capacitor](https://capacitorjs.com). It runs fully offline,
and reminders are scheduled with Android's alarm service, so they arrive on time even when the app is closed.

Build a signed APK (needs Java 21 and the Android SDK at `~/Android/Sdk`):

```bash
npm run build:android                      # web build without service worker + copy into android/
cd android && ./gradlew assembleRelease    # → android/app/build/outputs/apk/release/app-release.apk
```

Signing uses `android/ebla-release.jks` with passwords in `android/keystore.properties`. Both are
git-ignored. **Back them up**: every update must be signed with the same key, or Android refuses to
install it over the existing app (you'd have to uninstall, losing the app's data).

For each new release, bump `versionCode` in `android/app/build.gradle`.
Icons and the splash screen come from `node scripts/make-android-assets.mjs android/app/src/main/res`.
