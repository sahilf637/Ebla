import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import 'pdfjs-dist/web/pdf_viewer.css';
import './styles.css';
import App from './App';
import { requestPersistence } from './db';
import { applyTheme } from './theme';

applyTheme();
requestPersistence();
createRoot(document.getElementById('root')).render(<App />);
