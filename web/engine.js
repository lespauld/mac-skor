// Tarayıcı içi hesaplama motoru: veri JSON'larını indirir, modeli tarayıcıda kurar.
// Sunucu gerekmez; site Cloudflare Pages gibi statik bir barındırmada çalışır.
import { buildContext, predictMatch, upcomingPredictions } from './src/predict.js';
import { standings, teamProfile } from './src/stats/team.js';
import { YELLOW_LIMITS } from './src/stats/player.js';
import { INTERVALS } from './src/stats/timing.js';

const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);
const roundObj = (o) => Object.fromEntries(Object.entries(o).map(([a, b]) => [a, typeof b === 'number' ? r3(b) : b]));

const jsonCache = new Map();
async function getJSON(url) {
  if (!jsonCache.has(url)) {
    jsonCache.set(url, fetch(url, { cache: 'no-cache' }).then((r) => {
      if (!r.ok) throw new Error(`Veri alınamadı (${r.status}): ${url}`);
      return r.json();
    }).catch((e) => { jsonCache.delete(url); throw e; }));
  }
  return jsonCache.get(url);
}

export const leagues = () => getJSON('data/index.json');
export const searchIndex = () => getJSON('data/search.json');

const ctxCache = new Map();
async function getCtx(lig) {
  if (!ctxCache.has(lig)) {
    ctxCache.set(lig, (async () => {
      const data = await getJSON(`data/${lig}.json`);
      // Modelin kurulması mobilde ~0.1-0.5 sn sürer; arayüzün çizilmesine fırsat ver.
      await new Promise((r) => setTimeout(r, 0));
      return { data, ctx: buildContext(data.matches) };
    })().catch((e) => { ctxCache.delete(lig); throw e; }));
  }
  return ctxCache.get(lig);
}

const slimPlayer = (p) => ({ name: p.name, team: p.team, pos: p.pos ?? null, apps: p.apps, starts: p.starts, minutes: p.minutes, goals: p.goals, pens: p.pens, assists: p.assists ?? 0, yellows: p.yellows, reds: p.reds, goalShare: r3(p.goalShare), suspension: p.suspension ?? null, missing: p.missing ?? null, yellowRisk: !!p.yellowRisk, unknown: !!p.unknown });
const slimTiming = (t) => t && { n: t.n, scored: t.scored, conceded: t.conceded, scoredShare: t.scoredShare.map(r3), concededShare: t.concededShare.map(r3), scoredFirstPct: r3(t.scoredFirstPct), avgFirstGoalMin: r3(t.avgFirstGoalMin), firstHalfScored: r3(t.firstHalfScored), firstHalfConceded: r3(t.firstHalfConceded) };
const slimRef = (r) => r && { name: r.name, n: r.n, goalsPM: r3(r.goalsPM), cardsPM: r3(r.cardsPM), reds: r.reds, pensPM: r3(r.pensPM), homeWinPct: r3(r.homeWinPct), goalFactor: r3(r.goalFactor), cardsShrunk: r3(r.cardsShrunk) };
function slimPred(r, full = false) {
  const o = {
    homeTeam: r.homeTeam, awayTeam: r.awayTeam,
    p: { home: r.home, draw: r.draw, away: r.away },
    lambda: { home: r.lambdaHome, away: r.lambdaAway }, base: r.base,
    over15: r.over15, over25: r.over25, over35: r.over35, btts: r.btts,
    top: r.top.map((s) => ({ score: s.score, p: s.p })),
    predicted: { score: r.predicted.score, p: r.predicted.p },
    surprise: r.surprise ? { score: r.surprise.score, p: r.surprise.p, reason: r.surprise.reason, alts: r.surprise.alts.map((a) => ({ score: a.score, p: a.p, reason: a.reason })) } : null,
    referee: slimRef(r.referee), expCards: r.expCards, notes: r.notes,
    absences: { home: r.absences.home.map(slimPlayer), away: r.absences.away.map(slimPlayer) },
    ht: r.timing.ht, ht05: r.timing.ht05, ht15: r.timing.ht15, sh05: r.timing.sh05,
    odds: r.odds, market: r.market, combined: r.combined,
  };
  if (full) {
    o.matrix = r.matrix.slice(0, 7).map((row) => row.slice(0, 7));
    o.profiles = { home: roundObj(r.profiles.home), away: roundObj(r.profiles.away) };
    o.timing = { intervals: r.timing.intervals, htft: r.timing.htft, firstGoal: r.timing.firstGoal, htLambda: r.timing.htLambda, teams: { home: slimTiming(r.timingTeams.home), away: slimTiming(r.timingTeams.away) } };
  }
  return o;
}
const matchRow = (m) => ({ date: m.date, home: m.home, away: m.away, hg: m.hg, ag: m.ag, referee: m.referee ?? null, week: m.week ?? null, stats: m.stats, cards: m.cards, xg: m.xg });

