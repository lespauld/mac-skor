// Veri setini oluşturur ve data/<lig>/matches.json olarak kaydeder:
//   ESPN  → skor, şut/korner/faul, gol dakikaları, kartlar (tüm ligler, son N sezon)
//   ESPN  → ilk 11 / yedek / değişiklik / asist (güncel sezon, Süper Lig hariç)
//   TFF   → Süper Lig hakem, kadro, gol, kart (güncel sezon)
//   Nesine→ iddaa oranları (yaklaşan maçlar; data/<lig>/odds.json'da arşivlenir)
import fs from 'node:fs';
import path from 'node:path';
import { fetchLeague, fetchLineups, LEAGUES } from './sources/espn.js';
import { fetchSuperLigSeason } from './sources/tff.js';
import { fetchOdds } from './sources/nesine.js';
import { teamSimilarity, daysBetween } from './util.js';
import { preMatchFeatures, attachFeatures } from './stats/ratings.js';

const DATA_DIR = path.resolve(import.meta.dirname, '..', 'data');
const file = (league, name = 'matches.json') => path.join(DATA_DIR, league, name);

/** a listesindeki her öğeyi, aynı tarihteki (±1.5 gün) en benzer ESPN maçıyla eşleştirir. */
function matchTo(espnMatches, item, homeName, awayName, date) {
  let best = null, bestScore = 0;
  for (const m of espnMatches) {
    if (Math.abs(daysBetween(m.date, date)) > 1.5) continue;
    const sh = teamSimilarity(m.home, homeName), sa = teamSimilarity(m.away, awayName);
    if (sh > 0 && sa > 0 && sh + sa > bestScore) { best = m; bestScore = sh + sa; }
  }
  return best;
}

/** TFF maç sayfasını ortak kadro biçimine çevirir. */
function tffLineup(side) {
  const outMin = new Map(side.subsOut.map((s) => [s.id ?? s.name, s.minute ?? 70]));
  const inMin = new Map(side.subsIn.map((s) => [s.id ?? s.name, s.minute ?? 60]));
  const p = (x, st) => ({ id: x.id, name: x.name, pos: null, st, in: st ? null : inMin.get(x.id ?? x.name) ?? null, out: outMin.get(x.id ?? x.name) ?? null });
  return {
    coach: side.coach,
    players: [...side.starters.map((x) => p(x, 1)), ...side.bench.map((x) => p(x, 0))],
    goals: side.goals.map((g) => ({ id: g.id, name: g.player, min: g.minute, type: g.type })),
    cards: side.cards.map((c) => ({ id: c.id, name: c.player, type: c.type, min: c.minute })),
  };
}

function attachTff(espnMatches, tffMatches) {
  let linked = 0;
  const unmatched = [];
  for (const t of tffMatches) {
    if (!t.date) continue;
    const best = matchTo(espnMatches, t, t.home.name, t.away.name, t.date);
    if (!best) { unmatched.push(`${t.home.name} - ${t.away.name} (${t.date.slice(0, 10)})`); continue; }
    linked++;
    best.referee = t.referee;
    best.week = t.week;
    if (t.played) best.lineup = { source: 'tff', home: tffLineup(t.home), away: tffLineup(t.away) };
    if (t.played && best.status === 'FT' && (t.hg !== best.hg || t.ag !== best.ag)) best.scoreMismatch = true;
  }
  return { linked, unmatched };
}

/** ESPN kadrolarını ortak biçime çevirir (gol/kart scoreboard ayrıntısından gelir). */
function espnLineup(m, lu) {
  const side = (s) => ({
    formation: lu[s]?.formation ?? null,
    players: lu[s]?.players ?? [],
    goals: (m.goals ?? []).filter((g) => g.side === s && !g.og).map((g) => ({ id: g.id, name: g.name, min: g.min, type: g.pen ? 'P' : 'F' })),
    cards: (m.cardEvents ?? []).filter((c) => c.side === s).map((c) => ({ id: c.id, name: c.name, type: c.type, min: c.min })),
    assists: (lu.assists ?? []).filter((a) => a.side === s).map((a) => ({ id: a.id, name: a.name, min: a.min })),
  });
  return { source: 'espn', home: side('home'), away: side('away') };
}

