#!/usr/bin/env node
// Maç Skoru Analizi — komut satırı arayüzü.
import { buildDataset, loadDataset, played } from './src/dataset.js';
import { LEAGUES } from './src/sources/espn.js';
import { buildContext, predictMatch, DEFAULTS } from './src/predict.js';
import { standings, teamProfile } from './src/stats/team.js';
import { backtest } from './src/backtest.js';
import { parseArgs, table, pct, fx, findTeam, normalize } from './src/util.js';

const HELP = `
Maç Skoru Analizi — açık verilerle istatistiksel skor tahmini

Komutlar:
  veri-cek   --lig tur.1 [--sezon 3]          ESPN (+ Süper Lig için TFF) verisini indir
  tahmin     --lig tur.1 [--gun 7]             Önümüzdeki maçların tahminleri
  tahmin     --lig tur.1 --ev X --dep Y        Tek maç tahmini
             [--hakem "AD SOYAD"] [--eksik-ev "Oyuncu1,Oyuncu2"] [--eksik-dep "..."]
  takimlar   --lig tur.1                       Puan tablosu + model güç sıralaması
  takim      --lig tur.1 --ad Galatasaray      Takım profili ve oyuncu durumu
  hakemler   --lig tur.1                       Hakem istatistikleri (Süper Lig, TFF)
  hakem      --lig tur.1 --ad "ALİ YILMAZ"     Tek hakemin maçları
  test       --lig tur.1 [--sezon 2025]        Geriye dönük model doğrulaması

Ortak seçenekler: --xg 0.3 (şut verisi ağırlığı, 0-1)

Ligler: ${Object.entries(LEAGUES).map(([k, v]) => `${k} (${v})`).join(', ')}
`;

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
const league = args.lig ?? 'tur.1';
const xgWeight = args.xg !== undefined ? Number(args.xg) : DEFAULTS.xgWeight;

function ctxFor(data) {
  return buildContext(data.matches, { xgWeight });
}

const trTime = (d) => new Date(d).toLocaleString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 16);

