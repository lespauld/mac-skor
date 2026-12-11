// Takım düzeyi istatistikler: puan tablosu, form, şut/korner/kart ortalamaları
// ve şut verisinden "beklenen gol" (xG benzeri) vekil değişkeni.

/**
 * Lig genelinde gol ~ b1*isabetli_şut + b2*isabetsiz_şut regresyonu (sabitsiz, EKK).
 * Sonuç her maça m.xg = {home, away} olarak eklenir. ESPN gerçek xG vermediği için
 * bu bir vekil (proxy) değerdir.
 */
export function fitShotXg(matches) {
  let s11 = 0, s12 = 0, s22 = 0, t1 = 0, t2 = 0, n = 0;
  for (const m of matches) {
    for (const side of ['home', 'away']) {
      const st = m.stats?.[side];
      if (!st || st.sot == null || st.shots == null) continue;
      const x1 = st.sot, x2 = Math.max(0, st.shots - st.sot), y = side === 'home' ? m.hg : m.ag;
      s11 += x1 * x1; s12 += x1 * x2; s22 += x2 * x2; t1 += x1 * y; t2 += x2 * y; n++;
    }
  }
  const det = s11 * s22 - s12 * s12;
  if (n < 50 || Math.abs(det) < 1e-9) return null;
  const b1 = (t1 * s22 - t2 * s12) / det, b2 = (s11 * t2 - s12 * t1) / det;
  return { onTarget: b1, offTarget: b2, n };
}

export function applyShotXg(matches, coef) {
  if (!coef) return;
  for (const m of matches) {
    const f = (st) => (st && st.sot != null && st.shots != null ? coef.onTarget * st.sot + coef.offTarget * Math.max(0, st.shots - st.sot) : null);
    const h = f(m.stats?.home), a = f(m.stats?.away);
    m.xg = h != null && a != null ? { home: h, away: a } : null;
  }
}

export function standings(matches) {
  const T = new Map();
  const row = (t) => T.get(t) ?? T.set(t, { team: t, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [] }).get(t);
  for (const m of [...matches].sort((a, b) => a.date.localeCompare(b.date))) {
    const h = row(m.home), a = row(m.away);
    h.p++; a.p++; h.gf += m.hg; h.ga += m.ag; a.gf += m.ag; a.ga += m.hg;
    if (m.hg > m.ag) { h.w++; a.l++; h.pts += 3; h.form.push('G'); a.form.push('M'); }
    else if (m.hg < m.ag) { a.w++; h.l++; a.pts += 3; a.form.push('G'); h.form.push('M'); }
    else { h.d++; a.d++; h.pts++; a.pts++; h.form.push('B'); a.form.push('B'); }
  }
  return [...T.values()]
    .map((r) => ({ ...r, gd: r.gf - r.ga, form: r.form.slice(-5).join('') }))
    .sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf);
}

/** Bir takımın son N maçının özet istatistikleri. */
export function teamProfile(matches, team, lastN = 10) {
  const ms = matches.filter((m) => m.home === team || m.away === team).sort((a, b) => a.date.localeCompare(b.date)).slice(-lastN);
  const acc = { n: ms.length, gf: 0, ga: 0, shots: 0, sot: 0, corners: 0, fouls: 0, poss: 0, yc: 0, rc: 0, xgf: 0, xga: 0, statN: 0, xgN: 0, cs: 0, btts: 0, over25: 0 };
  for (const m of ms) {
    const s = m.home === team ? 'home' : 'away', o = s === 'home' ? 'away' : 'home';
    const gf = s === 'home' ? m.hg : m.ag, ga = s === 'home' ? m.ag : m.hg;
    acc.gf += gf; acc.ga += ga;
    if (ga === 0) acc.cs++;
    if (gf > 0 && ga > 0) acc.btts++;
    if (gf + ga > 2.5) acc.over25++;
    const st = m.stats?.[s];
    if (st?.shots != null) {
      acc.statN++; acc.shots += st.shots; acc.sot += st.sot ?? 0; acc.corners += st.corners ?? 0; acc.fouls += st.fouls ?? 0; acc.poss += st.poss ?? 0;
    }
    if (m.cards) { acc.yc += m.cards[s].y; acc.rc += m.cards[s].r; }
    if (m.xg) { acc.xgN++; acc.xgf += m.xg[s]; acc.xga += m.xg[o]; }
  }
  const per = (x, n) => (n ? x / n : NaN);
  return {
    team, n: acc.n,
    gf: per(acc.gf, acc.n), ga: per(acc.ga, acc.n),
    xgf: per(acc.xgf, acc.xgN), xga: per(acc.xga, acc.xgN),
    shots: per(acc.shots, acc.statN), sot: per(acc.sot, acc.statN), corners: per(acc.corners, acc.statN),
    fouls: per(acc.fouls, acc.statN), poss: per(acc.poss, acc.statN),
    yc: per(acc.yc, acc.n), rc: per(acc.rc, acc.n),
    cleanSheet: per(acc.cs, acc.n), btts: per(acc.btts, acc.n), over25: per(acc.over25, acc.n),
    form: standings(ms).find((r) => r.team === team)?.form ?? '',
  };
}
