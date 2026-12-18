#!/usr/bin/env node
// Statik siteyi dist/ klasörüne derler (Cloudflare Pages vb. için).
//   node build.js                → mevcut verilerle derle
//   node build.js --fetch        → önce tüm liglerin verisini indir, sonra derle
//   node build.js --fetch --lig tur.1,eng.1
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildDataset, loadDataset } from './src/dataset.js';
import { LEAGUES } from './src/sources/espn.js';
import { backtest } from './src/backtest.js';
import { buildContext } from './src/predict.js';
import { parseArgs, played } from './src/util.js';

const ROOT = import.meta.dirname;
const DIST = path.join(ROOT, 'dist');
const args = parseArgs(process.argv.slice(2));
const log = (...a) => console.log(...a);

// Tarayıcıda çalışan saf modüller (node:* kullanmayanlar).
/**
 * Önbellek kırma: tarayıcılar (özellikle mobil) JS/CSS dosyalarını eski sürümden yükleyip yeni
 * index.html ile karıştırabiliyor. Tüm göreli import'lara ve index.html'deki dosyalara içerik
 * özetinden türetilen ?v=… eklenir; dosya değişince adres de değişir.
 */
function bustCache() {
  const files = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (f.name !== 'data') walk(p); } else if (/\.(js|css|html)$/.test(f.name)) files.push(p); } };
  walk(DIST);
  const h = crypto.createHash('sha1');
  for (const f of files.sort()) h.update(fs.readFileSync(f));
  const v = h.digest('hex').slice(0, 10);
  for (const f of files) {
    let s = fs.readFileSync(f, 'utf8');
    if (f.endsWith('.js')) s = s.replace(/((?:from|import)\s*\(?\s*['"])(\.{1,2}\/[^'"?]+\.js)(['"])/g, `$1$2?v=${v}$3`);
    if (f.endsWith('.html')) s = s.replace(/((?:src|href)=")((?:app\.js|style\.css))(")/g, `$1$2?v=${v}$3`);
    fs.writeFileSync(f, s);
  }
}

const BROWSER_MODULES =['util.js', 'predict.js', 'models/dixonColes.js', 'stats/team.js', 'stats/referee.js', 'stats/player.js', 'stats/timing.js', 'stats/market.js'];

// Tarayıcıya giden veriyi küçültür: yalnızca modelin ve arayüzün kullandığı alanlar.
function slimMatch(m) {
  const o = { id: m.id, league: m.league, season: m.season, date: m.date, status: m.status, home: m.home, away: m.away, hg: m.hg, ag: m.ag };
  if (m.stats) o.stats = m.stats;
  if (m.cards) o.cards = m.cards;
  if (m.referee) o.referee = m.referee;
  if (m.week) o.week = m.week;
  if (m.pi) o.pi = m.pi;
  if (m.odds) { const { names, ...odds } = m.odds; o.odds = odds; } // at: oranın alındığı an
  if (m.goals) o.goals = m.goals.map((g) => ({ side: g.side, min: g.min, half: g.half, ...(g.pen ? { pen: true } : {}) }));
  if (m.lineup) {
    const side = (s) => s && ({
      players: s.players.map((p) => ({ id: p.id, name: p.name, ...(p.pos ? { pos: p.pos } : {}), st: p.st, ...(p.in != null ? { in: p.in } : {}), ...(p.out != null ? { out: p.out } : {}) })),
      goals: (s.goals ?? []).map((g) => ({ id: g.id, name: g.name, min: g.min, type: g.type })),
      cards: (s.cards ?? []).map((c) => ({ id: c.id, name: c.name, type: c.type, min: c.min })),
      ...(s.assists?.length ? { assists: s.assists.map((a) => ({ id: a.id, name: a.name })) } : {}),
    });
    o.lineup = { home: side(m.lineup.home), away: side(m.lineup.away) };
  }
  return o;
}

async function main() {
  const wanted = typeof args.lig === 'string' ? args.lig.split(',') : Object.keys(LEAGUES);
  if (args.fetch) {
    for (const lig of wanted) {
      try { await buildDataset(lig, { seasons: 3, log: (s) => { if (!s.startsWith('  ESPN')) log(s); } }); }
      catch (e) { log(`! ${lig} indirilemedi: ${e.message}`); }
    }
  }

  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST, 'data'), { recursive: true });

  // Arayüz dosyaları + tarayıcı modülleri
  for (const f of fs.readdirSync(path.join(ROOT, 'web'))) fs.copyFileSync(path.join(ROOT, 'web', f), path.join(DIST, f));
  for (const f of BROWSER_MODULES) {
    const dst = path.join(DIST, 'src', f);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'src', f), dst);
  }
  fs.writeFileSync(path.join(DIST, '.nojekyll'), '');
  bustCache();

  const index = [];
  const search = { teams: [], players: [], referees: [] };
  for (const lig of Object.keys(LEAGUES)) {
    let data;
    try { data = loadDataset(lig); } catch { continue; }
    if (played(data.matches).length < 100) { log(`- ${lig}: yeterli maç yok (${played(data.matches).length}), atlandı`); continue; }
    try { buildLeague(lig, data, index, search); }
    catch (e) { log(`! ${lig} derlenemedi, atlandı: ${e.message}`); }
  }
  if (!index.length) throw new Error('Hiç veri yok. Önce: node build.js --fetch');
  fs.writeFileSync(path.join(DIST, 'data', 'index.json'), JSON.stringify({ builtAt: new Date().toISOString(), leagues: index }));
  fs.writeFileSync(path.join(DIST, 'data', 'search.json'), JSON.stringify(search));
  log(`\nSite derlendi: ${path.relative(process.cwd(), DIST) || DIST} (${index.length} lig)`);
}

function buildLeague(lig, data, index, search) {
  {
    const t0 = Date.now();
    const matches = data.matches.map(slimMatch);
    fs.writeFileSync(path.join(DIST, 'data', `${lig}.json`), JSON.stringify({ league: lig, name: data.name, updatedAt: data.updatedAt, matches }));

    const ctx = buildContext(data.matches);
    const upcoming = data.matches.filter((m) => m.status === 'NS' && new Date(m.date) > Date.now()).length;
    index.push({ code: lig, name: data.name, updatedAt: data.updatedAt, season: ctx.season, played: played(data.matches).length, upcoming, hasReferees: ctx.refs.size > 0 });
    const teams = [...new Set(ctx.seasonMatches.flatMap((m) => [m.home, m.away]))];
    for (const t of teams) search.teams.push({ name: t, league: lig });
    for (const p of ctx.players) if (p.apps > 0) search.players.push({ name: p.name, team: p.team, league: lig, goals: p.goals });
    for (const r of ctx.refs.values()) search.referees.push({ name: r.name, league: lig, n: r.n });

    // Geriye dönük testler: önceki sezon verisi olan son 2 sezon.
    const seasons = [...new Set(played(data.matches).map((m) => m.season))].sort().slice(1).slice(-2);
    const bt = {};
    for (const s of seasons) {
      const res = backtest(data.matches, { season: s });
      if (res.nTest) bt[s] = res;
    }
    fs.writeFileSync(path.join(DIST, 'data', `${lig}.backtest.json`), JSON.stringify(bt));
    log(`✓ ${lig}: ${matches.length} maç, ${upcoming} yaklaşan, test sezonları [${Object.keys(bt).join(', ')}] (${((Date.now() - t0) / 1000).toFixed(1)} sn)`);
  }
}

main().catch((e) => { console.error('Hata:', e.message); process.exit(1); });
