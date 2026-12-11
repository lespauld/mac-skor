// Gol zamanlaması: 15 dakikalık dilimler, ilk yarı payı, ilk golü atan takım ve
// bunlardan türetilen ilk yarı (İY), İY/MS ve dakika aralığı olasılıkları.
// Veri: m.goals = [{side, min, half}] (ESPN maç olayları, tüm ligler).

export const INTERVALS = ['1-15', '16-30', '31-45+', '46-60', '61-75', '76-90+'];
const K = 30; // küçültme: takım payı, ~30 gollük lig ortalamasıyla harmanlanır

export function intervalOf(g) {
  if (g.min == null) return null;
  if (g.half === 1 || (g.half == null && g.min <= 45)) return Math.min(2, Math.max(0, Math.floor((g.min - 1) / 15)));
  return Math.min(5, Math.max(3, Math.floor((g.min - 1) / 15)));
}

/** Gol olayları skorla tutarlı mı (eksik/tutarsız olay listesi olan maçlar dışlanır). */
export function hasTiming(m) {
  if (!m.goals || m.hg == null) return false;
  let h = 0, a = 0;
  for (const g of m.goals) { if (g.min == null) return false; if (g.side === 'home') h++; else a++; }
  return h === m.hg && a === m.ag;
}

/** İlk yarı skoru (gol dakikalarından). */
export function halfTimeScore(m) {
  if (!hasTiming(m)) return null;
  let h = 0, a = 0;
  for (const g of m.goals) if (intervalOf(g) <= 2) { if (g.side === 'home') h++; else a++; }
  return { hg: h, ag: a };
}

export function leagueTiming(matches) {
  const t = { n: 0, goals: new Array(6).fill(0), total: 0 };
  for (const m of matches) {
    if (!hasTiming(m)) continue;
    t.n++;
    for (const g of m.goals) { t.goals[intervalOf(g)]++; t.total++; }
  }
  t.share = t.goals.map((x) => (t.total ? x / t.total : 1 / 6));
  t.firstHalf = t.share[0] + t.share[1] + t.share[2];
  return t;
}

export function teamTiming(matches, team, league = leagueTiming(matches)) {
  const t = { team, n: 0, scored: new Array(6).fill(0), conceded: new Array(6).fill(0), scoredFirst: 0, concededFirst: 0, noGoal: 0, firstGoalMin: [] };
  for (const m of matches) {
    if ((m.home !== team && m.away !== team) || !hasTiming(m)) continue;
    const side = m.home === team ? 'home' : 'away';
    t.n++;
    const gs = [...m.goals].sort((a, b) => (intervalOf(a) - intervalOf(b)) || (a.min - b.min));
    if (!gs.length) t.noGoal++;
    else if (gs[0].side === side) { t.scoredFirst++; t.firstGoalMin.push(gs[0].min); } else t.concededFirst++;
    for (const g of m.goals) (g.side === side ? t.scored : t.conceded)[intervalOf(g)]++;
  }
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  const shrunk = (arr) => { const n = sum(arr); return arr.map((x, i) => (x + K * league.share[i]) / (n + K)); };
  t.scoredShare = shrunk(t.scored);
  t.concededShare = shrunk(t.conceded);
  t.scoredFirstPct = t.n ? t.scoredFirst / t.n : NaN;
  t.avgFirstGoalMin = t.firstGoalMin.length ? sum(t.firstGoalMin) / t.firstGoalMin.length : NaN;
  t.firstHalfScored = t.scoredShare[0] + t.scoredShare[1] + t.scoredShare[2];
  t.firstHalfConceded = t.concededShare[0] + t.concededShare[1] + t.concededShare[2];
  return t;
}

function pois(l, max = 8) { const p = [Math.exp(-l)]; for (let k = 1; k <= max; k++) p.push((p[k - 1] * l) / k); return p; }

/**
 * Maçın zamanlama olasılıkları. λ'lar tam maç beklenen golleri; dilim payları
 * takımın attığı gol dağılımı × rakibin yediği gol dağılımı ÷ lig dağılımı ile bulunur.
 */
export function timingMarkets(lh, la, th, ta, league) {
  const mix = (att, def) => {
    const raw = att.map((x, i) => (x * def[i]) / Math.max(league.share[i], 1e-6));
    const s = raw.reduce((a, b) => a + b, 0);
    return raw.map((x) => x / s);
  };
  const sh = mix(th.scoredShare, ta.concededShare), sa = mix(ta.scoredShare, th.concededShare);
  const eh = sh.map((x) => x * lh), ea = sa.map((x) => x * la);
  const goalInInterval = eh.map((x, i) => 1 - Math.exp(-(x + ea[i])));

  const h1 = eh[0] + eh[1] + eh[2], a1 = ea[0] + ea[1] + ea[2];
  const h2 = lh - h1, a2 = la - a1;
  const P1h = pois(h1), P1a = pois(a1), P2h = pois(h2), P2a = pois(a2);
  const res = (x, y) => (x > y ? 0 : x === y ? 1 : 2);
  const ht = [0, 0, 0], htft = Array.from({ length: 3 }, () => [0, 0, 0]);
  let ht05 = 0, ht15 = 0, sh05 = 0;
  for (let x1 = 0; x1 <= 8; x1++) for (let y1 = 0; y1 <= 8; y1++) {
    const p1 = P1h[x1] * P1a[y1];
    const r1 = res(x1, y1);
    ht[r1] += p1;
    if (x1 + y1 > 0.5) ht05 += p1;
    if (x1 + y1 > 1.5) ht15 += p1;
    for (let x2 = 0; x2 <= 8; x2++) for (let y2 = 0; y2 <= 8; y2++) {
      const p = p1 * P2h[x2] * P2a[y2];
      htft[r1][res(x1 + x2, y1 + y2)] += p;
    }
  }
  for (let x2 = 0; x2 <= 8; x2++) for (let y2 = 0; y2 <= 8; y2++) if (x2 + y2 > 0.5) sh05 += P2h[x2] * P2a[y2];
  const noGoal = Math.exp(-(lh + la));
  return {
    intervals: INTERVALS.map((label, i) => ({ label, home: eh[i], away: ea[i], pGoal: goalInInterval[i] })),
    ht: { home: ht[0], draw: ht[1], away: ht[2] },
    htLambda: { home: h1, away: a1 },
    htft, // [İY sonucu][MS sonucu], 0=1, 1=X, 2=2
    ht05, ht15, sh05,
    firstGoal: { home: (lh / (lh + la)) * (1 - noGoal), away: (la / (lh + la)) * (1 - noGoal), none: noGoal },
  };
}
