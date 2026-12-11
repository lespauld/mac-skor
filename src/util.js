// Ortak yardımcılar: isim normalizasyonu, takım eşleştirme, tablo çıktısı.

const TR_MAP = { ç: 'c', ğ: 'g', ı: 'i', i̇: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u', é: 'e', á: 'a', í: 'i', ó: 'o', ú: 'u', ñ: 'n', ã: 'a', õ: 'o' };

// Takım adlarında ayırt edici olmayan kelimeler (şirket ekleri, sponsor değil).
const STOP = new Set(['a', 's', 'as', 'fk', 'sk', 'jk', 'fc', 'cf', 'ac', 'sc', 'afc', 'spor', 'kulubu', 'futbol', 'sportif', 'faaliyetler', 'sfk', 'bb', 'the', 'club', 'de', 'cd', 'ud', 'rc']);

export function normalize(s) {
  return String(s ?? '')
    .toLocaleLowerCase('tr-TR')
    .replace(/[^\u0000-\u007f]/g, (c) => TR_MAP[c] ?? c.normalize('NFD').replace(/[̀-ͯ]/g, ''))
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function nameTokens(s) {
  return normalize(s).split(' ').filter((t) => t.length > 1 && !STOP.has(t));
}

// İki takım adının benzerliği: ortak/kapsayan anlamlı kelime sayısı (0 = alakasız).
export function teamSimilarity(a, b) {
  const ta = nameTokens(a), tb = nameTokens(b);
  let score = 0;
  for (const x of ta) {
    for (const y of tb) {
      if (x === y) score += 2;
      else if (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x))) score += 1;
    }
  }
  return score;
}

// Kullanıcının yazdığı takım adını listedeki en uygun takımla eşleştirir.
export function findTeam(query, teams) {
  const q = normalize(query);
  const exact = teams.find((t) => normalize(t) === q);
  if (exact) return exact;
  const sub = teams.filter((t) => normalize(t).includes(q));
  if (sub.length === 1) return sub[0];
  let best = null, bestScore = 0;
  for (const t of teams) {
    const s = teamSimilarity(query, t);
    if (s > bestScore) { best = t; bestScore = s; }
  }
  return best;
}

export const played = (ms) => ms.filter((m) => m.status === 'FT' && Number.isFinite(m.hg) && Number.isFinite(m.ag));

export const DAY = 86400000;
export const daysBetween = (a, b) => (new Date(b) - new Date(a)) / DAY;

export function pct(x, d = 1) { return (100 * x).toFixed(d) + '%'; }
export function fx(x, d = 2) { return Number.isFinite(x) ? x.toFixed(d) : '-'; }

// Basit hizalı tablo çıktısı.
export function table(rows, headers) {
  const all = [headers, ...rows].map((r) => r.map((c) => String(c ?? '')));
  const w = headers.map((_, i) => Math.max(...all.map((r) => [...r[i]].length)));
  const line = (r) => r.map((c, i) => (i === 0 ? c.padEnd(w[i]) : c.padStart(w[i]))).join('  ');
  return [line(all[0]), w.map((x) => '-'.repeat(x)).join('  '), ...all.slice(1).map(line)].join('\n');
}

export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      args[k] = v;
    } else args._.push(a);
  }
  return args;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Sınırlı eşzamanlılıkla map.
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  });
  await Promise.all(workers);
  return out;
}
