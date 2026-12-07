// pdf.js's worker with the polyfills loaded first (imports run in order). Keep these static:
// with a dynamic import() the worker counts as started before pdf.js listens, and pdf.js's first
// message (sent straight away) would be lost.
import './polyfills';
import 'pdfjs-dist/legacy/build/pdf.worker.mjs';
