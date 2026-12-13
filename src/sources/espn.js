// ESPN'in herkese açık JSON uç noktası: sonuçlar, fikstür, takım maç istatistikleri
// (şut, isabetli şut, korner, faul, topa sahip olma) ve kart olayları.
import { getJson } from '../http.js';

export const LEAGUES = {
  'tur.1': 'Türkiye Süper Lig',
  'eng.1': 'İngiltere Premier League',
  'esp.1': 'İspanya La Liga',
  'ger.1': 'Almanya Bundesliga',
  'ita.1': 'İtalya Serie A',
  'fra.1': 'Fransa Ligue 1',
  'ned.1': 'Hollanda Eredivisie',
  'por.1': 'Portekiz Primeira Liga',
  'eng.2': 'İngiltere Championship',
  'uefa.champions': 'UEFA Şampiyonlar Ligi',
  'uefa.europa': 'UEFA Avrupa Ligi',
  'uefa.europa.conf': 'UEFA Konferans Ligi',
  // Not: ESPN'de Türkiye 1. Lig (tur.2) verisi yok; bu yüzden listede değil.
};

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';

function monthsToFetch(seasons, now = new Date()) {
  const y = now.getUTCFullYear(), m = now.getUTCMonth() + 1;
  const startYear = (m >= 7 ? y : y - 1) - (seasons - 1);
  const out = [];
  let cy = startYear, cm = 7;
  // Şu anki aydan bir sonraki aya kadar (yaklaşan maçlar için).
  const endKey = (m === 12 ? y + 1 : y) * 100 + (m === 12 ? 1 : m + 1);
  while (cy * 100 + cm <= endKey) {
    out.push({ key: `${cy}${String(cm).padStart(2, '0')}`, past: cy * 100 + cm < y * 100 + m });
    cm++; if (cm > 12) { cm = 1; cy++; }
  }
  return out;
}

const num = (v) => (v === undefined || v === '' ? null : Number(v));

function parseEvent(ev, league) {
  const c = ev.competitions?.[0];
  if (!c) return null;
  const home = c.competitors.find((x) => x.homeAway === 'home');
  const away = c.competitors.find((x) => x.homeAway === 'away');
  if (!home || !away) return null;
  const st = (comp) => {
    const s = Object.fromEntries((comp.statistics ?? []).map((x) => [x.name, x.displayValue]));
    return {
      shots: num(s.totalShots), sot: num(s.shotsOnTarget), corners: num(s.wonCorners),
      fouls: num(s.foulsCommitted), poss: num(s.possessionPct),
    };
  };
  const cards = { home: { y: 0, r: 0 }, away: { y: 0, r: 0 } };
  const goals = [], cardEvents = [];
  for (const d of c.details ?? []) {
    const side = d.team?.id === home.team.id ? 'home' : d.team?.id === away.team.id ? 'away' : null;
    if (!side) continue;
    const a = d.athletesInvolved?.[0];
    const { min, half } = parseClock(d.clock?.displayValue, d.clock?.value);
    if (d.yellowCard) cards[side].y++;
    if (d.redCard) cards[side].r++;
    if (d.yellowCard || d.redCard) cardEvents.push({ side, id: a?.id ?? null, name: a?.displayName ?? null, type: d.redCard ? 'R' : 'Y', min });
    if (d.scoringPlay && !d.shootout) goals.push({ side, min, half, id: a?.id ?? null, name: a?.displayName ?? null, pen: !!d.penaltyKick, og: !!d.ownGoal });
  }
  const completed = !!c.status?.type?.completed;
  return {
    id: `espn:${ev.id}`,
    league,
    season: ev.season?.year ?? null,
    date: ev.date,
    status: completed ? 'FT' : c.status?.type?.name === 'STATUS_SCHEDULED' ? 'NS' : c.status?.type?.name,
    home: home.team.displayName,
    away: away.team.displayName,
    homeId: home.team.id,
    awayId: away.team.id,
    hg: completed ? Number(home.score) : null,
    ag: completed ? Number(away.score) : null,
    stats: completed ? { home: st(home), away: st(away) } : null,
    cards: completed ? cards : null,
    goals: completed ? goals : null,
    cardEvents: completed ? cardEvents : null,
    venue: c.venue?.fullName ?? null,
  };
}

