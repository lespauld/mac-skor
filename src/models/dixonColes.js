// Dixon-Coles (1997) Poisson skor modeli, zamanla azalan ağırlıklarla.
//
//   λ_ev  = exp(μ + ev_avantajı + hücum[ev]  + savunma[dep])
//   λ_dep = exp(μ +               hücum[dep] + savunma[ev])
//   P(x, y) = τ(x, y; λ, ρ) · Pois(x; λ_ev) · Pois(y; λ_dep)
//
// τ düzeltmesi 0-0, 1-0, 0-1, 1-1 skorlarının bağımsız Poisson'dan sapmasını yakalar.
// Ağırlık: w = exp(-ξ · gün) — yeni maçlar daha önemli. "savunma" yüksekse takım çok gol yer.
// Parametreler, Poisson log-olabilirliğinin koordinat-Newton yöntemiyle maksimize
// edilmesiyle bulunur (küçük bir L2/ridge cezası az maçlı takımları ortalamaya çeker).

const MAX_GOALS = 10;

export function fitDixonColes(matches, {
  refDate = new Date(),
  xi = 0.0019,       // günlük zaman azalımı (yarı ömür ≈ 1 yıl)
  xgWeight = 0,      // 0: sadece gol, 1: sadece şut-temelli xG vekili
  ridge = 1.0,       // hücum/savunma parametreleri için L2 cezası
  maxIter = 300,
} = {}) {
  const ref = new Date(refDate).getTime();
  const teams = [...new Set(matches.flatMap((m) => [m.home, m.away]))].sort();
  const idx = new Map(teams.map((t, i) => [t, i]));
  const n = teams.length;
  const rows = [];
  for (const m of matches) {
    const days = (ref - new Date(m.date).getTime()) / 86400000;
    if (days < 0) continue;
    const w = Math.exp(-xi * days);
    let x = m.hg, y = m.ag;
    if (xgWeight > 0 && m.xg) { x = (1 - xgWeight) * m.hg + xgWeight * m.xg.home; y = (1 - xgWeight) * m.ag + xgWeight * m.xg.away; }
    rows.push({ h: idx.get(m.home), a: idx.get(m.away), x, y, w, hg: m.hg, ag: m.ag });
  }
  if (rows.length < 20) throw new Error('Model için yeterli maç yok (en az 20).');

  const att = new Float64Array(n), def = new Float64Array(n);
  let W = 0, G = 0;
  for (const r of rows) { W += 2 * r.w; G += r.w * (r.x + r.y); }
  let mu = Math.log(G / W), home = 0.2;
  const lam = new Float64Array(rows.length), nu = new Float64Array(rows.length);
  const rates = () => {
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k];
      lam[k] = Math.exp(mu + home + att[r.h] + def[r.a]);
      nu[k] = Math.exp(mu + att[r.a] + def[r.h]);
    }
  };
  const g = new Float64Array(n), H = new Float64Array(n);
  for (let it = 0; it < maxIter; it++) {
    let maxStep = 0;
    // Hücum: her oranda tek bir hücum parametresi var → eşzamanlı Newton güvenli.
    rates(); g.fill(0); H.fill(0);
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k];
      g[r.h] += r.w * (r.x - lam[k]); H[r.h] += r.w * lam[k];
      g[r.a] += r.w * (r.y - nu[k]); H[r.a] += r.w * nu[k];
    }
    for (let i = 0; i < n; i++) { const s = (g[i] - ridge * att[i]) / (H[i] + ridge); att[i] += s; maxStep = Math.max(maxStep, Math.abs(s)); }
    // Savunma
    rates(); g.fill(0); H.fill(0);
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k];
      g[r.a] += r.w * (r.x - lam[k]); H[r.a] += r.w * lam[k];
      g[r.h] += r.w * (r.y - nu[k]); H[r.h] += r.w * nu[k];
    }
    for (let i = 0; i < n; i++) { const s = (g[i] - ridge * def[i]) / (H[i] + ridge); def[i] += s; maxStep = Math.max(maxStep, Math.abs(s)); }
    // Ev sahibi avantajı ve genel seviye
    rates();
    let gh = 0, hh = 0;
    for (let k = 0; k < rows.length; k++) { gh += rows[k].w * (rows[k].x - lam[k]); hh += rows[k].w * lam[k]; }
    home += gh / hh;
    rates();
    let gm = 0, hm = 0;
    for (let k = 0; k < rows.length; k++) { const r = rows[k]; gm += r.w * (r.x - lam[k] + r.y - nu[k]); hm += r.w * (lam[k] + nu[k]); }
    mu += gm / hm;
    maxStep = Math.max(maxStep, Math.abs(gh / hh), Math.abs(gm / hm));
    if (maxStep < 1e-7) break;
  }
  // Ortalamayı sıfıra çek (tanımlanabilirlik), farkı μ'ye aktar.
  const ma = att.reduce((s, v) => s + v, 0) / n, md = def.reduce((s, v) => s + v, 0) / n;
  for (let i = 0; i < n; i++) { att[i] -= ma; def[i] -= md; }
  mu += ma + md;

  // ρ: gerçek skorlar üzerinde τ log-olabilirliğini ızgara aramasıyla maksimize et.
  rates();
  let rho = 0, best = -Infinity;
  for (let r = -0.25; r <= 0.25001; r += 0.0025) {
    let ll = 0;
    for (let k = 0; k < rows.length; k++) {
      const t = tau(rows[k].hg, rows[k].ag, lam[k], nu[k], r);
      if (t <= 0) { ll = -Infinity; break; }
      ll += rows[k].w * Math.log(t);
    }
    if (ll > best) { best = ll; rho = r; }
  }

  const model = {
    teams, idx, att: [...att], def: [...def], mu, home, rho, xi, xgWeight, nMatches: rows.length,
    has: (t) => idx.has(t),
    rates(h, a) {
      const i = idx.get(h), j = idx.get(a);
      if (i === undefined || j === undefined) throw new Error(`Modelde olmayan takım: ${i === undefined ? h : a}`);
      // model.mu kullanılır: lig seviyesi düzeltmesi (predict.js) μ'yi sonradan değiştirebilir.
      return { home: Math.exp(model.mu + home + att[i] + def[j]), away: Math.exp(model.mu + att[j] + def[i]) };
    },
  };
  return model;
}