export async function overview(lig, days = 10) {
  const { data, ctx } = await getCtx(lig);
  const M = ctx.model;
  const st = standings(ctx.seasonMatches).map((s, i) => {
    const k = M.idx.get(s.team);
    return { rank: i + 1, ...s, att: Math.exp(M.att[k]), def: Math.exp(M.def[k]), power: Math.exp(M.att[k] - M.def[k]) };
  });
  return {
    league: lig, name: data.name, updatedAt: data.updatedAt, season: ctx.season,
    model: { matches: M.nMatches, homeAdv: Math.exp(M.home), rho: M.rho, xgWeight: M.xgWeight },
    avg: ctx.avg,
    teams: st.map((s) => s.team).sort((a, b) => a.localeCompare(b, 'tr')),
    referees: [...ctx.refs.values()].sort((a, b) => b.n - a.n).map(slimRef),
    standings: st,
    upcoming: upcomingPredictions(data.matches, ctx, days).map(({ m, r }) => ({ date: m.date, home: m.home, away: m.away, referee: m.referee ?? null, week: m.week ?? null, pred: r ? slimPred(r) : null })),
    recent: ctx.seasonMatches.slice(-12).reverse().map(matchRow),
    suspensions: ctx.players.filter((p) => p.suspension).map(slimPlayer),
    missing: ctx.players.filter((p) => p.missing && !p.suspension).map(slimPlayer),
    yellowLimit: YELLOW_LIMITS[lig] ?? 5,
    timingLeague: { share: ctx.timingLeague.share.map(r3), goals: ctx.timingLeague.goals, n: ctx.timingLeague.n, intervals: INTERVALS },
    hasOdds: data.matches.some((m) => m.odds),
  };
}

export async function predict(lig, { ev, dep, hakem, eksikEv = [], eksikDep = [], ceza = true, hakemEtki = true }) {
  const { data, ctx } = await getCtx(lig);
  if (!ctx.model.has(ev) || !ctx.model.has(dep)) throw new Error('Takım modelde yok.');
  const next = data.matches.filter((m) => m.status === 'NS' && m.home === ev && m.away === dep).sort((a, b) => a.date.localeCompare(b.date))[0];
  const r = predictMatch(ctx, ev, dep, { referee: hakem || undefined, absentHome: eksikEv, absentAway: eksikDep, autoSuspensions: ceza, autoMissing: ceza, useReferee: hakemEtki, odds: next?.odds, pi: next?.pi });
  const h2h = data.matches.filter((m) => m.status === 'FT' && ((m.home === ev && m.away === dep) || (m.home === dep && m.away === ev))).slice(-6).reverse().map(matchRow);
  return { ...slimPred(r, true), h2h };
}

export async function team(lig, name) {
  const { ctx } = await getCtx(lig);
  const k = ctx.model.idx.get(name);
  if (k === undefined) throw new Error('Takım bulunamadı.');
  return {
    team: name,
    profile: roundObj(teamProfile(ctx.seasonMatches, name, 99)),
    att: Math.exp(ctx.model.att[k]), def: Math.exp(ctx.model.def[k]),
    matches: ctx.seasonMatches.filter((m) => m.home === name || m.away === name).reverse().map(matchRow),
    players: ctx.players.filter((p) => p.team === name && (p.apps > 0 || p.suspension || p.missing)).sort((a, b) => b.minutes - a.minutes).map(slimPlayer),
    yellowLimit: YELLOW_LIMITS[lig] ?? 5,
    timing: slimTiming(ctx.timing(name)), timingLeague: ctx.timingLeague.share.map(r3), intervals: INTERVALS,
  };
}

/** Önceden (derleme sırasında) hesaplanmış geriye dönük test sonuçları. */
export const backtests = (lig) => getJSON(`data/${lig}.backtest.json`);

