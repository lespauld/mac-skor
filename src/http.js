// Disk önbellekli HTTP istemcisi. Kaynak sitelere nazik davranmak için
// tamamlanmış verileri bir kez indirir, sonra önbellekten okur.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sleep } from './util.js';

const CACHE_DIR = path.resolve(import.meta.dirname, '..', 'data', 'cache');
fs.mkdirSync(CACHE_DIR, { recursive: true });

const UA = 'mac-skor-analizi/0.1 (+acik veri analizi)';

/**
 * @param {string} url
 * @param {object} o
 * @param {number} [o.ttlMs=Infinity]  önbellek süresi
 * @param {string} [o.encoding='utf-8'] metin kodlaması (TFF: windows-1254)
 * @param {(text:string)=>boolean} [o.valid] önbellekteki içerik hâlâ geçerli mi
 */
export async function getText(url, { ttlMs = Infinity, encoding = 'utf-8', valid } = {}) {
  const file = path.join(CACHE_DIR, crypto.createHash('sha1').update(url).digest('hex') + '.txt');
  if (fs.existsSync(file)) {
    const age = Date.now() - fs.statSync(file).mtimeMs;
    const text = fs.readFileSync(file, 'utf8');
    if (age < ttlMs && (!valid || valid(text))) return text;
  }
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      const text = new TextDecoder(encoding).decode(await res.arrayBuffer());
      fs.writeFileSync(file, text);
      return text;
    } catch (e) {
      lastErr = e;
      await sleep(1000 * (attempt + 1));
    }
  }
  throw lastErr;
}

export async function getJson(url, opts) {
  return JSON.parse(await getText(url, opts));
}
