// TFF (tff.org) resmi maç sayfaları: hakem atamaları (yaklaşan maçlar dahil),
// ilk 11 / yedekler, goller, kartlar, oyuncu değişiklikleri, teknik sorumlu.
// Şu an yalnızca Süper Lig'in güncel sezonu desteklenir.
import { getText } from '../http.js';
import { mapLimit, sleep } from '../util.js';

const ROOT = 'https://www.tff.org/Default.aspx';
const FIXTURE_URL = `${ROOT}?pageID=198`; // Süper Lig sayfası: sezonun tüm fikstürü
const ENC = 'windows-1254';

const strip = (s) => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** Sezon fikstürü: hafta, takımlar, skor (oynandıysa), TFF maç kimliği. */
export async function fetchFixture() {
  const html = await getText(FIXTURE_URL, { ttlMs: 3 * 3600e3, encoding: ENC });
  const weekMarks = [...html.matchAll(/(\d{1,2})\.\s*Hafta/g)].map((m) => ({ idx: m.index, week: Number(m[1]) }));
  const rowRe = /kulupId=(\d+)">([^<]+)<\/a><\/td>\s*<td[^>]*><a href="[^"]*macId=(\d+)">([^<]*)<\/a><\/td>\s*<td[^>]*><a href="[^"]*kulupId=(\d+)">([^<]+)<\/a>/g;
  const rows = [];
  for (const m of html.matchAll(rowRe)) {
    const mark = weekMarks.filter((w) => w.idx < m.index).at(-1);
    const sc = m[4].match(/(\d+)\s*-\s*(\d+)/);
    rows.push({
      tffId: m[3], week: mark?.week ?? null,
      home: strip(m[2]), away: strip(m[6]), homeClubId: m[1], awayClubId: m[5],
      hg: sc ? Number(sc[1]) : null, ag: sc ? Number(sc[2]) : null,
    });
  }
  return rows;
}

function listSection(html, team, section, field) {
  const re = new RegExp(`grdTakim${team}_${section}_ctl\\d+_${field}"[^>]*>([\\s\\S]*?)</a>`, 'g');
  return [...html.matchAll(re)].map((m) => ({ text: strip(m[1]), kisiId: (m[0].match(/kisiId=(\d+)/) ?? [])[1] ?? null, at: m.index }));
}