// ---------------- Kupon oluşturucu ----------------
export const MARKETS = {
  ms: { label: 'Maç sonucu (1/X/2)' },
  cs: { label: 'Çifte şans (1X/X2/12)' },
  au15: { label: 'Alt/Üst 1.5' },
  au25: { label: 'Alt/Üst 2.5' },
  au35: { label: 'Alt/Üst 3.5' },
  kg: { label: 'Karşılıklı gol (Var/Yok)' },
  iy: { label: 'İlk yarı sonucu' },
  iyau: { label: 'İlk yarı 0.5/1.5 Alt/Üst' },
  iyms: { label: 'İY/MS' },
  skor: { label: 'Doğru skor (en olası tek skor)' },
  surpriz: { label: 'Sürpriz skor (yüksek oran)' },
};

// İddaa oranı olan seçimlerde olasılık = model ile piyasanın birleşimi (useMarket açıkken).
function selections(r, useMarket) {
  const out = [];
  const C = useMarket && r.combined ? r.combined : null;
  const O = r.odds ?? {};
  const add = (market, pick, p, odd) => out.push({ market, pick, p, model: p, odd: odd ?? null });
  if (C) {
    const add2 = (market, pick, model, comb, odd) => out.push({ market, pick, p: comb ?? model, model, odd: odd ?? null });
    add2('ms', 'MS 1', r.home, C.home, O.ms?.[0]); add2('ms', 'MS X', r.draw, C.draw, O.ms?.[1]); add2('ms', 'MS 2', r.away, C.away, O.ms?.[2]);
    add2('cs', 'ÇŞ 1-X', r.home + r.draw, C.home + C.draw, O.cs?.[0]); add2('cs', 'ÇŞ X-2', r.draw + r.away, C.draw + C.away, O.cs?.[2]); add2('cs', 'ÇŞ 1-2', r.home + r.away, C.home + C.away, O.cs?.[1]);
    add2('au15', '1.5 Üst', r.over15, C.over15, O.au15?.[1]); add2('au15', '1.5 Alt', 1 - r.over15, 1 - C.over15, O.au15?.[0]);
    add2('au25', '2.5 Üst', r.over25, C.over25, O.au25?.[1]); add2('au25', '2.5 Alt', 1 - r.over25, 1 - C.over25, O.au25?.[0]);
    add2('au35', '3.5 Üst', r.over35, C.over35, O.au35?.[1]); add2('au35', '3.5 Alt', 1 - r.over35, 1 - C.over35, O.au35?.[0]);
    add2('kg', 'KG Var', r.btts, C.btts, O.kg?.[0]); add2('kg', 'KG Yok', 1 - r.btts, 1 - C.btts, O.kg?.[1]);
    const H = C.ht ?? r.timing.ht;
    add2('iy', 'İY 1', r.timing.ht.home, H.home, O.iy?.[0]); add2('iy', 'İY X', r.timing.ht.draw, H.draw, O.iy?.[1]); add2('iy', 'İY 2', r.timing.ht.away, H.away, O.iy?.[2]);
  } else {
    add('ms', 'MS 1', r.home); add('ms', 'MS X', r.draw); add('ms', 'MS 2', r.away);
    add('cs', 'ÇŞ 1-X', r.home + r.draw); add('cs', 'ÇŞ X-2', r.draw + r.away); add('cs', 'ÇŞ 1-2', r.home + r.away);
    add('au15', '1.5 Üst', r.over15); add('au15', '1.5 Alt', 1 - r.over15);
    add('au25', '2.5 Üst', r.over25); add('au25', '2.5 Alt', 1 - r.over25);
    add('au35', '3.5 Üst', r.over35); add('au35', '3.5 Alt', 1 - r.over35);
    add('kg', 'KG Var', r.btts); add('kg', 'KG Yok', 1 - r.btts);
    add('iy', 'İY 1', r.timing.ht.home); add('iy', 'İY X', r.timing.ht.draw); add('iy', 'İY 2', r.timing.ht.away);
  }
  add('iyau', 'İY 0.5 Üst', r.timing.ht05); add('iyau', 'İY 0.5 Alt', 1 - r.timing.ht05);
  if (C) { out.push({ market: 'iyau', pick: 'İY 1.5 Üst', p: C.ht15, model: r.timing.ht15, odd: O.iy15?.[1] ?? null }, { market: 'iyau', pick: 'İY 1.5 Alt', p: 1 - C.ht15, model: 1 - r.timing.ht15, odd: O.iy15?.[0] ?? null }); }
  else { add('iyau', 'İY 1.5 Üst', r.timing.ht15); add('iyau', 'İY 1.5 Alt', 1 - r.timing.ht15); }
  const L = ['1', 'X', '2'];
  let best = null;
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) if (!best || r.timing.htft[a][b] > best.p) best = { p: r.timing.htft[a][b], pick: `İY/MS ${L[a]}/${L[b]}` };
  add('iyms', best.pick, best.p);
  add('skor', `Skor ${r.top[0].score}`, r.top[0].p);
  if (r.surprise) add('surpriz', `Sürpriz skor ${r.surprise.score}`, r.surprise.p);
  return out;
}