export function tau(x, y, l, m, rho) {
  if (x === 0 && y === 0) return 1 - l * m * rho;
  if (x === 0 && y === 1) return 1 + l * rho;
  if (x === 1 && y === 0) return 1 + m * rho;
  if (x === 1 && y === 1) return 1 - rho;
  return 1;
}

function poissonPmf(lambda, max) {
  const p = new Float64Array(max + 1);
  p[0] = Math.exp(-lambda);
  for (let k = 1; k <= max; k++) p[k] = (p[k - 1] * lambda) / k;
  return p;
}

/** Skor olasılık matrisi ve türetilmiş piyasalar (1X2, Alt/Üst, KG). */
export function scoreMatrix(lh, la, rho = 0, max = MAX_GOALS) {
  const ph = poissonPmf(lh, max), pa = poissonPmf(la, max);
  const M = [];
  let total = 0;
  for (let x = 0; x <= max; x++) {
    M.push([]);
    for (let y = 0; y <= max; y++) {
      const v = Math.max(0, tau(x, y, lh, la, rho) * ph[x] * pa[y]);
      M[x].push(v); total += v;
    }
  }
  let home = 0, draw = 0, away = 0, over25 = 0, btts = 0, over15 = 0, over35 = 0;
  const scores = [];
  for (let x = 0; x <= max; x++) for (let y = 0; y <= max; y++) {
    const p = (M[x][y] /= total);
    if (x > y) home += p; else if (x === y) draw += p; else away += p;
    if (x + y > 1.5) over15 += p;
    if (x + y > 2.5) over25 += p;
    if (x + y > 3.5) over35 += p;
    if (x > 0 && y > 0) btts += p;
    scores.push({ score: `${x}-${y}`, x, y, p });
  }
  scores.sort((a, b) => b.p - a.p);
  return { matrix: M, lambdaHome: lh, lambdaAway: la, home, draw, away, over15, over25, over35, btts, top: scores.slice(0, 6) };
}
