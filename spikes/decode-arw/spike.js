// Throwaway spike: time LibRaw (WebAssembly) on a Sony a6700 ARW in the browser.
import LibRaw from './node_modules/libraw-wasm/dist/index.js';
const logEl = document.getElementById('log');
const log = (s) => { logEl.textContent += s + '\n'; };
log('crossOriginIsolated: ' + self.crossOriginIsolated + ', cores: ' + navigator.hardwareConcurrency + ', deviceMemory: ' + navigator.deviceMemory);

const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout after ' + ms + ' ms: ' + what)), ms))]);

async function decode(bytes, settings, label) {
  const raw = new LibRaw();
  raw.worker.onerror = (e) => log('worker error: ' + (e.message || e));
  try {
    const t0 = performance.now();
    await withTimeout(raw.open(new Uint8Array(bytes), settings), 120000, 'open');
    const t1 = performance.now();
    const meta = await raw.metadata(false);
    const img = await withTimeout(raw.imageData(), 120000, 'imageData');
    const t2 = performance.now();
    const r = { label, open_ms: Math.round(t1 - t0), process_ms: Math.round(t2 - t1), width: img.width, height: img.height,
                bits: img.bits, colors: img.colors, model: meta.camera_make + ' ' + meta.camera_model, iso: meta.iso_speed };
    log(JSON.stringify(r));
    return { r, img };
  } finally { raw.dispose(); }
}

function show(img) {
  const c = document.getElementById('c');
  c.width = img.width; c.height = img.height;
  const out = new Uint8ClampedArray(img.width * img.height * 4);
  const d = img.data, n = img.width * img.height, max = img.bits === 16 ? 65535 : 255;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) out[i * 4 + k] = 255 * Math.pow(d[i * 3 + k] / max, 1 / 2.2);
    out[i * 4 + 3] = 255;
  }
  c.getContext('2d').putImageData(new ImageData(out, img.width, img.height), 0, 0);
}

window.runAll = async (buf) => {
  const results = [];
  const base = { useCameraWb: true, outputBps: 16, noAutoBright: true, gamm: [1, 1], outputColor: 1 };
  const cases = [
    ['half size, linear 16 bit', { ...base, halfSize: true }],
    ['full size, AHD, linear 16 bit', { ...base, halfSize: false, userQual: 3 }],
    ['full size, bilinear, linear 16 bit', { ...base, halfSize: false, userQual: 0 }],
  ];
  for (const [label, settings] of cases) {
    try {
      const { r, img } = await decode(buf.slice(0), settings, label);
      results.push(r);
      if (settings.halfSize) show(img);
    } catch (e) { log('ERROR (' + label + '): ' + (e && e.message || e)); results.push({ label, error: String(e && e.message || e) }); break; }
  }
  log('done');
  return results;
};
document.getElementById('f').onchange = async (e) => { logEl.textContent = ''; await window.runAll(await e.target.files[0].arrayBuffer()); };
const q = new URLSearchParams(location.search).get('file');
if (q) window.results = fetch('/samples/' + q).then(r => r.arrayBuffer()).then(window.runAll);