const matchKey = (lig, m) => `${lig}|${m.home}|${m.away}|${m.date.slice(0, 10)}`;

/** Ağırlıklı rastgele seçim (ağırlık w(x)); seçilen öğe diziden çıkarılır. */
function drawWeighted(arr, w) {
  const ws = arr.map(w), tot = ws.reduce((s, x) => s + x, 0);
  let u = Math.random() * tot, i = 0;
  while (u > ws[i] && i < arr.length - 1) { u -= ws[i]; i++; }
  return arr.splice(i, 1)[0];
}
/**
 * @param {object} o
 * @param {string[]} o.leagues
 * @param {number} o.days       kaç gün ilerisi
 * @param {number} o.count      maç sayısı
 * @param {string[]} o.markets  izin verilen piyasalar (MARKETS anahtarları)
 * @param {number} [o.minOdd=1] seçim başına en düşük adil oran (çok düşük oranlı seçimleri ele)
 * @param {boolean} [o.vary=false] farklı kupon üret: geniş aday havuzundan, her maç için en iyi
 *        iki seçimden biri olasılıkla ağırlıklı rastgele seçilir
 * @param {object[]} [o.locked=[]] sabitlenmiş ("tut") seçimler: kuponda aynen kalır
 * @param {string[]} [o.avoid=[]]  mümkünse tekrar getirilmeyecek maç anahtarları (önceki kupon)
 * @param {number|null} [o.target=null] hedef toplam oran: kupon bu orana olabildiğince yaklaşır, aşmaz.
 *        Verildiğinde seçim başı oran hedeften türetilir (minOdd yok sayılır). count=0 → maç sayısı otomatik.
 */