function printPrediction(r, { date, compact = false } = {}) {
  const head = `${date ? trTime(date) + '  ' : ''}${r.homeTeam} - ${r.awayTeam}`;
  if (compact) {
    return [head.padEnd(48), pct(r.home, 0).padStart(5), pct(r.draw, 0).padStart(5), pct(r.away, 0).padStart(5),
      `${fx(r.lambdaHome)}-${fx(r.lambdaAway)}`.padStart(11), r.predicted.score.padStart(5), pct(r.over25, 0).padStart(6), pct(r.btts, 0).padStart(5),
      (r.referee?.name ?? '-').slice(0, 22).padStart(23)].join(' ');
  }
  const L = [];
  L.push(`\n=== ${head} ===`);
  L.push(`Beklenen gol (λ):   ${fx(r.lambdaHome)} - ${fx(r.lambdaAway)}   (düzeltmesiz: ${fx(r.base.home)} - ${fx(r.base.away)})`);
  L.push(`1 / X / 2:          ${pct(r.home)} / ${pct(r.draw)} / ${pct(r.away)}`);
  L.push(`Adil oran:          ${fx(1 / r.home)} / ${fx(1 / r.draw)} / ${fx(1 / r.away)}`);
  L.push(`2.5 Üst: ${pct(r.over25)}   1.5 Üst: ${pct(r.over15)}   3.5 Üst: ${pct(r.over35)}   KG Var: ${pct(r.btts)}`);
  L.push(`Tahmini skor:       ${r.predicted.score} (${pct(r.predicted.p)})  — en olası sonuç ve beklenen gol sayısıyla uyumlu skor`);
  L.push(`Tek tek en olası:   ${r.top.map((s) => `${s.score} (${pct(s.p)})`).join('  ')}`);
  if (r.surprise) L.push(`Sürpriz skor:       ${r.surprise.score} (${pct(r.surprise.p)}, ${r.surprise.reason})   diğer: ${r.surprise.alts.map((s) => `${s.score} (${pct(s.p)})`).join('  ')}`);
  const T = r.timing;
  L.push(`İlk yarı 1/X/2:     ${pct(T.ht.home)} / ${pct(T.ht.draw)} / ${pct(T.ht.away)}   İY 0.5Ü ${pct(T.ht05)}  İY 1.5Ü ${pct(T.ht15)}  2. yarı gol ${pct(T.sh05)}`);
  const L3 = ['1', 'X', '2'];
  let b = [0, 0, 0];
  T.htft.forEach((row, i) => row.forEach((p, j) => { if (p > b[0]) b = [p, i, j]; }));
  L.push(`En olası İY/MS:     ${L3[b[1]]}/${L3[b[2]]} (${pct(b[0])})   İlk golü: ${r.homeTeam} ${pct(T.firstGoal.home)} · ${r.awayTeam} ${pct(T.firstGoal.away)} · golsüz ${pct(T.firstGoal.none)}`);
  L.push(`Aralıkta gol olması: ${T.intervals.map((i) => `${i.label}' ${pct(i.pGoal, 0)}`).join('  ')}`);
  if (r.market) L.push(`İddaa (Nesine):     oran ${r.odds.ms.map((o) => fx(o)).join(' / ')} → paysız ${pct(r.market.home)} / ${pct(r.market.draw)} / ${pct(r.market.away)}   birleşik ${pct(r.combined.home)} / ${pct(r.combined.draw)} / ${pct(r.combined.away)}`);
  if (r.referee) L.push(`Hakem:              ${r.referee.name}${r.referee.n ? ` — ${r.referee.n} maç, ${fx(r.referee.goalsPM)} gol/maç, ${fx(r.referee.cardsPM)} kart puanı/maç, ev galibiyeti ${pct(r.referee.homeWinPct, 0)}` : ' — bu sezon veri yok'}`);
  if (r.expCards != null) L.push(`Beklenen kart puanı: ${fx(r.expCards, 1)}  (sarı=1, kırmızı=2)`);
  const ph = r.profiles.home, pa = r.profiles.away;
  if (ph.n && pa.n) {
    L.push(table([
      [r.homeTeam, ph.form, fx(ph.gf), fx(ph.ga), fx(ph.xgf), fx(ph.xga), fx(ph.shots, 1), fx(ph.sot, 1), fx(ph.poss, 0)],
      [r.awayTeam, pa.form, fx(pa.gf), fx(pa.ga), fx(pa.xgf), fx(pa.xga), fx(pa.shots, 1), fx(pa.sot, 1), fx(pa.poss, 0)],
    ], ['Sezon (son 10)', 'Form', 'AG', 'YG', 'xG+', 'xG-', 'Şut', 'İsab.', 'Top%']));
  }
  for (const n of r.notes) L.push(`* ${n}`);
  return L.join('\n');
}

async function main() {
  switch (cmd) {
    case 'veri-cek': case 'fetch': {
      await buildDataset(league, { seasons: Number(args.sezon ?? 3) });
      break;
    }
    case 'tahmin': case 'predict': {
      const data = loadDataset(league);
      const ctx = ctxFor(data);
      if (args.ev && args.dep) {
        const home = findTeam(args.ev, ctx.model.teams), away = findTeam(args.dep, ctx.model.teams);
        if (!home || !away) throw new Error(`Takım bulunamadı. Takımlar: ${ctx.model.teams.join(', ')}`);
        const split = (s) => (typeof s === 'string' ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);
        let referee = typeof args.hakem === 'string' ? args.hakem.toLocaleUpperCase('tr-TR') : undefined;
        if (referee && !ctx.refs.has(referee)) referee = [...ctx.refs.keys()].find((k) => normalize(k).includes(normalize(referee))) ?? referee;
        // Hakem verilmediyse, yaklaşan maçta atanmış hakemi kullan.
        if (!referee) referee = data.matches.find((m) => m.status !== 'FT' && m.home === home && m.away === away)?.referee;
        console.log(printPrediction(predictMatch(ctx, home, away, { referee, absentHome: split(args['eksik-ev']), absentAway: split(args['eksik-dep']), ...(({ odds, pi }) => ({ odds, pi }))(data.matches.find((m) => m.status !== 'FT' && m.home === home && m.away === away) ?? {}) })));
        break;
      }
      const days = Number(args.gun ?? 7);
      const now = Date.now();
      const up = data.matches.filter((m) => m.status === 'NS' && new Date(m.date) > now - 3 * 3600e3 && new Date(m.date) < now + days * 86400e3);
      if (!up.length) { console.log(`Önümüzdeki ${days} günde maç yok (veri ${data.updatedAt.slice(0, 16)} tarihli; 'veri-cek' ile güncelleyin).`); break; }
      // Otomatik ceza düşümü yalnızca takımın sıradaki ilk maçı için geçerli.
      const seen = new Set();
      const preds = up.map((m) => {
        const first = !seen.has(m.home) && !seen.has(m.away);
        seen.add(m.home); seen.add(m.away);
        if (!ctx.model.has(m.home) || !ctx.model.has(m.away)) return { m, r: null };
        return { m, r: predictMatch(ctx, m.home, m.away, { referee: m.referee, autoSuspensions: first, autoMissing: first, odds: m.odds, pi: m.pi }) };
      });
      console.log(`\n${data.name} — önümüzdeki ${days} gün (model: ${ctx.model.nMatches} maç, ev avantajı ×${fx(Math.exp(ctx.model.home))}, ρ=${fx(ctx.model.rho, 3)})\n`);
      console.log(['Tarih / Maç'.padEnd(48), '   1', '    X', '    2', '   λ ev-dep', ' Skor', ' 2.5Ü', '  KG', 'Hakem'.padStart(23)].join(' '));
      for (const { m, r } of preds) console.log(r ? printPrediction(r, { date: m.date, compact: true }) : `${m.date.slice(0, 16)}  ${m.home} - ${m.away}: modelde veri yok`);
      if (args.detay) {
        for (const { m, r } of preds) if (r) console.log(printPrediction(r, { date: m.date }));
      } else console.log(`\nAyrıntı için: --detay  |  Tek maç: node cli.js tahmin --lig ${league} --ev "${preds[0].m.home}" --dep "${preds[0].m.away}"`);
      break;
    }
    case 'takimlar': case 'teams': {
      const data = loadDataset(league);
      const ctx = ctxFor(data);
      const st = standings(ctx.seasonMatches);
      const rows = st.map((s, i) => {
        const k = ctx.model.idx.get(s.team);
        return [`${i + 1}. ${s.team}`, s.p, s.w, s.d, s.l, `${s.gf}:${s.ga}`, s.pts, s.form,
          fx(Math.exp(ctx.model.att[k])), fx(Math.exp(ctx.model.def[k])), fx(Math.exp(ctx.model.att[k] - ctx.model.def[k]))];
      });
      console.log(`\n${data.name} ${ctx.season}-${String(ctx.season + 1).slice(2)} — puan tablosu ve model güçleri (1.00 = lig ortalaması)\n`);
      console.log(table(rows, ['Takım', 'O', 'G', 'B', 'M', 'Gol', 'P', 'Form', 'Hücum', 'Savunma*', 'Güç']));
      console.log(`\n* Savunma: düşük = iyi (rakibe izin verilen gol çarpanı). Şut→gol vekili: isabetli şut ${fx(ctx.coef?.onTarget, 3)}, isabetsiz ${fx(ctx.coef?.offTarget, 3)} gol.`);
      break;
    }
    case 'takim': case 'team': {
      const data = loadDataset(league);
      const ctx = ctxFor(data);
      const team = findTeam(args.ad ?? '', ctx.model.teams);
      if (!team) throw new Error('Takım bulunamadı (--ad).');
      const p = teamProfile(ctx.seasonMatches, team, 99);
      console.log(`\n${team} — ${ctx.season} sezonu: ${p.n} maç, form ${p.form}`);
      console.log(`Gol: ${fx(p.gf)} attı / ${fx(p.ga)} yedi  |  xG vekili: ${fx(p.xgf)} / ${fx(p.xga)}  |  Şut ${fx(p.shots, 1)} (isabetli ${fx(p.sot, 1)})  |  Top ${fx(p.poss, 0)}%  |  Korner ${fx(p.corners, 1)}  |  Faul ${fx(p.fouls, 1)}`);
      console.log(`Gol yemeden: ${pct(p.cleanSheet, 0)}  |  KG var: ${pct(p.btts, 0)}  |  2.5 üst: ${pct(p.over25, 0)}  |  Sarı/maç ${fx(p.yc)}  Kırmızı/maç ${fx(p.rc)}`);
      const pl = ctx.players.filter((x) => x.team === team && x.apps > 0).sort((a, b) => b.minutes - a.minutes);
      if (pl.length) {
        console.log(`\nOyuncular — sarı kart limiti varsayımı: ${pl[0].yellowLimit}`);
        console.log(table(pl.map((x) => [x.name, x.pos ?? '', x.apps, x.starts, x.minutes, x.goals, x.assists, pct(x.goalShare, 0), x.yellows, x.reds,
          x.suspension ? `OLASI CEZALI: ${x.suspension}` : x.missing ? x.missing : x.yellowRisk ? 'Ceza sınırında' : '']),
        ['Oyuncu', 'Mevki', 'Maç', 'İlk11', 'Dk~', 'Gol', 'Asist', 'Gol payı', 'Sarı', 'Kırm.', 'Durum']));
      } else console.log('\n(Bu takım için oyuncu verisi yok.)');
      break;
    }
    case 'hakemler': case 'referees': {
      const data = loadDataset(league);
      const ctx = ctxFor(data);
      if (!ctx.refs.size) { console.log('Bu ligde hakem verisi yok (şu an yalnızca tur.1 / TFF).'); break; }
      const rows = [...ctx.refs.values()].sort((a, b) => b.n - a.n).map((r) => [r.name, r.n, fx(r.goalsPM), fx(r.cardsPM, 1), r.reds, fx(r.pensPM), pct(r.homeWinPct, 0), `×${fx(r.goalFactor, 3)}`]);
      console.log(`\nHakemler — lig ortalaması: ${fx(ctx.avg.goals)} gol, ${fx(ctx.avg.cards, 1)} kart puanı, ${fx(ctx.avg.pens)} penaltı golü, ev galibiyeti ${pct(ctx.avg.homeWin, 0)}\n`);
      console.log(table(rows, ['Hakem', 'Maç', 'Gol/m', 'Kart/m', 'Kırm.', 'Pen.gol/m', 'Ev G%', 'Model çarpanı']));
      const up = data.matches.filter((m) => m.status === 'NS' && m.referee);
      if (up.length) console.log(`\nAtanmış yaklaşan maçlar:\n` + up.map((m) => `  ${m.date.slice(0, 10)}  ${m.home} - ${m.away}: ${m.referee}`).join('\n'));
      break;
    }
    case 'hakem': {
      const data = loadDataset(league);
      const ctx = ctxFor(data);
      const q = normalize(args.ad ?? '');
      const r = [...ctx.refs.values()].find((x) => normalize(x.name).includes(q));
      if (!r) throw new Error('Hakem bulunamadı (--ad).');
      console.log(`\n${r.name}: ${r.n} maç, ${fx(r.goalsPM)} gol/maç, ${fx(r.cardsPM, 1)} kart puanı/maç, ${r.reds} kırmızı, ev galibiyeti ${pct(r.homeWinPct, 0)}\n`);
      console.log(r.matches.join('\n'));
      break;
    }
    case 'test': case 'backtest': {
      const data = loadDataset(league);
      console.log('Geriye dönük test çalışıyor (her maç günü için model yeniden kuruluyor)...');
      const res = backtest(data.matches, { season: args.sezon ? Number(args.sezon) : undefined, log: console.log });
      console.log(`\n${data.name} ${res.season} sezonu — ${res.nTest} test maçı (${res.withReferee} tanesinde hakem bilgisi)\n`);
      console.log(table(Object.entries(res.rows).map(([k, m]) => [k, m.n, fx(m.logLoss, 4), fx(m.brier, 4), fx(m.rps, 4), pct(m.accuracy), pct(m.exact), fx(m.scoreLogLoss, 3)]),
        ['Model', 'Maç', 'LogLoss↓', 'Brier↓', 'RPS↓', '1X2 isabet', 'Tam skor', 'Skor LL↓']));
      console.log('\nİlk yarı sonucu (İY skoru gol dakikalarından):');
      console.log(table(Object.entries(res.htRows).map(([k, m]) => [k, m.n, fx(m.logLoss, 4), fx(m.rps, 4), pct(m.accuracy)]), ['Model', 'Maç', 'LogLoss↓', 'RPS↓', 'İsabet']));
      console.log('\n↓ = düşük daha iyi. RPS, 1X2 tahminlerinde akademik standart ölçüttür.');
      break;
    }
    default:
      console.log(HELP);
  }
}

main().catch((e) => { console.error('Hata:', e.message); process.exit(1); });
