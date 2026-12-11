// Hakem profilleri: maç başına gol, kart, penaltı, ev sahibi galibiyet oranı.
// Az maçlı hakemler lig ortalamasına doğru "büzülür" (Bayesçi küçültme),
// böylece 3 maçlık bir hakem aşırı etki yaratmaz.

export const SHRINK_K = 8; // lig ortalaması kaç maçlık "sanal gözlem" sayılsın

export function leagueAverages(matches) {
  const n = matches.length || 1;
  let goals = 0, cards = 0, cardN = 0, homeWins = 0, pens = 0, penN = 0;
  for (const m of matches) {
    goals += m.hg + m.ag;
    if (m.hg > m.ag) homeWins++;
    if (m.cards) { cards += m.cards.home.y + m.cards.away.y + 2 * (m.cards.home.r + m.cards.away.r); cardN++; }
    if (m.goals) { pens += m.goals.filter((g) => g.pen).length; penN++; }
  }
  return { goals: goals / n, cards: cardN ? cards / cardN : NaN, homeWin: homeWins / n, pens: penN ? pens / penN : NaN };
}

/** @returns Map<hakem, profil> — yalnızca hakem bilgisi olan oynanmış maçlardan. */
export function refereeProfiles(matches, avg = leagueAverages(matches)) {
  const R = new Map();
  for (const m of matches) {
    if (!m.referee) continue;
    const r = R.get(m.referee) ?? R.set(m.referee, { name: m.referee, n: 0, goals: 0, cards: 0, reds: 0, homeWins: 0, draws: 0, pens: 0, matches: [] }).get(m.referee);
    r.n++;
    r.goals += m.hg + m.ag;
    if (m.hg > m.ag) r.homeWins++; else if (m.hg === m.ag) r.draws++;
    if (m.cards) { r.cards += m.cards.home.y + m.cards.away.y + 2 * (m.cards.home.r + m.cards.away.r); r.reds += m.cards.home.r + m.cards.away.r; }
    if (m.goals) r.pens += m.goals.filter((g) => g.pen).length;
    r.matches.push(`${m.date.slice(0, 10)} ${m.home} ${m.hg}-${m.ag} ${m.away}`);
  }
  const K = SHRINK_K;
  for (const r of R.values()) {
    r.goalsPM = r.goals / r.n;
    r.cardsPM = r.cards / r.n;
    r.homeWinPct = r.homeWins / r.n;
    r.pensPM = r.pens / r.n;
    // Küçültülmüş (shrunk) tahminler — modelde bunlar kullanılır.
    r.goalsShrunk = (r.goals + K * avg.goals) / (r.n + K);
    r.cardsShrunk = (r.cards + K * avg.cards) / (r.n + K);
    r.goalFactor = r.goalsShrunk / avg.goals;
  }
  return R;
}