export async function coupon({ leagues: ligs, days, count, markets, minOdd = 1, vary = false, useMarket = true, locked = [], avoid = [], target = null }) {
  if (target && target > 1) return targetCoupon({ ligs, days, count, markets, vary, useMarket, locked, avoid, target });
  const cands = [];
  let scanned = 0;
  const lockedKeys = new Set(locked.map((p) => p.key));
  for (const lig of ligs) {
    let o;
    try { o = await getCtx(lig); } catch { continue; }
    for (const { m, r } of upcomingPredictions(o.data.matches, o.ctx, days)) {
      if (!r) continue;
      scanned++;
      const key = matchKey(lig, m);
      if (lockedKeys.has(key)) continue;
      const opts = selections(r, useMarket).filter((s) => markets.includes(s.market) && 1 / s.p >= minOdd);
      if (!opts.length) continue;
      opts.sort((a, b) => b.p - a.p);
      cands.push({ key, league: lig, leagueName: o.data.name, date: m.date, home: m.home, away: m.away, referee: m.referee ?? null, opts });
    }
  }
  const need = Math.max(0, count - locked.length);
  const asPick = (c, s) => ({ key: c.key, league: c.league, leagueName: c.leagueName, date: c.date, home: c.home, away: c.away, referee: c.referee, ...s, alt: c.opts.filter((x) => x !== s).slice(0, 2) });
  let fresh;
  // Sürpriz skorun olasılığı (%3-8) diğer türlerin çok altında kaldığından olasılık sırasında hiç
  // seçilmez. Sürpriz skor başka türlerle birlikte seçildiyse kupona bir sürpriz skor ayrılır.
  const withSurprise = markets.includes('surpriz') && markets.length > 1 && need > 0 && !locked.some((p) => p.market === 'surpriz');
  if (withSurprise) {
    const sc = cands.map((c) => ({ c, s: c.opts.find((s) => s.market === 'surpriz') })).filter((x) => x.s);
    if (sc.length) {
      sc.sort((a, b) => b.s.p - a.s.p);
      const pick = vary ? drawWeighted(sc.slice(0, 6), (x) => x.s.p) : sc[0];
      locked = [...locked, { ...asPick(pick.c, pick.s), autoSurprise: true }];
      const i = cands.indexOf(pick.c); cands.splice(i, 1);
    }
  }
  const need2 = Math.max(0, count - locked.length);
  for (const c of cands) c.opts = c.opts.filter((s) => s.market !== 'surpriz' || !withSurprise); // en fazla bir sürpriz
  if (!vary) {
    fresh = [...cands].filter((c) => c.opts.length).sort((a, b) => b.opts[0].p - a.opts[0].p).slice(0, need2).map((c) => asPick(c, c.opts[0]));
  } else {
    // Önceki kupondaki (tutulmayan) maçlar, yeterli aday varsa havuz dışında kalır.
    const avoidSet = new Set(avoid);
    let base = cands.filter((c) => !avoidSet.has(c.key));
    if (base.length < need2) base = cands;
    // Havuz: her maçın her bahis türündeki en iyi seçimi; olasılığa göre ilk max(6N, 40) seçenek.
    const bestPerMarket = (c) => { const seen = new Set(); return c.opts.filter((s) => !seen.has(s.market) && seen.add(s.market)); };
    const pool = base.flatMap((c) => bestPerMarket(c).map((s) => ({ c, s }))).sort((a, b) => b.s.p - a.s.p).slice(0, Math.max(need2 * 6, 40));
    // Tür çeşitliliği: kuponda zaten olan bir bahis türünün ağırlığı her tekrar için yarıya iner.
    const used = {};
    for (const p of locked) used[p.market] = (used[p.market] ?? 0) + 1;
    fresh = [];
    while (fresh.length < need2 && pool.length) {
      const { c, s } = drawWeighted(pool, (x) => x.s.p * 0.5 ** (used[x.s.market] ?? 0));
      fresh.push(asPick(c, s));
      used[s.market] = (used[s.market] ?? 0) + 1;
      for (let i = pool.length - 1; i >= 0; i--) if (pool[i].c === c) pool.splice(i, 1); // maç başına tek seçim
    }
  }
  return finish(locked, fresh, scanned, cands.length + locked.length);
}

function finish(locked, fresh, scanned, candidates, extra = {}) {
  const picks = [...locked.map((p) => ({ ...p, locked: true })), ...fresh.map((p) => ({ ...p, locked: false }))].sort((a, b) => a.date.localeCompare(b.date));
  const total = picks.reduce((s, c) => s * c.p, 1);
  const allOdds = picks.length && picks.every((c) => c.odd);
  return { picks, total, fairOdd: picks.length ? 1 / total : null, bookOdd: allOdds ? picks.reduce((s, c) => s * c.odd, 1) : null, couponOdd: picks.reduce((s, c) => s * oddOf(c), 1), scanned, candidates, ...extra };
}

/** Kuponda kullanılan oran: iddaa oranı varsa o, yoksa modelin adil oranı (1 ÷ olasılık). */
export const oddOf = (s) => s.odd ?? 1 / s.p;
/** Hedef orana göre otomatik maç sayısı: seçim başı ≈ 1.5 oran (yüksek olasılıklı seçimler). */
export const autoCount = (target) => Math.max(1, Math.round(Math.log(target) / Math.log(1.5)));

/**
 * Hedef oranlı kupon. Toplam oran ≤ hedef olacak şekilde, her adımda kalan oran bütçesini kalan
 * maç sayısına eşit bölerek seçim başı hedef oran bulunur ve ona en yakın seçim alınır.
 * Adil oranlarda toplam olasılık = 1 ÷ toplam oran olduğundan, aynı toplam oranda olasılığı artıran
 * tek şey iddaa oranının modelin adil oranından yüksek olmasıdır (değer): bu seçimler öne alınır.
 */
