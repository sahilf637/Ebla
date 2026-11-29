# Ebla

A personal reading tracker that can read your own PDFs. It tracks your time and pages
automatically and shows your reading habits.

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

Everything lives in the browser's IndexedDB on that device. Use **More → Export backup**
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
  the last 2 minutes.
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
