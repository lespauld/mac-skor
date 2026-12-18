// İleriye doğru (walk-forward) geriye dönük test: her maç günü için model sadece
// o günden ÖNCEKİ verilerle kurulur, sonra o günün maçları tahmin edilir.
import { buildContext, predictMatch } from './predict.js';
import { played } from './util.js';
import { halfTimeScore } from './stats/timing.js';

function metrics(preds) {
  let ll = 0, brier = 0, rps = 0, acc = 0, exact = 0, scoreLL = 0, scoreN = 0;
  for (const p of preds) {
    const o = p.hg > p.ag ? 0 : p.hg === p.ag ? 1 : 2;
    const pr = [p.home, p.draw, p.away].map((x) => Math.max(x, 1e-6));
    ll += -Math.log(pr[o]);
    brier += pr.reduce((s, x, i) => s + (x - (i === o ? 1 : 0)) ** 2, 0);
    const c1 = pr[0] - (o === 0 ? 1 : 0), c2 = pr[0] + pr[1] - (o <= 1 ? 1 : 0);
    rps += (c1 * c1 + c2 * c2) / 2;
    if (pr.indexOf(Math.max(...pr)) === o) acc++;
    if (p.topScore === `${p.hg}-${p.ag}`) exact++;
    if (p.scoreP != null) { scoreLL += -Math.log(Math.max(p.scoreP, 1e-6)); scoreN++; }
  }
  const n = preds.length || 1;
  return { n: preds.length, logLoss: ll / n, brier: brier / n, rps: rps / n, accuracy: acc / n, exact: exact / n, scoreLogLoss: scoreN ? scoreLL / scoreN : NaN };
}

/**
 * @param {object[]} matches tüm veri seti
 * @param {object} o
 * @param {number} [o.season] test edilecek sezon (varsayılan: en son)
 * @param {number} [o.skipRounds=5] sezonun ilk N haftası test dışı (veri az)
 */
export function backtest(matches, { season, skipRounds = 5, log = () => {} } = {}) {
  const all = played(matches);
  season ??= Math.max(...all.map((m) => m.season ?? 0));
  const seasonMs = all.filter((m) => m.season === season).sort((a, b) => a.date.localeCompare(b.date));
  const teamsN = new Set(seasonMs.flatMap((m) => [m.home, m.away])).size;
  const test = seasonMs.slice(Math.floor((skipRounds * teamsN) / 2));
  const days = [...new Set(test.map((m) => m.date.slice(0, 10)))];

  const variants = {
    'Temel (sadece gol)': { xgWeight: 0, ref: false, susp: false },
    '+ Şut/xG vekili': { xgWeight: 0.3, ref: false, susp: false },
    '+ Hakem': { xgWeight: 0.3, ref: true, susp: false },
    '+ Hakem + Ceza': { xgWeight: 0.3, ref: true, susp: true },
    '+ Hakem + Oyuncu durumu': { xgWeight: 0.3, ref: true, susp: true, missing: true },
  };
  const out = Object.fromEntries(Object.keys(variants).map((k) => [k, []]));
  const baseline = [], htModel = [], htBase = [];
  let di = 0;
  for (const day of days) {
    const asOf = new Date(day + 'T00:00:00Z');
    const todays = test.filter((m) => m.date.slice(0, 10) === day);
    const ctxs = {};
    for (const [name, v] of Object.entries(variants)) {
      ctxs[v.xgWeight] ??= buildContext(matches, { asOf, xgWeight: v.xgWeight });
      const ctx = ctxs[v.xgWeight];
      for (const m of todays) {
        if (!ctx.model.has(m.home) || !ctx.model.has(m.away)) continue;
        const r = predictMatch(ctx, m.home, m.away, { referee: m.referee, useReferee: v.ref, autoSuspensions: v.susp, autoMissing: !!v.missing, pi: m.pi });
        const sp = r.matrix[Math.min(m.hg, 10)]?.[Math.min(m.ag, 10)];
        out[name].push({ home: r.home, draw: r.draw, away: r.away, hg: m.hg, ag: m.ag, topScore: r.predicted.score, scoreP: sp });
        if (v.missing) { const ht = halfTimeScore(m); if (ht) htModel.push({ ...r.timing.ht, hg: ht.hg, ag: ht.ag, topScore: null, scoreP: null }); }
      }
    }
    // Basit taban çizgisi: önceki maçlardaki ev/beraberlik/deplasman frekansları.
    const prev = all.filter((m) => new Date(m.date) < asOf).slice(-600);
    const f = [0, 0, 0];
    for (const m of prev) f[m.hg > m.ag ? 0 : m.hg === m.ag ? 1 : 2]++;
    const fh = [0, 0, 0]; let nh = 0;
    for (const m of prev) { const ht = halfTimeScore(m); if (ht) { fh[ht.hg > ht.ag ? 0 : ht.hg === ht.ag ? 1 : 2]++; nh++; } }
    for (const m of todays) { const ht = halfTimeScore(m); if (ht && nh) htBase.push({ home: fh[0] / nh, draw: fh[1] / nh, away: fh[2] / nh, hg: ht.hg, ag: ht.ag, topScore: null, scoreP: null }); }
    for (const m of todays) baseline.push({ home: f[0] / prev.length, draw: f[1] / prev.length, away: f[2] / prev.length, hg: m.hg, ag: m.ag, topScore: '1-1', scoreP: null });
    if (++di % 10 === 0) log(`  ${di}/${days.length} gün işlendi`);
  }
  const res = { season, nTest: test.length, withReferee: test.filter((m) => m.referee).length, rows: {} };
  res.rows['Taban (frekans)'] = metrics(baseline);
  for (const k of Object.keys(out)) res.rows[k] = metrics(out[k]);
  // İlk yarı sonucu (gol dakikalarından türetilen İY skoru ile)
  res.htRows = { 'İY taban (frekans)': metrics(htBase), 'İY model (zamanlama)': metrics(htModel) };
  return res;
}