async function targetCoupon({ ligs, days, count, markets, vary, useMarket, locked, avoid, target }) {
  const cands = [];
  let scanned = 0;
  const lockedKeys = new Set(locked.map((p) => p.key));
  for (const lig of ligs) {
    let o;
    try { o = await getCtx(lig); } catch { continue; }
    for (const { m, r } of upcomingPredictions(o.data.matches, o.ctx, days)) {
      if (!r) continue;
      scanned++;
      const key = matchKey(lig, m);
      if (lockedKeys.has(key)) continue;
      const opts = selections(r, useMarket).filter((s) => markets.includes(s.market) && oddOf(s) > 1.01);
      if (!opts.length) continue;
      opts.sort((a, b) => b.p - a.p);
      cands.push({ key, league: lig, leagueName: o.data.name, date: m.date, home: m.home, away: m.away, referee: m.referee ?? null, opts });
    }
  }
  const N = count > 0 ? count : autoCount(target) + locked.length;
  const need = Math.max(0, N - locked.length);
  let R = Math.log(target) - locked.reduce((s, p) => s + Math.log(oddOf(p)), 0); // kalan log-oran bütçesi
  const avoidSet = new Set(avoid);
  let pool = cands.filter((c) => !avoidSet.has(c.key));
  if (pool.length < need) pool = cands;
  const used = {};
  for (const p of locked) used[p.market] = (used[p.market] ?? 0) + 1;
  const fresh = [];
  const MIN_LOG = Math.log(1.03);
  while (fresh.length < need && pool.length && R > MIN_LOG / 2) {
    const m = need - fresh.length, ideal = R / m;
    const cap = R - (m - 1) * MIN_LOG; // sonraki maçlara da yer kalsın
    const scored = [];
    for (const c of pool) for (const s of c.opts) {
      const lo = Math.log(oddOf(s));
      if (lo > cap + 1e-9) continue;
      const value = Math.log(s.p * oddOf(s)); // >0: iddaa oranı modelin adil oranından yüksek
      const score = Math.abs(lo - ideal) / Math.max(ideal, 0.1) - 0.5 * value + (vary ? 0.15 * (used[s.market] ?? 0) : 0.02 * (used[s.market] ?? 0));
      scored.push({ c, s, score, lo });
    }
    if (!scored.length) break;
    scored.sort((a, b) => a.score - b.score);
    const pick = vary ? drawWeighted(scored.slice(0, 8), (x) => Math.exp(-4 * (x.score - scored[0].score))) : scored[0];
    fresh.push({ key: pick.c.key, league: pick.c.league, leagueName: pick.c.leagueName, date: pick.c.date, home: pick.c.home, away: pick.c.away, referee: pick.c.referee, ...pick.s, alt: pick.c.opts.filter((x) => x !== pick.s).slice(0, 2) });
    R -= pick.lo;
    used[pick.s.market] = (used[pick.s.market] ?? 0) + 1;
    pool = pool.filter((c) => c !== pick.c);
  }
  const maxOdd = Math.max(1, ...cands.flatMap((c) => c.opts.map(oddOf)));
  return finish(locked, fresh, scanned, cands.length + locked.length, { target, perPick: need ? Math.exp((Math.log(target) - locked.reduce((s, p) => s + Math.log(oddOf(p)), 0)) / need) : null, maxOdd, wanted: N });
}

// ---------------- Dönem raporu ----------------
/** Türkiye saatine göre takvim günü (YYYY-MM-DD). */
export const trDay = (d) => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
const outcomeOf = (a, b) => (a > b ? '1' : a === b ? 'X' : '2');
const brier = (p, y) => (p - (y ? 1 : 0)) ** 2;

/**
 * Seçilen dönemdeki maçların maç öncesi tahminleri ile gerçekleşen sonuçları.
 * Her maç günü için model yalnızca o günden (TR saatiyle 00:00) önceki maçlarla yeniden kurulur;
 * yani tahminler maç öncesinde bilinenlerle yapılmıştır (sitenin şu anki model sürümüyle).
 * @param {{leagues: string[], from: string, to: string, onProgress?: (s: string) => void}} o  from/to: YYYY-MM-DD
 */
