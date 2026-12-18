// Tahmin motoru: Dixon-Coles temel oranlarını hakem ve oyuncu durumuyla düzeltir; gol
// zamanlaması (İY, İY/MS, dakika aralıkları) ve iddaa piyasasıyla birleşik olasılık üretir.
// Not: Bu modül ve bağımlılıkları hem Node'da hem tarayıcıda çalışır (node:* içe aktarımı yok).
import { fitDixonColes, scoreMatrix } from './models/dixonColes.js';
import { fitShotXg, applyShotXg, teamProfile } from './stats/team.js';
import { leagueAverages, refereeProfiles } from './stats/referee.js';
import { playerTable, absenceFactor, defenceFactor } from './stats/player.js';
import { leagueTiming, teamTiming, timingMarkets } from './stats/timing.js';
import { impliedProbs, blend, MARKET_WEIGHT } from './stats/market.js';
import { normalize, played } from './util.js';

// levelK: bu sezonun gol seviyesine uyum (40 maçlık ön bilgi). Geriye dönük testte İtalya ve
// Almanya'da (bu sezon gol ortalaması belirgin artan ligler) skor log-loss'u iyileştirdi.
// totalK: toplam gol beklentisinin lig ortalamasına daraltılması (1 = yok). 9 lig, 2 sezon geriye
// dönük testte model düşük gollü maçları fazla kesin söylüyordu ("%30 Üst" denen maçların %51'i Üst
// bitti). k=0.5 iki sezonda da 2.5 Alt/Üst, KG ve skor log-loss'unu iyileştirdi; 1X2 değişmedi.
export const DEFAULTS = { xgWeight: 0.3, xi: 0.0019, levelK: 40, totalK: 0.5 };

// Pi-rating harmanlaması (stats/ratings.js): beklenen gol farkı, Dixon-Coles'unkinden pi-rating'inkine
// doğru bu oranda kaydırılır; toplam gol değişmez. Pi-rating tüm ligler + Avrupa kupaları birlikte
// hesaplandığı için farklı liglerin takımlarını aynı ölçekte karşılaştırır. Geriye dönük test
// (12 lig, ayar 2025'te, doğrulama 2026'da): Avrupa kupalarında 1X2 RPS 0.2199 → 0.2120, log-loss
// 1.007 → 0.978; iç liglerde kazanç çok küçük (RPS 0.2081 → 0.2076). İki takımın da en az
// PI_MIN_N maçı yoksa uygulanmaz.
export const PI_WEIGHT = { league: 0.1, cup: 0.3 };
export const PI_MIN_N = 10;
const isCup = (league) => typeof league === 'string' && league.startsWith('uefa.');

/**
 * Tahmini skor. Tek tek skorlar içinde en olası olanı (mod) Poisson'da neredeyse her zaman
 * 1-0 / 1-1 / 0-0 gibi düşük skordur: 3 gol beklenen maçta bile tek başına en olası skor 1-1'dir,
 * çünkü olasılık çok sayıda gollü skora bölünür. Bu yüzden ana tahmin şöyle seçilir:
 *   1) en olası sonuç (1 / X / 2),
 *   2) toplam gol = beklenen gole en yakın iki tam sayıdan biri (beraberlikte en yakın çift sayı),
 *   3) bu ikisine uyan skorlar içinde en olası olanı.
 * Geriye dönük testte (6 lig) tam skor isabeti moda yakın (%11 / %12), 1X2 ile her zaman
 * tutarlı ve gol sayısı gerçek maçlara benzer dağılımda.
 */
