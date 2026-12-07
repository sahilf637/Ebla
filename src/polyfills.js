// The few things pdf.js needs that older Android WebViews (before Chrome 119) don't have.
// pdf.js's legacy build covers the rest itself.
if (typeof Promise.withResolvers !== 'function') {
  Promise.withResolvers = function withResolvers() {
    let resolve, reject;
    const promise = new this((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
}
// Chrome 114
if (typeof ArrayBuffer.prototype.transferToFixedLength !== 'function') {
  const copy = function (len = this.byteLength) {
    const out = new ArrayBuffer(len);
    new Uint8Array(out).set(new Uint8Array(this, 0, Math.min(len, this.byteLength)));
    return out;
  };
  Object.defineProperty(ArrayBuffer.prototype, 'transferToFixedLength', { value: copy, configurable: true, writable: true });
  if (typeof ArrayBuffer.prototype.transfer !== 'function') Object.defineProperty(ArrayBuffer.prototype, 'transfer', { value: copy, configurable: true, writable: true });
}
// Chrome 116
if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any !== 'function') {
  AbortSignal.any = (signals) => {
    const ac = new AbortController();
    for (const s of signals) {
      if (s.aborted) { ac.abort(s.reason); break; }
      s.addEventListener('abort', () => ac.abort(s.reason), { once: true });
    }
    return ac.signal;
  };
}
