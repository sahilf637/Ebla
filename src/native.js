// Native (Android app) integrations. In the browser every function here is a no-op or returns
// false, so the web app keeps working exactly as before.
import { Capacitor, SystemBars, SystemBarsStyle, registerPlugin } from '@capacitor/core';

export const isNative = Capacitor.isNativePlatform();

let LN = null; // LocalNotifications, loaded lazily so the web build doesn't pull it in up front
// Never return a Capacitor plugin from an async function: `await` probes it for .then(), which the
// plugin proxy answers by throwing "LocalNotifications.then() is not implemented".
async function loadNotifications() {
  if (!isNative) return false;
  if (!LN) LN = (await import('@capacitor/local-notifications')).LocalNotifications;
  return true;
}

/** Light/dark status & navigation bar icons to match the app theme. */
export function setSystemBars(mode) {
  if (!isNative) return;
  SystemBars.setStyle({ style: mode === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
}

/** Reading full screen: hide the status and navigation bars (a swipe from the edge shows them briefly). */
let immersed = false;
export function setImmersive(on) {
  if (!isNative || on === immersed) return;
  immersed = on;
  (on ? SystemBars.hide() : SystemBars.show()).catch(() => {});
}

/** Keep the screen from dimming and sleeping (the app's KeepAwake plugin; the Wake Lock API in a browser). */
const KeepAwake = isNative ? registerPlugin('KeepAwake') : null;
let awake = false, wakeLock = null;
function browserWakeLock() {
  navigator.wakeLock?.request('screen').then((l) => { if (awake) wakeLock = l; else l.release(); }).catch(() => {});
}
export function setKeepAwake(on) {
  if (on === awake) return;
  awake = on;
  if (isNative) { KeepAwake.set({ on }).catch(() => {}); return; }
  if (on) browserWakeLock();
  else { wakeLock?.release().catch(() => {}); wakeLock = null; }
}
// the browser drops its wake lock whenever the tab is hidden
if (!isNative && typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (awake && document.visibilityState === 'visible') browserWakeLock(); });
}

/** Hide Android's floating Copy/Share toolbar for selected text (the reader shows its own bar). */
const TextMenu = isNative ? registerPlugin('TextMenu') : null;
export function setCustomTextMenu(on) {
  if (isNative) TextMenu.set({ custom: on }).catch(() => {});
}

/** Ebla's page in Android settings (battery, autostart, notifications). */
const AppSettings = isNative ? registerPlugin('AppSettings') : null;
export function openAppSettings() {
  return isNative ? AppSettings.open().then(() => true, () => false) : Promise.resolve(false);
}

/** Lock the screen to 'portrait' | 'landscape', or null to follow the device again. */
export async function lockRotation(o) {
  const { ScreenOrientation } = await import('@capacitor/screen-orientation');
  if (o) await ScreenOrientation.lock({ orientation: o });
  else await ScreenOrientation.unlock();
}

/** Remember the theme's page colour so the next launch paints it before the web app loads. */
let lastBg = null;
export function rememberBackground(color) {
  if (!isNative || !color || color === lastBg) return;
  lastBg = color;
  import('@capacitor/preferences').then(({ Preferences }) => Preferences.set({ key: 'ebla-bg', value: color })).catch(() => {});
}

/**
 * Android's launch splash: index.html shows the same picture underneath, so it can go as soon as
 * the page has painted; the in-app loading screen then stays until the first screen is drawn.
 */
let splashGone = false;
export function hideSplash() {
  if (!isNative || splashGone) return;
  splashGone = true;
  import('@capacitor/splash-screen').then(({ SplashScreen }) => SplashScreen.hide({ fadeOutDuration: 180 })).catch(() => {});
}

/** Fade the in-app loading screen away (once). */
export function hideBootScreen() {
  hideSplash();
  const el = document.getElementById('boot');
  if (!el || el.classList.contains('out')) return;
  el.classList.add('out');
  setTimeout(() => el.remove(), 400);
}