function attachOdds(league, matches, odds, log) {
  // Arşiv: maç id → son görülen oranlar (maç başladıktan sonra bültenden düşse de kalır).
  const archiveFile = file(league, 'odds.json');
  const archive = fs.existsSync(archiveFile) ? JSON.parse(fs.readFileSync(archiveFile, 'utf8')) : {};
  let n = 0;
  for (const o of odds.filter((x) => x.league === league)) {
    const m = matchTo(matches.filter((x) => x.status !== 'FT'), o, o.home, o.away, o.date);
    if (!m) continue;
    archive[m.id] = { ...o.odds, at: new Date().toISOString(), names: `${o.home} - ${o.away}` };
    n++;
  }
  for (const m of matches) if (archive[m.id]) m.odds = archive[m.id];
  fs.writeFileSync(archiveFile, JSON.stringify(archive));
  log(`  Nesine oranları eşleşen: ${n} yaklaşan maç (arşivde toplam ${Object.keys(archive).length})`);
}

let oddsCache = null; // tek çalıştırmada bülten bir kez indirilir

export async function buildDataset(league, { seasons = 3, log = console.log, lineups = true, odds = true } = {}) {
  if (!LEAGUES[league]) throw new Error(`Bilinmeyen lig: ${league}. Seçenekler: ${Object.keys(LEAGUES).join(', ')}`);
  log(`> ${LEAGUES[league]}: ESPN'den son ${seasons} sezon indiriliyor...`);
  const matches = await fetchLeague(league, { seasons, log });
  fs.mkdirSync(path.dirname(file(league)), { recursive: true });

  let tffOk = false;
  if (league === 'tur.1') {
    log(`> TFF'den hakem, kadro ve kart verisi indiriliyor...`);
    try {
      const { matches: tff } = await fetchSuperLigSeason({ log });
      const { linked, unmatched } = attachTff(matches, tff);
      tffOk = linked > 0;
      log(`  TFF eşleşen maç: ${linked}/${tff.length}`);
      if (unmatched.length) log(`  ! Eşleşmeyen TFF maçları: ${unmatched.slice(0, 5).join('; ')}`);
    } catch (e) {
      log(`  ! TFF verisi alınamadı (${e.message}); ESPN kadrolarıyla devam ediliyor.`);
    }
  }
  // TFF ve ESPN oyuncu adları farklı yazıldığından iki kaynak aynı sezonda karıştırılmaz.
  if (lineups && !tffOk) {
    // Güncel sezonun oynanmış maçları (TFF kadrosu olmayanlar) için ESPN kadroları.
    const season = Math.max(...matches.map((m) => m.season ?? 0));
    const need = matches.filter((m) => m.status === 'FT' && m.season === season && !m.lineup);
    if (need.length) {
      log(`> ESPN kadroları: ${need.length} maç (ilk seferde birkaç dakika sürebilir, sonra önbellekten)`);
      const lu = await fetchLineups(league, need, { log });
      for (const m of need) if (lu.has(m.id)) m.lineup = espnLineup(m, lu.get(m.id));
    }
  }
  if (odds) {
    try {
      oddsCache ??= await fetchOdds({ log });
      attachOdds(league, matches, oddsCache, log);
    } catch (e) {
      log(`  ! Nesine oranları alınamadı (${e.message}).`);
    }
  }
  fs.writeFileSync(file(league), JSON.stringify({ league, name: LEAGUES[league], updatedAt: new Date().toISOString(), matches }));
  const done = matches.filter((m) => m.status === 'FT').length;
  log(`> Kaydedildi: ${path.relative(process.cwd(), file(league))} (${done} oynanmış, ${matches.length - done} yaklaşan/diğer, ${matches.filter((m) => m.lineup).length} kadrolu)`);
  return matches;
}

// Pi-rating tüm liglerin ve kupaların maçlarıyla birlikte hesaplanır (bir kez, dosyalar değişmedikçe).
let featCache = null;
function allFeatures() {
  const files = fs.existsSync(DATA_DIR) ? fs.readdirSync(DATA_DIR).map((d) => file(d)).filter((f) => fs.existsSync(f)) : [];
  const stamp = files.map((f) => f + fs.statSync(f).mtimeMs).join('|');
  if (featCache?.stamp === stamp) return featCache.feats;
  const all = files.flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')).matches ?? []);
  featCache = { stamp, feats: preMatchFeatures(all) };
  return featCache.feats;
}

/** Veri setini yükler; maçlara maç öncesi pi-rating (`m.pi`) ve dinlenme günü (`m.rest`) eklenir. */
export function loadDataset(league) {
  if (!fs.existsSync(file(league))) throw new Error(`Veri yok. Önce çalıştırın: node cli.js veri-cek --lig ${league}`);
  const data = JSON.parse(fs.readFileSync(file(league), 'utf8'));
  attachFeatures(data.matches, allFeatures());
  return data;
}

export { played } from './util.js';