/** Tek maç sayfasını ayrıştırır. */
export function parseMatchPage(html, tffId) {
  const get = (id) => strip((html.match(new RegExp(`${id}"[^>]*>([\\s\\S]*?)</(?:a|span)>`)) ?? [])[1] ?? '');
  // Not: TFF sayfasında deplasman skoru "Label12" kimlikli span'de.
  const hs = get('dtMacBilgisi_lblTakim1Skor'), as = get('dtMacBilgisi_Label12') || get('dtMacBilgisi_lblTakim2Skor');
  const dateTxt = get('dtMacBilgisi_lblTarih'); // "11.12.2026 - 20:00"
  const dm = dateTxt.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s*-\s*(\d{1,2}):(\d{2}))?/);
  const p2 = (s) => String(s).padStart(2, '0');
  const date = dm ? new Date(`${dm[3]}-${p2(dm[2])}-${p2(dm[1])}T${p2(dm[4] ?? '19')}:${dm[5] ?? '00'}:00+03:00`).toISOString() : null;

  const referees = [...html.matchAll(/_lnkHakem"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => {
    const t = strip(m[1]);
    const r = t.match(/^(.*?)\((.*)\)$/);
    return { name: r ? r[1].trim() : t, role: r ? r[2].trim() : '' };
  });
  const side = (n) => {
    const starters = listSection(html, n, 'rptKadrolar', 'lnkOyuncu').map((p) => ({ name: p.text, id: p.kisiId }));
    const bench = listSection(html, n, 'rptYedekler', 'lnkOyuncu').map((p) => ({ name: p.text, id: p.kisiId }));
    const coach = strip((html.match(new RegExp(`grdTakim${n}_rptTeknikKadro_ctl\\d+_lnkTeknikSorumlu"[^>]*>([\\s\\S]*?)</a>`)) ?? [])[1] ?? '') || null;
    // Gol tipi: F=ayak, H=kafa, P=penaltı, K=kendi kalesine.
    const goals = listSection(html, n, 'rptGoller', 'lblGol').map((g) => {
      const mm = g.text.match(/^(.*?),\s*(\d+)(?:\+\d+)?\.dk\s*(?:\((\w+)\))?/);
      return { player: mm ? mm[1].trim() : g.text, id: g.kisiId, minute: mm ? Number(mm[2]) : null, type: mm?.[3] ?? null };
    });
    const cards = [...html.matchAll(new RegExp(`grdTakim${n}_rptKartlar_ctl\\d+_k"[^>]*alt="([^"]*)"[\\s\\S]*?lblKart"[^>]*href="[^"]*kisiId=(\\d+)"[^>]*>([\\s\\S]*?)</a>\\s*<span[^>]*>([^<]*)<`, 'g'))].map((m) => {
      const alt = m[1].toLocaleLowerCase('tr-TR');
      const type = alt.includes('kırmızı') || alt.includes('kirmizi') ? (alt.includes('sarı') || alt.includes('çift') ? 'YR' : 'R') : 'Y';
      return { player: strip(m[3]), id: m[2], type, minute: Number((m[4].match(/\d+/) ?? [])[0]) || null };
    });
    const out = listSection(html, n, 'rptCikanlar', 'lblCikan');
    const outMin = [...html.matchAll(new RegExp(`grdTakim${n}_rptCikanlar_ctl\\d+_oc"[^>]*>([^<]*)<`, 'g'))].map((m) => Number((m[1].match(/\d+/) ?? [])[0]) || null);
    const inn = listSection(html, n, 'rptGirenler', 'lblGiren');
    const inMin = [...html.matchAll(new RegExp(`grdTakim${n}_rptGirenler_ctl\\d+_og"[^>]*>([^<]*)<`, 'g'))].map((m) => Number((m[1].match(/\d+/) ?? [])[0]) || null);
    return {
      name: get(`dtMacBilgisi_lnkTakim${n}`),
      coach, starters, bench, goals, cards,
      subsOut: out.map((p, i) => ({ name: p.text, id: p.kisiId, minute: outMin[i] ?? null })),
      subsIn: inn.map((p, i) => ({ name: p.text, id: p.kisiId, minute: inMin[i] ?? null })),
    };
  };
  const home = side(1), away = side(2);
  return {
    tffId, date, played: hs !== '' && as !== '',
    hg: hs === '' ? null : Number(hs), ag: as === '' ? null : Number(as),
    stadium: get('dtMacBilgisi_lnkStad') || null,
    competition: get('dtMacBilgisi_lblOrganizasyonAdi') || null,
    referee: referees.find((r) => r.role === 'Hakem')?.name ?? null,
    referees, home, away,
  };
}

/**
 * Süper Lig güncel sezonunu indirir: tüm oynanmış maçlar + önümüzdeki 2 haftanın
 * maçları (hakem atamaları açıklandıysa onlar da gelir).
 */
export async function fetchSuperLigSeason({ log = () => {}, concurrency = 3 } = {}) {
  const fixture = await fetchFixture();
  const played = fixture.filter((r) => r.hg !== null);
  const nextWeek = Math.min(...fixture.filter((r) => r.hg === null).map((r) => r.week ?? 99));
  const upcoming = fixture.filter((r) => r.hg === null && r.week !== null && r.week <= nextWeek + 1);
  log(`  TFF fikstür: ${fixture.length} maç, ${played.length} oynanmış, ${upcoming.length} yaklaşan sayfa çekilecek`);
  const targets = [...played.map((r) => ({ r, done: true })), ...upcoming.map((r) => ({ r, done: false }))];
  let n = 0;
  const pages = await mapLimit(targets, concurrency, async ({ r, done }) => {
    const url = `${ROOT}?pageId=29&macId=${r.tffId}`;
    // Oynanmış maç sayfası kalıcı önbelleklenir ama içinde skor yoksa yeniden indirilir.
    const html = await getText(url, {
      encoding: ENC,
      ttlMs: done ? Infinity : 6 * 3600e3,
      valid: done ? (t) => /lblTakim1Skor">\s*\d/.test(t) : undefined,
    });
    if (++n % 25 === 0) log(`  TFF maç sayfaları: ${n}/${targets.length}`);
    await sleep(150);
    return { ...parseMatchPage(html, r.tffId), week: r.week };
  });
  return { fixture, matches: pages };
}