/** Android back button / gesture. Registering a handler replaces the default "close the app". */
export async function onBackButton(handler) {
  if (!isNative) return () => {};
  const { App } = await import('@capacitor/app');
  const sub = await App.addListener('backButton', handler);
  return () => sub.remove();
}
/** Send the app to the background, like Android does for back on a home screen (it stays where you left it). */
export function minimizeApp() {
  if (isNative) import('@capacitor/app').then(({ App }) => App.minimizeApp()).catch(() => {});
}

// ---------- notification permission ----------
const mapPerm = (p) => (p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'default');
export async function nativePermission() {
  const ln = (await loadNotifications()) ? LN : null;
  return mapPerm((await ln.checkPermissions()).display);
}
export async function nativeAskPermission() {
  const ln = (await loadNotifications()) ? LN : null;
  return mapPerm((await ln.requestPermissions()).display);
}

/** Show a notification right away (test notification, reading-timer done). */
export async function nativeNotifyNow({ title, body, url }) {
  const ln = (await loadNotifications()) ? LN : null;
  await ensureChannel(ln);
  await ln.schedule({ notifications: [{ id: 1 + Math.floor(Math.random() * 9000), title, body, extra: { url }, channelId: CHANNEL, smallIcon: 'ic_stat_book', schedule: { at: new Date(Date.now() + 500), allowWhileIdle: true } }] });
  return true;
}

// ---------- scheduled reminders ----------
const CHANNEL = 'reading-reminders';
const DAYS_AHEAD = 14; // schedule two weeks of one-off alarms; re-synced every time the app opens
const ID_BASE = 100000;
let channelReady = false;
async function ensureChannel(ln) {
  if (channelReady) return;
  try {
    await ln.createChannel({ id: CHANNEL, name: 'Reading reminders', description: 'Reminders you set in Ebla', importance: 4, visibility: 1, vibration: true });
  } catch { /* older Android: channels not needed */ }
  channelReady = true;
}

/**
 * Replace all scheduled reminder alarms with fresh ones for the next two weeks.
 * One-off alarms (instead of repeating ones) let us skip today when the daily goal is already
 * met, and keep each notification's text up to date with what you're reading.
 * build(reminder, at) → { title, body, url } | null
 */
export async function syncNativeReminders(reminders, { skipToday = () => false, build }) {
  const ln = (await loadNotifications()) ? LN : null;
  if (!ln) return;
  await ensureChannel(ln);
  const pending = (await ln.getPending()).notifications.filter((n) => n.id >= ID_BASE);
  if (pending.length) await ln.cancel({ notifications: pending.map((n) => ({ id: n.id })) });

  const now = new Date();
  const out = [];
  reminders.filter((r) => r.enabled && r.days.length).forEach((r, ri) => {
    const [h, m] = r.time.split(':').map(Number);
    for (let i = 0; i < DAYS_AHEAD; i++) {
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, h, m, 0, 0);
      if (at <= now || !r.days.includes(at.getDay())) continue;
      if (i === 0 && r.smartSkip && skipToday()) continue;
      const msg = build(r, at);
      if (!msg) continue;
      out.push({
        id: ID_BASE + ri * 100 + i, title: msg.title, body: msg.body, extra: { url: msg.url },
        channelId: CHANNEL, smallIcon: 'ic_stat_book', schedule: { at, allowWhileIdle: true },
      });
    }
  });
  if (out.length) await ln.schedule({ notifications: out });
}

/** Tapping a notification opens the item it's about. */
export async function onNotificationTap(handler) {
  const ln = (await loadNotifications()) ? LN : null;
  if (!ln) return () => {};
  const sub = await ln.addListener('localNotificationActionPerformed', (e) => handler(e.notification?.extra?.url));
  return () => sub.remove();
}

// ---------- files: share instead of download ----------
/** Save a file into the app's cache and open Android's share sheet (Drive, Files, email…). */
export async function shareFile(name, text, mime) {
  const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
  try { await Share.share({ title: name, files: [uri], dialogTitle: 'Save or send' }); }
  catch (e) { if (!/cancel/i.test(e?.message || '')) throw e; } // closing the sheet isn't an error
  return mime;
}
