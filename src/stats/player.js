// Oyuncu durumu (tüm ligler): maç/ilk 11/dakika, gol, asist, kart, gol katkı payı,
// olası cezalılık ve "son maçta kadroda yoktu" (sakat / kadro dışı olabilir) tespiti.
// Veri: m.lineup (Süper Lig: TFF, diğerleri: ESPN maç kadroları).
//
// VARSAYIM — sarı kart ceza sınırları yaklaşıktır (ligler sezon içinde farklı eşikler
// kullanabilir, ör. Premier Lig 5 sarı / 19. haftadan sonra 10 sarı). Kesin kararlar
// federasyonlara aittir; burada sadece "olası" olarak işaretlenir.
export const YELLOW_LIMITS = { 'tur.1': 4, 'eng.1': 5, 'esp.1': 5, 'ger.1': 5, 'ita.1': 5, 'fra.1': 3, 'ned.1': 4, 'por.1': 5, 'eng.2': 5 };
export const YELLOW_LIMIT = 4; // geriye uyumluluk (Süper Lig)

const isDef = (pos) => !!pos && (/^G$/.test(pos) || /(^|-)(CD|CB|LB|RB|D|LWB|RWB|SW)(-|$)/.test(pos));

/** @returns oyuncu kayıtları dizisi (her takım × oyuncu için bir kayıt) */
export function playerTable(matches, league) {
  const limit = YELLOW_LIMITS[league] ?? 5;
  const P = new Map();
  const teamMatches = new Map();
  const sorted = matches.filter((m) => m.lineup && m.status === 'FT').sort((a, b) => a.date.localeCompare(b.date));
  for (const m of sorted) {
    for (const side of ['home', 'away']) {
      const team = m[side], L = m.lineup[side];
      if (!L) continue;
      const tm = teamMatches.get(team) ?? teamMatches.set(team, []).get(team);
      const mi = tm.length;
      tm.push(m);
      const get = (p) => {
        const k = `${team}|${p.id ?? p.name}`;
        return P.get(k) ?? P.set(k, { team, id: p.id, name: p.name, pos: null, apps: 0, starts: 0, minutes: 0, goals: 0, pens: 0, assists: 0, yellows: 0, reds: 0, cardLog: [], squadIdx: [], startIdx: [] }).get(k);
      };
      for (const p of L.players ?? []) {
        const r = get(p);
        if (p.pos) r.pos = p.pos;
        r.squadIdx.push(mi);
        if (p.st) { r.apps++; r.starts++; r.startIdx.push(mi); r.minutes += p.out ?? 90; }
        else if (p.in != null) { r.apps++; r.minutes += Math.max(1, 90 - p.in); }
      }
      for (const g of L.goals ?? []) { if (g.type === 'K') continue; const r = get({ id: g.id, name: g.name }); r.goals++; if (g.type === 'P') r.pens++; }
      for (const a of L.assists ?? []) get({ id: a.id, name: a.name }).assists++;
      for (const c of L.cards ?? []) {
        const r = get({ id: c.id, name: c.name });
        if (c.type === 'Y') r.yellows++; else r.reds++;
        r.cardLog.push({ mi, type: c.type, total: r.yellows });
      }
    }
  }
  const out = [];
  for (const r of P.values()) {
    const tm = teamMatches.get(r.team) ?? [];
    const n = tm.length, last = n - 1;
    const teamGoals = tm.reduce((s, m) => s + (m.home === r.team ? m.hg : m.ag), 0);
    r.teamMatches = n;
    r.goalShare = teamGoals ? r.goals / teamGoals : 0;
    r.assistShare = teamGoals ? r.assists / teamGoals : 0;
    r.startRate = n ? r.starts / n : 0;
    r.regular = r.starts >= 4 && r.startRate >= 0.6;
    r.defender = isDef(r.pos);
    // Ceza: son maçta kırmızı, ya da son maçtaki sarıyla limit katına ulaştı.
    const lastCards = r.cardLog.filter((c) => c.mi === last);
    r.suspension = null;
    if (lastCards.some((c) => c.type !== 'Y')) r.suspension = 'Kırmızı kart (son maç)';
    else if (lastCards.some((c) => c.type === 'Y' && c.total > 0 && c.total % limit === 0)) r.suspension = `${r.yellows}. sarı kart`;
    r.yellowRisk = !r.suspension && r.yellows % limit === limit - 1;
    // Kadroda yok: düzenli ilk 11 oyuncusu takımın son maçında maç kadrosunda değil
    // (ve bu, bir önceki maçta tetiklenen cezayla açıklanmıyor).
    r.missing = null;
    if (r.regular && n >= 2 && !r.squadIdx.includes(last)) {
      const servedBan = r.cardLog.some((c) => c.mi === last - 1 && (c.type !== 'Y' || (c.total > 0 && c.total % limit === 0)));
      if (!servedBan) {
        let k = 0; while (k < n && !r.squadIdx.includes(last - k)) k++;
        r.missing = `Son ${k} maçta kadroda yok`;
      }
    }
    r.yellowLimit = limit;
    delete r.squadIdx; delete r.startIdx;
    out.push(r);
  }
  return out;
}

/**
 * Eksik oyuncuların etkisi.
 *  - Hücum: eksik oyuncunun gol + yarım asist katkı payının, yedeğin telafi edemediği kısmı
 *    (REPLACEMENT = 0.5 → katkının yarısı telafi edilir) kadar takımın λ'sı düşer (en fazla %25).
 *  - Savunma: düzenli ilk 11 kaleci (+%5) veya defans oyuncusu (+%3) eksikse rakibin λ'sı artar (en fazla %12).
 * Bu katsayılar ön kabuldür; etkisi `test` komutundaki "+ Oyuncu durumu" satırında ölçülür.
 */
export const REPLACEMENT = 0.5;
export function absenceFactor(players) {
  const loss = players.reduce((s, p) => s + ((p.goalShare ?? 0) + 0.5 * (p.assistShare ?? 0)) * (1 - REPLACEMENT), 0);
  return Math.max(0.75, 1 - loss);
}
export function defenceFactor(players) {
  let f = 1;
  for (const p of players) if (p.regular && p.defender) f += p.pos === 'G' ? 0.05 : 0.03;
  return Math.min(1.12, f);
}
