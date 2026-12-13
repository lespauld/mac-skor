// Nesine.com açık iddaa bülteni (bulten.nesine.com JSON). Nesine'nin llms.txt dosyası
// sitenin içeriğinin kullanılmasına izin verir. Yalnızca maç öncesi (canlı olmayan) oranlar alınır.
//
// Pazar kodları (MTID) bülten verisinden, bahis payı toplamlarının tutarlılığıyla doğrulandı:
//   1  = Maç sonucu (1 / X / 2)          3  = Çifte şans (1-X / 1-2 / X-2)
//   7  = İlk yarı sonucu (1 / X / 2)     38 = Karşılıklı gol (Var / Yok)
//   11 = Alt/Üst 1.5 (Alt / Üst)         12 = Alt/Üst 2.5 (Alt / Üst)      13 = Alt/Üst 3.5 (Alt / Üst)
//   14 = İlk yarı Alt/Üst 1.5 (Alt / Üst)
import { getJson } from '../http.js';

const URL = 'https://bulten.nesine.com/api/bulten/getprebultenfull';

// Nesine lig adı → ESPN lig kodu
export const NESINE_LEAGUES = {
  'Türkiye Süper Ligi': 'tur.1',
  'İngiltere Premier Lig': 'eng.1',
  'İspanya La Liga': 'esp.1',
  'Almanya Bundesliga': 'ger.1',
  'İtalya Serie A': 'ita.1',
  'Fransa Ligue 1': 'fra.1',
  'Hollanda Eredivisie': 'ned.1',
  'Portekiz Premier Lig': 'por.1',
  'İngiltere Championship': 'eng.2',
  'UEFA Şampiyonlar Ligi': 'uefa.champions',
  'UEFA Avrupa Ligi': 'uefa.europa',
  'UEFA Avrupa Konferans Ligi': 'uefa.europa.conf',
};

function market(e, id, sov) {
  const m = e.MA?.find((x) => x.MTID === id && (sov === undefined || Number(x.SOV) === sov));
  if (!m?.OCA?.length) return null;
  const odds = [...m.OCA].sort((a, b) => a.N - b.N).map((o) => Number(o.O));
  // Oran 1.00 = o seçenek bahse kapalı (Nesine); kapalı seçeneği olan pazar kullanılmaz.
  return odds.every((o) => o > 1.01) ? odds : null;
}

/** Bültendeki desteklenen liglerin futbol maçları ve oranları. */
export async function fetchOdds({ log = () => {} } = {}) {
  const j = await getJson(URL, { ttlMs: 90 * 60e3 });
  const leagueName = new Map((j.sg?.LA ?? []).map((l) => [l.LID, l.N]));
  const out = [];
  for (const e of j.sg?.EA ?? []) {
    if (e.TYPE !== 1) continue; // 1 = futbol
    const code = NESINE_LEAGUES[leagueName.get(e.LC)];
    if (!code || !e.HN || !e.AN) continue;
    const [d, mo, y] = String(e.D).split('.');
    const date = new Date(`${y}-${mo}-${d}T${e.T || '20:00'}:00+03:00`).toISOString();
    const odds = {
      ms: market(e, 1), cs: market(e, 3), iy: market(e, 7), kg: market(e, 38),
      au15: market(e, 11, 1.5), au25: market(e, 12, 2.5), au35: market(e, 13, 3.5), iy15: market(e, 14, 1.5),
    };
    if (!odds.ms) continue;
    out.push({ league: code, date, home: e.HN, away: e.AN, code: e.C, odds });
  }
  log(`  Nesine: ${out.length} maçın oranı (${Object.values(NESINE_LEAGUES).length} lig)`);
  return out;
}
// Olasılığa çevirme: src/stats/market.js (tarayıcıda da kullanılır).
