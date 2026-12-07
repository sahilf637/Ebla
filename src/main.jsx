import './polyfills'; // first: some older Android WebViews need them
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import 'pdfjs-dist/web/pdf_viewer.css';
import './styles.css';
import App from './App';
import { requestPersistence } from './db';
import { applyTheme } from './theme';
import { hideSplash, isNative } from './native';

// The Android app ships its files inside the APK; a service worker left over from an earlier build
// would keep serving the old version after an update.
if (isNative) navigator.serviceWorker?.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});

applyTheme();
requestPersistence();
createRoot(document.getElementById('root')).render(<App />);
setTimeout(hideSplash, 5000); // safety net: never leave the splash up if the first screen fails