/** "45'+2'" → {min: 45, half: 1}; "90'+3'" → {min: 90, half: 2}. */
export function parseClock(display, seconds, period) {
  const m = String(display ?? '').match(/(\d+)'?(?:\s*\+\s*(\d+))?/);
  let min = m ? Number(m[1]) : Number.isFinite(seconds) ? Math.ceil(seconds / 60) : null;
  const half = period ?? (min == null ? null : min <= 45 ? 1 : 2);
  if (min != null && min > 120) min = 120;
  return { min, half };
}

/**
 * Oynanmış maçların ayrıntısı (ESPN "summary"): ilk 11, yedekler, mevki, değişiklik dakikaları,
 * gol + asist. Tamamlanmış maç değişmediği için kalıcı önbelleklenir.
 * @returns {Promise<Map<string, object>>} maç id → lineup
 */
export async function fetchLineups(league, matches, { log = () => {}, concurrency = 4 } = {}) {
  const out = new Map();
  let i = 0, fail = 0;
  const queue = [...matches];
  const worker = async () => {
    while (queue.length) {
      const m = queue.shift();
      const id = m.id.replace('espn:', '');
      try {
        const sm = await getJson(`${BASE}/${league}/summary?event=${id}`, { ttlMs: Infinity, valid: (t) => t.includes('"rosters"') });
        out.set(m.id, parseSummary(sm, m));
      } catch { fail++; }
      if (++i % 50 === 0) log(`  ESPN kadro: ${i}/${matches.length}`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  if (fail) log(`  ! ${fail} maçın kadrosu alınamadı`);
  return out;
}

function parseSummary(sm, m) {
  const subs = { home: new Map(), away: new Map() }; // oyuncu id → {in, out}
  const assists = [];
  const sideOf = (teamName) => (teamName === m.home ? 'home' : teamName === m.away ? 'away' : null);
  for (const k of sm.keyEvents ?? []) {
    const side = sideOf(k.team?.displayName);
    if (!side) continue;
    const { min } = parseClock(k.clock?.displayValue, k.clock?.value, k.period?.number);
    const p = k.participants ?? [];
    if (k.type?.type === 'substitution' && p.length >= 2) {
      const inn = p[0].athlete.id, out = p[1].athlete.id;
      subs[side].set(inn, { ...(subs[side].get(inn) ?? {}), in: min });
      subs[side].set(out, { ...(subs[side].get(out) ?? {}), out: min });
    }
    if (k.scoringPlay && p.length >= 2) assists.push({ side, id: p[1].athlete.id, name: p[1].athlete.displayName, min });
  }
  const lineup = {};
  for (const r of sm.rosters ?? []) {
    const side = r.homeAway === 'home' ? 'home' : 'away';
    lineup[side] = {
      formation: r.formation ?? null,
      players: (r.roster ?? []).map((p) => {
        const s = subs[side].get(p.athlete.id) ?? {};
        const pos = p.position?.abbreviation ?? null;
        return { id: p.athlete.id, name: p.athlete.displayName, pos: pos === 'SUB' ? null : pos, st: p.starter ? 1 : 0, in: p.subbedIn ? (s.in ?? 60) : null, out: p.subbedOut ? (s.out ?? 70) : null };
      }),
    };
  }
  lineup.assists = assists;
  return lineup;
}

/** Bir ligin son `seasons` sezonluk maçlarını (oynanmış + yaklaşan) indirir. */
export async function fetchLeague(league, { seasons = 3, log = () => {} } = {}) {
  const months = monthsToFetch(seasons);
  const byId = new Map();
  for (const { key, past } of months) {
    const url = `${BASE}/${league}/scoreboard?dates=${key}`;
    let data;
    try {
      // Geçmiş aylar değişmez: kalıcı önbellek. Bu ay/gelecek ay: 3 saat.
      data = await getJson(url, { ttlMs: past ? Infinity : 3 * 3600e3 });
    } catch (e) {
      log(`  ! ${key} alınamadı: ${e.message}`);
      continue;
    }
    const evs = data.events ?? [];
    if (evs.length >= 100) log(`  ! ${key}: 100 maç sınırına ulaşıldı, bazı maçlar eksik olabilir`);
    for (const ev of evs) {
      const m = parseEvent(ev, league);
      if (m) byId.set(m.id, m);
    }
    log(`  ESPN ${league} ${key}: ${evs.length} maç`);
  }
  return [...byId.values()].sort((a, b) => a.date.localeCompare(b.date));
}
