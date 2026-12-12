import { setSystemBars, rememberBackground } from './native';
// App themes. Each theme has a light and a dark palette (defined in styles.css under
// [data-theme][data-mode]). The choice is kept in localStorage so it applies before first paint.

export const THEMES = [
  { id: 'sage', label: 'Sage', desc: 'Fresh mint with a lime accent', light: ['#e6f0e4', '#f5f2dc', '#dcf25a'], dark: ['#121a14', '#1d2a20', '#d4ee4f'] },
  { id: 'paper', label: 'Paper', desc: 'Warm cream, calm and bookish', light: ['#f6efe3', '#efe3cf', '#f2bf4b'], dark: ['#17130f', '#261f17', '#f2c14e'] },
  { id: 'midnight', label: 'Midnight', desc: 'Deep navy with soft violet', light: ['#eceefa', '#e2e0f7', '#6c5ce7'], dark: ['#0d1020', '#1a1d38', '#a99bff'] },
  { id: 'lavender', label: 'Lavender', desc: 'Pastel lilac with coral', light: ['#f3ecf8', '#fbe6e4', '#ff8a6b'], dark: ['#16111d', '#261b2c', '#ff9478'] },
  { id: 'mono', label: 'Mono', desc: 'Quiet grayscale, your accent', light: ['#f1f1ef', '#e6e6e3', null], dark: ['#111111', '#1c1c1c', null] },
];

export const MONO_ACCENTS = ['#dcf25a', '#ff8a6b', '#7cc4ff', '#b49cff', '#ffd166', '#5ee0a0'];

const KEY = 'bookshelf-theme';
export const DEFAULT_THEME = { theme: 'sage', mode: 'system', monoAccent: '#dcf25a' };

export function loadTheme() {
  try { return { ...DEFAULT_THEME, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULT_THEME }; }
}

const mq = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null;
export const resolvedMode = (t) => (t.mode === 'system' ? (mq?.matches ? 'dark' : 'light') : t.mode);

// readable text color for an arbitrary accent
function inkFor(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.35 ? '#111111' : '#ffffff';
}

// pixel-art textures (light/dark variants) exposed to CSS as --art-<name>
const ART = import.meta.glob('./assets/art/*.png', { eager: true, query: '?url', import: 'default' });
const artUrl = (name) => ART[`./assets/art/${name}.png`];
const ART_NAMES = ['wood-back', 'plank', 'side', 'crown', 'kiosk-wall', 'awning', 'ledge', 'cork', 'sign-news', 'sign-papers'];
export const NOOK_URL = artUrl('nook');
export const PIN_URL = artUrl('pin');

export function applyTheme(t = loadTheme()) {
  const root = document.documentElement;
  const mode = resolvedMode(t);
  for (const n of ART_NAMES) root.style.setProperty(`--art-${n}`, `url("${artUrl(`${n}-${mode}`)}")`);
  root.style.setProperty('--art-pin', `url("${PIN_URL}")`);
  root.dataset.theme = t.theme;
  root.dataset.mode = mode;
  root.style.colorScheme = mode;
  if (t.theme === 'mono') {
    root.style.setProperty('--accent', t.monoAccent);
    root.style.setProperty('--accent-ink', inkFor(t.monoAccent));
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-ink');
  }
  setSystemBars(mode);
  const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg || '#111');
  rememberBackground(bg);
  if (bg) root.style.setProperty('--boot', bg); // the loading screen (index.html)
  try { localStorage.setItem('bookshelf-bg', bg); } catch { /* ignore */ }
}

/** Resolves when the current mode's shelf artwork is decoded (so shelves don't pop in after launch). */
export function preloadArt(t = loadTheme()) {
  const mode = resolvedMode(t);
  return Promise.all([...ART_NAMES.map((n) => artUrl(`${n}-${mode}`)), PIN_URL, NOOK_URL].filter(Boolean).map((src) => {
    const img = new Image();
    img.src = src;
    return img.decode().catch(() => {});
  }));
}

export function saveTheme(t) {
  try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { /* private mode */ }
  applyTheme(t);
}

mq?.addEventListener?.('change', () => applyTheme());