export function typicalScore(res) {
  const lh = res.lambdaHome, la = res.lambdaAway, M = res.matrix;
  const fav = res.home >= res.draw && res.home >= res.away ? 0 : res.away >= res.draw ? 2 : 1;
  const L = lh + la;
  // Beklenen gole en yakın iki toplam (ör. 2.4 → 2 ve 3); beraberlikte en yakın çift sayı.
  const totals = fav === 1 ? [2 * Math.round(L / 2)] : [Math.max(1, Math.floor(L)), Math.max(1, Math.ceil(L))];
  let best = null;
  for (const T of new Set(totals)) for (let a = 0; a <= T; a++) {
    const b = T - a, o = a > b ? 0 : a === b ? 1 : 2;
    if (o !== fav) continue;
    const p = M[a]?.[b] ?? 0;
    if (!best || p > best.p) best = { score: `${a}-${b}`, hg: a, ag: b, p };
  }
  return best ?? { ...res.top[0], hg: res.top[0].x, ag: res.top[0].y };
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/**
 * Sürpriz skor: en olası 3 skorun ve tahmini skorun dışında kalan, bol gollü (en az 3 gol ve
 * tahmini skordan en az 1 gol fazla) skorlar arasında en olası olanı. Favorinin kaybettiği skorlar ayrıca belirtilir.
 * Olasılığı %2'nin altındaki skorlar ("imkânsıza yakın") aday değildir.
 * @returns {{score, hg, ag, p, reason, alts: object[]} | null}
 */
export const SURPRISE_MIN_P = 0.02;
export function surpriseScore(res) {
  const M = res.matrix;
  const fav = res.home >= res.draw && res.home >= res.away ? 'home' : res.away >= res.draw ? 'away' : 'draw';
  const outcome = (h, a) => (h > a ? 'home' : h === a ? 'draw' : 'away');
  const top3 = new Set([...res.top.slice(0, 3).map((s) => s.score), typicalScore(res).score]);
  const pr = typicalScore(res);
  const minGoals = Math.max(3, pr.hg + pr.ag + 1); // tahmini skordan daha gollü
  const cands = [];
  for (let h = 0; h < M.length; h++) for (let a = 0; a < M[h].length; a++) {
    const p = M[h][a], score = `${h}-${a}`;
    if (p < SURPRISE_MIN_P || top3.has(score) || h + a < minGoals) continue;
    const o = outcome(h, a);
    const reason = o === fav ? 'Bol gollü maç' : o === 'draw' ? 'Bol gollü beraberlik' : 'Bol gollü, favori kaybeder';
    cands.push({ score, hg: h, ag: a, p, reason });
  }
  cands.sort((x, y) => y.p - x.p);
  return cands.length ? { ...cands[0], alts: cands.slice(1, 4) } : null;
}

/**
 * Lig gol seviyesi düzeltmesi. Zaman ağırlıklı model önceki sezonları da kullandığı için,
 * ligin bu sezonki gol seviyesi değiştiğinde (ör. Süper Lig 2.65 → 3.05) geç tepki verir.
 * Bu sezonun maçlarında gerçek gol / modelin beklediği gol oranı, K maçlık ön bilgiyle
 * 1'e doğru küçültülerek μ'ye eklenir. Takımların göreli güçleri değişmez.
 */
function calibrateLevel(model, seasonMatches, K) {
  let goals = 0, exp = 0, n = 0;
  for (const m of seasonMatches) {
    if (!model.has(m.home) || !model.has(m.away)) continue;
    const r = model.rates(m.home, m.away);
    goals += m.hg + m.ag; exp += r.home + r.away; n++;
  }
  if (!n) return;
  const avg = exp / n;
  const f = (goals + K * avg) / (exp + K * avg);
  model.levelFactor = f;
  model.mu += Math.log(f);
}

/** `asOf` anına kadar bilinen veriyle model + yardımcı istatistikleri kurar. */
export function buildContext(matches, { asOf = new Date(), xgWeight = DEFAULTS.xgWeight, xi = DEFAULTS.xi, levelK = DEFAULTS.levelK, totalK = DEFAULTS.totalK, league } = {}) {
  const t = new Date(asOf).getTime();
  const hist = played(matches).filter((m) => new Date(m.date).getTime() < t);
  league ??= matches.find((m) => m.league)?.league;
  const coef = fitShotXg(hist);
  applyShotXg(hist, coef);
  const model = fitDixonColes(hist, { refDate: asOf, xgWeight, xi });
  const season = Math.max(...hist.map((m) => m.season ?? 0));
  const seasonMatches = hist.filter((m) => m.season === season);
  if (levelK > 0) calibrateLevel(model, seasonMatches, levelK);
  // Ligin ortalama gol beklentisi (bu sezon; sezon başında son 150 maç)
  const ref = seasonMatches.length >= 20 ? seasonMatches : hist.slice(-150);
  const rs = ref.filter((m) => model.has(m.home) && model.has(m.away)).map((m) => model.rates(m.home, m.away));
  const meanTotal = rs.length ? rs.reduce((s, r) => s + r.home + r.away, 0) / rs.length : null;
  const avg = leagueAverages(seasonMatches);
  const refs = refereeProfiles(hist.filter((m) => m.referee), avg);
  const players = playerTable(hist, league);
  // Zamanlama: son ~1 yıl (takım başına ~35-40 maç).
  const recent = hist.filter((m) => t - new Date(m.date).getTime() < 380 * 86400e3);
  const timingLeague = leagueTiming(recent);
  const timingCache = new Map();
  const timing = (team) => timingCache.get(team) ?? timingCache.set(team, teamTiming(recent, team, timingLeague)).get(team);
  return { model, coef, avg, refs, players, hist, season, seasonMatches, asOf, league, timingLeague, timing, meanTotal, totalK };
}

/**
 * Önümüzdeki `days` gün içindeki maçların tahminleri. Otomatik eksik oyuncu düşümü
 * yalnızca takımın sıradaki ilk maçı için uygulanır.
 */
export function upcomingPredictions(matches, ctx, days = 7, now = Date.now()) {
  const up = matches
    .filter((m) => m.status === 'NS' && new Date(m.date) > now - 3 * 3600e3 && new Date(m.date) < now + days * 86400e3)
    .sort((a, b) => a.date.localeCompare(b.date));
  const seen = new Set();
  return up.map((m) => {
    const first = !seen.has(m.home) && !seen.has(m.away);
    seen.add(m.home); seen.add(m.away);
    if (!ctx.model.has(m.home) || !ctx.model.has(m.away)) return { m, r: null };
    return { m, r: predictMatch(ctx, m.home, m.away, { referee: m.referee, autoSuspensions: first, autoMissing: first, odds: m.odds, pi: m.pi }) };
  });
}

function matchAbsences(ctx, team, names = []) {
  const pool = ctx.players.filter((p) => p.team === team);
  const out = [];
  for (const nm of names) {
    const q = normalize(nm);
    const p = pool.find((x) => normalize(x.name) === q) ?? pool.find((x) => normalize(x.name).includes(q));
    out.push(p ?? { name: nm, team, goalShare: 0, unknown: true });
  }
  return out;
}

/**
 * @param {object} o
 * @param {string} [o.referee]          hakem adı
 * @param {string[]} [o.absentHome]     elle girilen eksik oyuncular (sakatlık vb.)
 * @param {string[]} [o.absentAway]
 * @param {boolean} [o.useReferee=true]
 * @param {boolean} [o.autoSuspensions=true] olası cezalıları düş
 * @param {boolean} [o.autoMissing=true]     son maçta kadroda olmayan düzenli oyuncuları düş
 * @param {object}  [o.odds]            iddaa oranları (Nesine) — varsa birleşik olasılık hesaplanır
 * @param {{gd:number, n:number[]}} [o.pi] maç öncesi pi-rating beklenen gol farkı ve takımların maç sayısı
 * @param {boolean} [o.usePi=true]
 */
export function predictMatch(ctx, home, away, { referee, absentHome = [], absentAway = [], useReferee = true, autoSuspensions = true, autoMissing = true, odds, pi, usePi = true } = {}) {
  const base = ctx.model.rates(home, away);
  let lh = base.home, la = base.away;
  const notes = [];

  const ref = referee ? ctx.refs.get(referee) : null;
  if (useReferee && ref) {
    const f = clamp(ref.goalFactor, 0.85, 1.15);
    lh *= f; la *= f;
    if (Math.abs(f - 1) >= 0.01) notes.push(`Hakem ${ref.name}: ${ref.n} maçta ${ref.goalsPM.toFixed(2)} gol/maç → gol çarpanı ×${f.toFixed(3)}`);
  } else if (referee && !ref) notes.push(`Hakem ${referee}: bu sezon veri yok, etkisiz.`);

  const auto = (team) => ctx.players.filter((p) => p.team === team && ((autoSuspensions && p.suspension) || (autoMissing && p.missing)));
  const uniq = (arr) => [...new Map(arr.map((p) => [p.name, p])).values()];
  const absH = uniq([...auto(home), ...matchAbsences(ctx, home, absentHome)]);
  const absA = uniq([...auto(away), ...matchAbsences(ctx, away, absentAway)]);
  const fh = absenceFactor(absH), fa = absenceFactor(absA);
  const dh = defenceFactor(absH), da = defenceFactor(absA); // eksik savunmacı → rakip daha çok atar
  lh *= fh * da; la *= fa * dh;
  for (const [team, list, f, d] of [[home, absH, fh, dh], [away, absA, fa, da]]) {
    if (!list.length) continue;
    const desc = list.map((p) => `${p.name}${p.suspension ? ` [${p.suspension}]` : p.missing ? ` [${p.missing}]` : ''}${p.goals ? ` (${p.goals} gol)` : ''}${p.unknown ? ' (veride yok)' : ''}`).join(', ');
    notes.push(`${team} eksikleri: ${desc} → hücum ×${f.toFixed(3)}${d > 1 ? `, rakibin golü ×${d.toFixed(2)}` : ''}`);
  }

  // Toplam gol beklentisini lig ortalamasına doğru daralt (ev/dep oranı korunur → 1X2 neredeyse aynı).
  if (ctx.meanTotal && ctx.totalK != null && ctx.totalK < 1) {
    const L = lh + la, Lp = ctx.meanTotal + ctx.totalK * (L - ctx.meanTotal), f = Math.max(0.2, Lp) / L;
    lh *= f; la *= f;
  }
  // Pi-rating: beklenen gol farkını kaydır, toplamı koru.
  let piInfo = null;
  if (usePi && pi && Number.isFinite(pi.gd) && Math.min(...(pi.n ?? [0])) >= PI_MIN_N) {
    const w = isCup(ctx.league) ? PI_WEIGHT.cup : PI_WEIGHT.league;
    const L = lh + la, gd = lh - la, g = gd + w * (pi.gd - gd);
    lh = Math.max(0.1, (L + g) / 2); la = Math.max(0.1, (L - g) / 2);
    piInfo = { gd: pi.gd, modelGd: gd, weight: w };
    if (Math.abs(g - gd) >= 0.05) notes.push(`Pi-rating: beklenen gol farkı ${pi.gd >= 0 ? '+' : ''}${pi.gd.toFixed(2)} (model ${gd >= 0 ? '+' : ''}${gd.toFixed(2)}) → ${g >= 0 ? '+' : ''}${g.toFixed(2)}`);
  }
  const res = scoreMatrix(lh, la, ctx.model.rho);
  const timing = timingMarkets(lh, la, ctx.timing(home), ctx.timing(away), ctx.timingLeague);

  // Piyasa (iddaa) ve birleşik olasılıklar
  const market = impliedProbs(odds);
  let combined = null;
  if (market) {
    const w = MARKET_WEIGHT;
    combined = {
      home: blend(res.home, market.home, w), draw: blend(res.draw, market.draw, w), away: blend(res.away, market.away, w),
      over15: blend(res.over15, market.over15, w), over25: blend(res.over25, market.over25, w), over35: blend(res.over35, market.over35, w),
      btts: blend(res.btts, market.btts, w),
      ht15: blend(timing.ht15, market.ht15, w),
      ht: market.iy ? { home: blend(timing.ht.home, market.iy.home, w), draw: blend(timing.ht.draw, market.iy.draw, w), away: blend(timing.ht.away, market.iy.away, w) } : null,
      weight: w,
    };
  }

  // Beklenen kart: hakemin (küçültülmüş) kart ortalaması × takımların kart eğilimi.
  const ph = teamProfile(ctx.seasonMatches, home), pa = teamProfile(ctx.seasonMatches, away);
  let expCards = null;
  if (Number.isFinite(ctx.avg.cards)) {
    const teamRate = (ph.yc + pa.yc + 2 * (ph.rc + pa.rc)) / ctx.avg.cards;
    const refCards = ref?.cardsShrunk ?? ctx.avg.cards;
    expCards = refCards * (Number.isFinite(teamRate) ? Math.sqrt(teamRate) : 1);
  }
  // Not: res.home/draw/away olasılıklardır; takım adları homeTeam/awayTeam'de.
  return {
    ...res, homeTeam: home, awayTeam: away, base,
    referee: ref ?? (referee ? { name: referee, n: 0 } : null),
    absences: { home: absH, away: absA }, expCards, notes,
    profiles: { home: ph, away: pa },
    predicted: typicalScore(res),
    surprise: surpriseScore(res),
    timing, timingTeams: { home: ctx.timing(home), away: ctx.timing(away) },
    odds: odds ?? null, market, combined, pi: piInfo,
  };
}