export async function report({ leagues: ligs, from, to, onProgress = () => {} }) {
  const rows = [];
  for (const lig of ligs) {
    let data;
    try { data = await getJSON(`data/${lig}.json`); } catch { continue; }
    const inRange = data.matches.filter((m) => { const d = trDay(m.date); return d >= from && d <= to; }).sort((a, b) => a.date.localeCompare(b.date));
    if (!inRange.length) continue;
    const days = [...new Set(inRange.map((m) => trDay(m.date)))];
    for (const day of days) {
      onProgress(`${data.name}: ${day} için model kuruluyor…`);
      await new Promise((r) => setTimeout(r, 0)); // arayüz güncellensin
      let ctx;
      try { ctx = buildContext(data.matches, { asOf: new Date(`${day}T00:00:00+03:00`), league: lig }); } catch { continue; }
      for (const m of inRange.filter((x) => trDay(x.date) === day)) {
        if (!ctx.model.has(m.home) || !ctx.model.has(m.away)) continue;
        const r = predictMatch(ctx, m.home, m.away, { referee: m.referee ?? undefined, odds: m.odds, pi: m.pi });
        const done = m.status === 'FT' && Number.isFinite(m.hg);
        const fav = [['1', r.home], ['X', r.draw], ['2', r.away]].sort((a, b) => b[1] - a[1])[0];
        const nv = (arr) => (arr ? (1 / arr[1]) / (1 / arr[0] + 1 / arr[1]) : null); // [Alt,Üst] → Üst
        rows.push({
          league: lig, leagueName: data.name, date: m.date, home: m.home, away: m.away, done, status: m.status, hg: done ? m.hg : null, ag: done ? m.ag : null,
          pred: r.predicted.score, top: r.top[0].score, sur: r.surprise?.score ?? null, fav: fav[0], favP: fav[1],
          p1: r.home, px: r.draw, p2: r.away, o25: r.over25, btts: r.btts, lam: r.lambdaHome + r.lambdaAway,
          mo25: nv(m.odds?.au25), mbtts: m.odds?.kg ? (1 / m.odds.kg[0]) / (1 / m.odds.kg[0] + 1 / m.odds.kg[1]) : null,
        });
      }
    }
  }
  return { from, to, rows, summary: reportSummary(rows), byLeague: [...new Set(rows.map((x) => x.league))].map((l) => ({ league: l, name: rows.find((x) => x.league === l).leagueName, ...reportSummary(rows.filter((x) => x.league === l)) })), market: marketCompare(rows) };
}

function reportSummary(rows) {
  const d = rows.filter((x) => x.done), n = d.length, c = (f) => d.filter(f).length;
  if (!n) return { n: 0, total: rows.length };
  let rps = 0, b25 = 0, bkg = 0;
  for (const x of d) {
    const o = outcomeOf(x.hg, x.ag), c1 = x.p1 - (o === '1'), c2 = x.p1 + x.px - (o !== '2');
    rps += (c1 * c1 + c2 * c2) / 2; b25 += brier(x.o25, x.hg + x.ag > 2.5); bkg += brier(x.btts, x.hg > 0 && x.ag > 0);
  }
  const sc = (x) => `${x.hg}-${x.ag}`;
  return {
    n, total: rows.length,
    outcome: c((x) => x.fav === outcomeOf(x.hg, x.ag)), exact: c((x) => x.pred === sc(x)), sur: c((x) => x.sur === sc(x)),
    either: c((x) => x.pred === sc(x) || x.sur === sc(x)),
    o25: c((x) => (x.o25 >= 0.5) === (x.hg + x.ag > 2.5)), btts: c((x) => (x.btts >= 0.5) === (x.hg > 0 && x.ag > 0)),
    draws: c((x) => x.hg === x.ag), overs: c((x) => x.hg + x.ag > 2.5), bttsYes: c((x) => x.hg > 0 && x.ag > 0),
    goalsPred: d.reduce((s, x) => s + x.lam, 0) / n, goals: d.reduce((s, x) => s + x.hg + x.ag, 0) / n,
    rps: rps / n, b25: b25 / n, bkg: bkg / n,
  };
}

function marketCompare(rows) {
  const one = (key, mkey, actual) => {
    const g = rows.filter((x) => x.done && x[mkey] != null), n = g.length;
    if (!n) return null;
    let model = 0, mkt = 0, bm = 0, bk = 0;
    for (const x of g) { const y = actual(x); model += (x[key] >= 0.5) === y; mkt += (x[mkey] >= 0.5) === y; bm += brier(x[key], y) / n; bk += brier(x[mkey], y) / n; }
    return { n, model, market: mkt, bModel: bm, bMarket: bk };
  };
  return { o25: one('o25', 'mo25', (x) => x.hg + x.ag > 2.5), btts: one('btts', 'mbtts', (x) => x.hg > 0 && x.ag > 0) };
}
