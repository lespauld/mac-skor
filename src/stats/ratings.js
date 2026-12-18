// Takım gücü puanları ve dinlenme günü. Tüm liglerin ve Avrupa kupalarının maçları birlikte,
// tarih sırasıyla işlenir; her maça yalnızca O MAÇTAN ÖNCE bilinen değerler yazılır.
// Avrupa kupası maçları farklı liglerin takımlarını aynı ölçeğe bağlar (ClubElo mantığı).
// Tarayıcıda da çalışır (node:* içe aktarımı yok).

/**
 * Pi-rating (Constantinou & Fenton, 2013). Her takımın ev ve deplasman puanı vardır; puan,
 * "ortalama bir rakibe karşı beklenen gol farkı"nın logaritmik ölçeğidir.
 * Beklenen gol farkı = g(ev takımının ev puanı) − g(deplasman takımının deplasman puanı).
 */
export const PI = { lambda: 0.06, gamma: 0.6, b: 10, c: 3 };
const gOf = (r) => Math.sign(r) * (PI.b ** (Math.abs(r) / PI.c) - 1);
const psi = (e) => Math.sign(e) * PI.c * Math.log10(1 + Math.abs(e));

const DAY = 86400e3;
const isPlayed = (m) => m.status !== 'NS' && Number.isFinite(m.hg) && Number.isFinite(m.ag);

/**
 * @param {object[]} matches tüm liglerin maçları (oynanmış + oynanacak)
 * @returns {Map<string, {piGD:number, piN:[number,number], rest:[number|null,number|null]}>}
 *   maç kimliği → maç öncesi pi beklenen gol farkı, takımların o ana kadarki maç sayısı, dinlenme günü
 */
export function preMatchFeatures(matches) {
  const sorted = [...matches].filter((m) => m.date && m.home && m.away).sort((a, b) => a.date.localeCompare(b.date));
  const R = new Map(); // takım → { h, a, n }
  const last = new Map(); // takım → son maç zamanı (ms)
  const get = (t) => R.get(t) ?? R.set(t, { h: 0, a: 0, n: 0 }).get(t);
  const out = new Map();
  for (const m of sorted) {
    const H = get(m.home), A = get(m.away);
    const t = new Date(m.date).getTime();
    const rest = [m.home, m.away].map((x) => (last.has(x) ? (t - last.get(x)) / DAY : null));
    const exp = gOf(H.h) - gOf(A.a);
    out.set(m.id ?? `${m.date}|${m.home}|${m.away}`, { piGD: exp, piN: [H.n, A.n], rest });
    if (!isPlayed(m)) continue;
    const e = psi(m.hg - m.ag - exp);
    const dh = e * PI.lambda, da = -e * PI.lambda;
    H.h += dh; H.a += dh * PI.gamma; A.a += da; A.h += da * PI.gamma;
    H.n++; A.n++;
    last.set(m.home, t); last.set(m.away, t);
  }
  return out;
}

/** Maçlara `pi` ({gd, n}) ve `rest` ([ev, dep] gün) alanlarını yazar (yerinde). */
export function attachFeatures(matches, feats = preMatchFeatures(matches)) {
  for (const m of matches) {
    const f = feats.get(m.id ?? `${m.date}|${m.home}|${m.away}`);
    if (!f) continue;
    m.pi = { gd: +f.piGD.toFixed(3), n: f.piN };
    m.rest = f.rest.map((x) => (x == null ? null : +x.toFixed(2)));
  }
  return matches;
}
