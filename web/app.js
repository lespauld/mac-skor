// Maç Skoru Analizi — arayüz. Tüm hesaplamalar engine.js ile tarayıcıda yapılır.
import * as E from './engine.js';
import { normalize } from './src/util.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pct = (x, d = 0) => (x == null || !Number.isFinite(x) ? '–' : (100 * x).toFixed(d) + '%');
const fx = (x, d = 2) => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(d));
const trDate = (d, withTime = true) => new Date(d).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', weekday: 'short', day: '2-digit', month: 'short', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) });
const seasonLabel = (s) => `${s}-${String(s + 1).slice(2)}`;
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);

// localStorage bazı gömülü ortamlarda kapalıdır; hata verirse ayarlar yalnızca hatırlanmaz.
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* yok say */ } } };
const state = { league: store.get('lig') || 'tur.1', leagues: [], ov: null, tab: 'upcoming', abs: { home: [], away: [] }, roster: { home: [], away: [] } };

function banner(msg, kind = 'err') {
  const b = $('#banner');
  if (!msg) { b.hidden = true; return; }
  b.className = `banner ${kind}`; b.textContent = msg; b.hidden = false;
}
const spinner = (t) => `<div class="card empty"><span class="spinner"></span>${t}</div>`;

// ---------- Araç ipucu (fare + dokunmatik) ----------
const tip = $('#tip');
function placeTip(x, y) {
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let px = x + 14, py = y + 14;
  if (px + w > innerWidth - 8) px = Math.max(8, x - w - 14);
  if (py + h > innerHeight - 8) py = Math.max(8, y - h - 14);
  tip.style.left = px + 'px'; tip.style.top = py + 'px';
}
let touchMode = false, tipTimer;
document.addEventListener('pointerdown', (e) => { touchMode = e.pointerType !== 'mouse'; }, true);
document.addEventListener('mouseover', (e) => {
  if (touchMode) return;
  const t = e.target.closest('[data-tip]');
  if (!t) { tip.hidden = true; return; }
  tip.innerHTML = t.dataset.tip; tip.hidden = false;
});
document.addEventListener('mousemove', (e) => { if (!tip.hidden && !touchMode) placeTip(e.clientX, e.clientY); });
document.addEventListener('click', (e) => {
  if (!touchMode) return;
  const t = e.target.closest('[data-tip]');
  if (!t || t.closest('tr.click, .mcard')) { tip.hidden = true; return; }
  tip.innerHTML = t.dataset.tip; tip.hidden = false;
  placeTip(e.clientX, e.clientY - 40);
  clearTimeout(tipTimer); tipTimer = setTimeout(() => (tip.hidden = true), 2500);
});
addEventListener('scroll', () => { if (touchMode) tip.hidden = true; }, { passive: true });

// ---------- Bileşenler ----------
function bar1x2(p, names, big = false) {
  const seg = (cls, v, lbl, name) => `<div class="${cls}" style="flex:${Math.max(v, 0.0001)}" data-tip="<b>${esc(name)}</b><br>${pct(v, 1)}">${v >= 0.2 ? `<span class="k">${lbl}</span>${pct(v)}` : v >= 0.12 ? pct(v) : ''}</div>`;
  return `<div class="bar1x2${big ? ' big' : ''}" role="img" aria-label="1 ${pct(p.home)}, X ${pct(p.draw)}, 2 ${pct(p.away)}">${seg('h', p.home, '1', names[0] + ' kazanır')}${seg('d', p.draw, 'X', 'Beraberlik')}${seg('a', p.away, '2', names[1] + ' kazanır')}</div>`;
}
const legend1x2 = (h = 'Ev sahibi', a = 'Deplasman') => `<div class="legend"><span><i style="background:var(--home)"></i>1 · ${esc(h)}</span><span><i style="background:var(--draw)"></i>X · Beraberlik</span><span><i style="background:var(--away)"></i>2 · ${esc(a)}</span></div>`;
const formBadges = (f) => `<span class="form" aria-label="Form ${esc(f)}">${[...(f || '')].map((c) => `<b class="${c}" title="${c === 'G' ? 'Galibiyet' : c === 'B' ? 'Beraberlik' : 'Mağlubiyet'}">${c}</b>`).join('')}</span>`;
const hbar = (v, max, label) => `<div class="cellbar"><div class="hbar"><span style="width:${Math.max(0, Math.min(100, (100 * v) / max))}%"></span></div><span class="num">${label}</span></div>`;
function dbar(f, span, label) {
  const d = Math.max(-span, Math.min(span, f - 1)), w = (50 * Math.abs(d)) / span;
  const s = d >= 0 ? `<span class="up" style="left:50%;width:${w}%"></span>` : `<span class="dn" style="left:${50 - w}%;width:${w}%"></span>`;
  return `<div class="cellbar"><div class="dbar" data-tip="${label}">${s}</div><span class="num">×${fx(f, 3)}</span></div>`;
}
function suspBadge(p) {
  if (p.suspension) return `<span class="badge crit"><span class="ic">⛔</span>Olası cezalı · ${esc(p.suspension)}</span>`;
  if (p.missing) return `<span class="badge serious"><span class="ic">✚</span>${esc(p.missing)}</span>`;
  if (p.yellowRisk) return `<span class="badge warn"><span class="ic">⚠</span>Ceza sınırında</span>`;
  return '';
}
const surpriseCell = (s) => (s ? `<span class="score surprise" data-tip="<b>Sürpriz skor</b> · ${esc(s.reason)}<br>Olasılık ${pct(s.p, 1)} · adil oran ${fx(1 / s.p)}">${s.score}</span>` : '<span class="muted">–</span>');
const posLabel = (p) => (!p ? '–' : p === 'G' ? 'KL' : /CD|CB|LB|RB|^D|WB/.test(p) ? 'DF' : /F$|^F|ST|CF|LW|RW/.test(p) ? 'FV' : 'OS');
// Model olasılığı ile iddaa oranından çıkan (paysız) olasılık farkı: + ise model seçimi piyasadan olası buluyor.
const edgeTag = (model, mkt) => {
  if (mkt == null || !Number.isFinite(mkt)) return '';
  const d = model - mkt;
  return Math.abs(d) < 0.03 ? `<span class="muted">≈</span>` : `<span class="${d > 0 ? 'edge-up' : 'edge-dn'}">${d > 0 ? '+' : '−'}${(100 * Math.abs(d)).toFixed(0)}</span>`;
};
const oddsTxt = (o) => (o ? o.map((x) => fx(x)).join(' · ') : '–');
function intervalChart(rows, names) {
  // rows: [{label, home, away}] beklenen gol; gruplu çubuklar, tek eksen
  const max = Math.max(0.05, ...rows.flatMap((r) => [r.home, r.away]));
  return `<div class="ivchart" role="img" aria-label="Dakika aralıklarına göre beklenen gol">${rows.map((r) => `
    <div class="iv"><div class="bars">
      <span class="h" style="height:${(100 * r.home) / max}%" data-tip="<b>${esc(names[0])}</b> · ${r.label}'<br>Beklenen gol ${fx(r.home)}"></span>
      <span class="a" style="height:${(100 * r.away) / max}%" data-tip="<b>${esc(names[1])}</b> · ${r.label}'<br>Beklenen gol ${fx(r.away)}"></span>
    </div><div class="lbl">${r.label}</div>${r.pGoal != null ? `<div class="pg">${pct(r.pGoal)}</div>` : ''}</div>`).join('')}</div>`;
}
const kpi = (v, l) => `<div class="kpi"><div class="l">${l}</div><div class="v num">${v}</div></div>`;
const table = (head, rows) => `<div class="scroll"><table><thead><tr>${head.map((h) => `<th class="${h.r ? 'r' : ''}">${h.t ?? h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
function fillSelect(sel, items, value, empty) {
  sel.innerHTML = (empty ? `<option value="">${esc(empty)}</option>` : '') + items.map((t) => `<option value="${esc(t.v ?? t)}">${esc(t.l ?? t)}</option>`).join('');
  if (value !== undefined) sel.value = value;
}
function flash(el) {
  if (!el) return;
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// ---------- Sekme: Tahminler ----------
function renderUpcoming() {
  const ov = state.ov, el = $('#tab-upcoming');
  let html = `<div class="kpis">
    ${kpi(ov.upcoming.length, 'Önümüzdeki 10 günde maç')}
    ${kpi(fx(ov.avg.goals), 'Bu sezon maç başı gol')}
    ${kpi(pct(ov.avg.homeWin), 'Ev sahibi galibiyet oranı')}
    ${kpi(`${ov.suspensions.length} / ${ov.missing.length}`, 'Olası cezalı / kadroda yok')}
  </div>`;
  if (!ov.upcoming.length) html += `<div class="card empty">Önümüzdeki 10 günde maç yok.</div>`;
  else {
    const absN = (p) => (p ? [...p.absences.home, ...p.absences.away].length : 0);
    const susB = (n) => (n ? ` <span class="badge crit" title="Cezalı veya kadroda olmayan oyuncu"><span class="ic">⛔</span>${n}</span>` : '');
    // Kısa oran satırı: 2.5 Alt/Üst ve KG Var/Yok (tamamı Maç Analizi'nde)
    const oddsMini = (p) => [p.odds?.au25 && `2.5 A ${fx(p.odds.au25[0])} Ü ${fx(p.odds.au25[1])}`, p.odds?.kg && `KG V ${fx(p.odds.kg[0])} Y ${fx(p.odds.kg[1])}`].filter(Boolean).join(' · ');
    const oddsCell = (p) => (p.odds?.ms ? `<span class="num" data-tip="Nesine oranı 1 · X · 2<br>Paysız olasılık: ${pct(p.market.home)} · ${pct(p.market.draw)} · ${pct(p.market.away)}${oddsTime(p) ? `<br>${oddsTime(p)} itibarıyla` : ''}<br>Tüm oranlar için maça dokunun">${oddsTxt(p.odds.ms)}</span>${oddsMini(p) ? `<div class="sub num">${oddsMini(p)}</div>` : ''}` : '<span class="muted">–</span>');
    const rows = ov.upcoming.map((u, i) => {
      const p = u.pred;
      if (!p) return `<tr><td class="num">${trDate(u.date)}</td><td>${esc(u.home)} – ${esc(u.away)}</td><td colspan="9" class="muted">Modelde yeterli veri yok</td></tr>`;
      return `<tr class="click" data-i="${i}" tabindex="0">
        <td class="num">${trDate(u.date)}${u.week ? `<div class="sub">${u.week}. hafta</div>` : ''}</td>
        <td><b>${esc(u.home)}</b> – <b>${esc(u.away)}</b>${susB(absN(p))}</td>
        <td style="min-width:200px">${bar1x2(p.p, [u.home, u.away])}</td>
        <td class="r">${oddsCell(p)}</td>
        <td class="r">${fx(p.lambda.home)} – ${fx(p.lambda.away)}</td>
        <td class="r score" data-tip="<b>Tahmini skor</b> ${p.predicted.score} (${pct(p.predicted.p, 1)})<br>Tek başına en olası skor: ${p.top[0].score} (${pct(p.top[0].p, 1)})">${p.predicted.score}</td>
        <td class="r">${surpriseCell(p.surprise)}</td>
        <td class="r">${pct(p.over25)}</td><td class="r">${pct(p.btts)}</td>
        <td class="r" data-tip="İlk yarı 1 · X · 2: ${pct(p.ht.home)} · ${pct(p.ht.draw)} · ${pct(p.ht.away)}">${pct(p.ht05)}</td>
        <td>${u.referee ? esc(u.referee) : '<span class="muted">Atanmadı</span>'}</td></tr>`;
    });
    const cards = ov.upcoming.map((u, i) => {
      const p = u.pred;
      if (!p) return `<div class="mcard"><div class="row1"><span>${trDate(u.date)}</span></div><div class="teams">${esc(u.home)} – ${esc(u.away)}</div><div class="muted">Modelde yeterli veri yok</div></div>`;
      return `<div class="mcard" data-i="${i}" role="button" tabindex="0">
        <div class="row1"><span>${trDate(u.date)}${u.week ? ` · ${u.week}. hafta` : ''}</span><span>${u.referee ? esc(u.referee) : 'Hakem atanmadı'}</span></div>
        <div class="teams">${esc(u.home)} – ${esc(u.away)}${susB(absN(p))}</div>
        ${bar1x2(p.p, [u.home, u.away])}
        <div class="row3"><span>Skor <b>${p.predicted.score}</b></span>${p.surprise ? `<span>Sürpriz <b class="surprise">${p.surprise.score}</b></span>` : ''}<span>Gol <b>${fx(p.lambda.home, 1)}–${fx(p.lambda.away, 1)}</b></span><span>2.5Ü <b>${pct(p.over25)}</b></span><span>KG <b>${pct(p.btts)}</b></span></div>
        <div class="row3"><span>İY 0.5Ü <b>${pct(p.ht05)}</b></span>${p.odds?.ms ? `<span>İddaa <b>${oddsTxt(p.odds.ms)}</b></span>` : ''}</div>
        ${oddsMini(p) ? `<div class="row3"><span>${oddsMini(p)}</span></div>` : ''}
      </div>`;
    });
    html += `<div class="card"><h2>Yaklaşan maç tahminleri</h2>
      <div class="only-desk">${table(['Tarih', 'Maç', 'Model 1 / X / 2', { t: 'İddaa 1·X·2', r: 1 }, { t: 'Beklenen gol', r: 1 }, { t: 'Tahmini skor', r: 1 }, { t: 'Sürpriz skor', r: 1 }, { t: '2.5 Üst', r: 1 }, { t: 'KG Var', r: 1 }, { t: 'İY 0.5 Üst', r: 1 }, 'Hakem'], rows)}</div>
      <div class="only-mob">${cards.join('')}</div>
      ${legend1x2()}<p class="sub">Ayrıntılı analiz için maça dokunun. İddaa oranları Nesine bülteninden alınır (yalnızca bültende olan maçlar).</p></div>`;
  }
  const outs = [...ov.suspensions, ...ov.missing];
  if (outs.length) {
    html += `<div class="card"><h2>Eksik olabilecek oyuncular</h2>${table(['Oyuncu', 'Takım', 'Mevki', { t: 'İlk 11', r: 1 }, { t: 'Gol', r: 1 }, { t: 'Sarı', r: 1 }, 'Durum'],
      outs.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.team)}</td><td>${posLabel(p.pos)}</td><td class="r">${p.starts}</td><td class="r">${p.goals}</td><td class="r">${p.yellows}</td><td>${suspBadge(p)}</td></tr>`))}
      <p class="sub">Cezalı: son maçta kırmızı kart ya da ${ov.yellowLimit}. sarı kart (varsayım; kesin kararlar federasyona aittir). "Kadroda yok": düzenli ilk 11 oyuncusu takımının son maçında maç kadrosunda değildi (sakatlık, kadro dışı vb. olabilir). İkisi de modelde otomatik düşülür.</p></div>`;
  }
  el.innerHTML = html;
  el.querySelectorAll('[data-i]').forEach((row) => {
    const go = () => { const u = ov.upcoming[row.dataset.i]; openMatch(u.home, u.away, u.referee); };
    row.addEventListener('click', go);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}

// ---------- Sekme: İddaa oranları ----------
// Nesine oranlarının dizilişi: ms/iy [1,X,2] · cs [1X,12,X2] · kg [Var,Yok] · au*/iy15 [Alt,Üst]
function oddsMarkets(p) {
  const q = p.p, h = p.ht;
  return [
    ['ms', 'Maç sonucu', ['1', 'X', '2'], [q.home, q.draw, q.away]],
    ['cs', 'Çifte şans', ['1-X', '1-2', 'X-2'], [q.home + q.draw, q.home + q.away, q.draw + q.away]],
    ['au15', 'Alt/Üst 1.5', ['Alt', 'Üst'], [1 - p.over15, p.over15]],
    ['au25', 'Alt/Üst 2.5', ['Alt', 'Üst'], [1 - p.over25, p.over25]],
    ['au35', 'Alt/Üst 3.5', ['Alt', 'Üst'], [1 - p.over35, p.over35]],
    ['kg', 'Karşılıklı gol', ['Var', 'Yok'], [p.btts, 1 - p.btts]],
    ['iy', 'İlk yarı', ['1', 'X', '2'], [h.home, h.draw, h.away]],
    ['iy15', 'İY Alt/Üst 1.5', ['Alt', 'Üst'], [1 - p.ht15, p.ht15]],
  ];
}
const VALUE_EDGE = 1.05; // model olasılığı × oran ≥ 1.05 → model bu seçimi değerli buluyor

/** Bir maçın tüm iddaa oranları: üstte iddaa oranı, altta modelin adil oranı; değerli olanlar yeşil. */
function oddsGrid(p) {
  return `<div class="odds-grid">${oddsMarkets(p).filter(([k]) => p.odds?.[k]).map(([k, t, labels, probs]) => `<div class="odds-mk"><div class="t">${t}</div><div class="o">${labels.map((l, i) => {
    const o = p.odds[k][i], val = probs[i] * o >= VALUE_EDGE;
    return `<div class="${val ? 'val' : ''}" data-tip="<b>${esc(t)} ${esc(l)}</b><br>İddaa ${fx(o)} → paylı olasılık %${(100 / o).toFixed(0)}<br>Model %${(100 * probs[i]).toFixed(0)} → adil oran ${fx(1 / probs[i])}${val ? '<br><b>Model değerli buluyor</b>' : ''}"><div class="k">${l}</div><div class="v">${fx(o)}</div><div class="f">${fx(1 / probs[i])}</div></div>`;
  }).join('')}</div></div>`).join('')}</div>`;
}
const oddsTime = (p) => (p.odds?.at ? new Date(p.odds.at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : null);

function oddsCard(r) {
  if (!r.odds?.ms) return `<div class="card"><h2>İddaa oranları</h2><p class="muted">Bu maç için Nesine bülteninde henüz oran yok (oranlar genellikle maçtan birkaç gün önce açılır).</p></div>`;
  return `<div class="card"><h2>İddaa oranları</h2>
    ${oddsGrid(r)}
    <p class="sub">Üstte iddaa oranı, altta modelin adil oranı (1 ÷ model olasılığı). Yeşil çerçeve: model olasılığı × oran ≥ ${VALUE_EDGE.toFixed(2)}, yani model bu seçeneği bahis sitesinden daha olası buluyor. Kaynak: Nesine bülteni${oddsTime(r) ? `, ${oddsTime(r)} itibarıyla` : ''} (site yaklaşık 2 saatte bir güncellenir).</p></div>`;
}

// ---------- Sekme: Rapor ----------
const UEFA = ['uefa.champions', 'uefa.europa', 'uefa.europa.conf'];
const addDays = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dow = (day) => new Date(day + 'T12:00:00Z').getUTCDay(); // 0 Pazar … 5 Cuma
/** Hazır dönemler (Türkiye saatine göre). Hafta sonu: Cuma–Pazartesi; Avrupa haftası: Salı–Perşembe. */
function presetRange(p) {
  const today = E.trDay(Date.now());
  if (p === 'we0' || p === 'we1') {
    const fri = addDays(today, -((dow(today) - 5 + 7) % 7) - (p === 'we1' ? 7 : 0));
    return [fri, addDays(fri, 3)];
  }
  if (p === 'eu0') { const tue = addDays(today, -((dow(today) - 2 + 7) % 7)); return [tue, addDays(tue, 2)]; }
  if (p === 'd7') return [addDays(today, -6), today];
  if (p === 'd30') return [addDays(today, -29), today];
  return null;
}
function setupReport() {
  $('#r-leagues').innerHTML = state.leagues.map((l) => '<label><input type="checkbox" value="' + l.code + '">' + esc(l.name) + '</label>').join('');
  const apply = () => {
    const p = document.querySelector('input[name=r-preset]:checked').value, r = presetRange(p);
    if (r) { $('#r-from').value = r[0]; $('#r-to').value = r[1]; }
    if (p !== 'custom') {
      const eu = p === 'eu0', wk = p === 'we0' || p === 'we1';
      document.querySelectorAll('#r-leagues input').forEach((i) => (i.checked = eu ? UEFA.includes(i.value) : wk ? !UEFA.includes(i.value) : true));
    }
  };
  document.querySelectorAll('input[name=r-preset]').forEach((i) => i.addEventListener('change', apply));
  for (const id of ['#r-from', '#r-to']) $(id).addEventListener('input', () => { document.querySelector('input[name=r-preset][value=custom]').checked = true; });
  $('#r-make').addEventListener('click', makeReport);
  apply();
}

let lastReport = null;
async function makeReport() {
  const out = $('#report-result');
  const leagues = [...document.querySelectorAll('#r-leagues input:checked')].map((i) => i.value);
  let from = $('#r-from').value, to = $('#r-to').value;
  if (!from || !to) { out.innerHTML = '<div class="card empty">Başlangıç ve bitiş tarihini seçin.</div>'; return; }
  if (from > to) [from, to] = [to, from];
  if (!leagues.length) { out.innerHTML = '<div class="card empty">En az bir lig seçin.</div>'; return; }
  out.innerHTML = spinner('Hazırlanıyor…');
  const t0 = performance.now();
  try {
    const rep = await E.report({ leagues, from, to, onProgress: (m) => { const sp = out.querySelector('.empty'); if (sp) sp.innerHTML = '<span class="spinner"></span>' + esc(m); } });
    rep.title = presetTitle(from, to);
    lastReport = rep;
    renderReport(rep, ((performance.now() - t0) / 1000).toFixed(1));
  } catch (e) { out.innerHTML = '<div class="card empty">Hata: ' + esc(e.message) + '</div>'; }
}
const dayTxt = (d, y = false) => new Date(d + 'T12:00:00Z').toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', ...(y ? { year: 'numeric' } : {}) });
const presetTitle = (from, to) => (from === to ? dayTxt(from, true) : dayTxt(from) + ' – ' + dayTxt(to, true));
const frac = (a, b) => (b ? a + '/' + b + ' (' + Math.round((100 * a) / b) + '%)' : '–');
const mark = (b) => (b ? '<b class="ok">✓</b>' : '<b class="no">✗</b>');

function reportParts(rep) {
  const S = rep.summary, res = (a, b) => (a > b ? '1' : a === b ? 'X' : '2');
  const kpis = S.n ? [
    ['Maç sonucu (1/X/2)', frac(S.outcome, S.n)], ['Tahmini skor tam isabet', frac(S.exact, S.n)], ['Sürpriz skor tam isabet', frac(S.sur, S.n)],
    ['Tahmini veya sürpriz skor', frac(S.either, S.n)], ['2.5 Alt/Üst', frac(S.o25, S.n)], ['Karşılıklı gol', frac(S.btts, S.n)],
    ['Maç başı gol (beklenen / gerçek)', fx(S.goalsPred) + ' / ' + fx(S.goals)], ['1/X/2 olasılık hatası (RPS)', fx(S.rps, 3)],
  ] : [];
  const leagueRows = rep.byLeague.filter((l) => l.n).map((l) => [l.name, l.n, frac(l.outcome, l.n), l.exact, l.sur, frac(l.o25, l.n), frac(l.btts, l.n), fx(l.goalsPred) + ' / ' + fx(l.goals)]);
  const M = rep.market, mrows = [];
  if (M.o25) mrows.push(['2.5 Alt/Üst isabet', frac(M.o25.model, M.o25.n), frac(M.o25.market, M.o25.n)], ['2.5 olasılık hatası (Brier)', fx(M.o25.bModel, 3), fx(M.o25.bMarket, 3)]);
  if (M.btts) mrows.push(['KG isabet', frac(M.btts.model, M.btts.n), frac(M.btts.market, M.btts.n)], ['KG olasılık hatası (Brier)', fx(M.btts.bModel, 3), fx(M.btts.bMarket, 3)]);
  const matches = rep.rows.slice().sort((a, b) => a.leagueName.localeCompare(b.leagueName, 'tr') || a.date.localeCompare(b.date)).map((x) => {
    const sc = x.done ? x.hg + '-' + x.ag : null;
    return { x, cells: [x.leagueName, trDate(x.date), x.home + ' – ' + x.away, sc ?? (x.status === 'NS' ? 'oynanmadı' : 'bitmedi'), x.pred, x.sur ?? '–', x.fav + ' ' + pct(x.favP), x.done ? x.fav === res(x.hg, x.ag) : null, pct(x.o25), x.done ? (x.o25 >= 0.5) === (x.hg + x.ag > 2.5) : null, pct(x.btts), x.done ? (x.btts >= 0.5) === (x.hg > 0 && x.ag > 0) : null, x.mo25 != null ? pct(x.mo25) : '–', x.mbtts != null ? pct(x.mbtts) : '–'], hitPred: sc === x.pred, hitSur: sc === x.sur };
  });
  return { S, kpis, leagueRows, mrows, M, matches };
}
const LEAGUE_HEAD = ['Lig', { t: 'Maç', r: 1 }, { t: '1/X/2', r: 1 }, { t: 'Tam skor', r: 1 }, { t: 'Sürpriz', r: 1 }, { t: '2.5 A/Ü', r: 1 }, { t: 'KG', r: 1 }, { t: 'Gol bekl. / gerçek', r: 1 }];
const MATCH_HEAD = ['Lig', 'Tarih', 'Maç', { t: 'Sonuç', r: 1 }, { t: 'Tahmin', r: 1 }, { t: 'Sürpriz', r: 1 }, { t: '1/X/2', r: 1 }, '', { t: '2.5Ü', r: 1 }, '', { t: 'KG', r: 1 }, '', { t: 'Piy. 2.5Ü', r: 1 }, { t: 'Piy. KG', r: 1 }];
const REPORT_NOTE = 'Tahminler sitenin şu anki model sürümüyle, her maç günü yalnızca o güne kadarki maçlar kullanılarak yeniden hesaplanır (maç öncesi bilgi). 2.5Ü ve KG: modelin "2.5 Üst" ve "KG Var" olasılığı; %50 ve üstü Üst/Var sayılır. Piyasa sütunları: Nesine oranından çıkan, bahis payı arındırılmış olasılık (yalnız oranı arşivlenmiş maçlar). Brier: olasılık hatası, düşük daha iyi; 0.25 her maça %50 demeye karşılık gelir. Az sayıda maçta sonuçların önemli bölümü şanstır.';

function renderReport(rep, secs) {
  const out = $('#report-result'), P = reportParts(rep), S = P.S;
  if (!rep.rows.length) { out.innerHTML = '<div class="card empty">Bu dönemde seçili liglerde maç yok (' + esc(rep.title) + ').</div>'; return; }
  const r = (cells) => '<tr>' + cells.map((c, i) => '<td class="' + (i ? 'r' : '') + '">' + esc(String(c)) + '</td>').join('') + '</tr>';
  const mrow = ({ x, cells, hitPred, hitSur }) => '<tr>' + cells.map((c, i) => {
    if (i === 7 || i === 9 || i === 11) return '<td class="c">' + (c == null ? '' : mark(c)) + '</td>';
    const cls = i >= 3 ? 'r' : '', hit = (i === 4 && hitPred) || (i === 5 && hitSur);
    return '<td class="' + cls + (i === 1 ? ' num' : '') + '">' + (hit ? '<b class="ok">' + esc(c) + '</b>' : esc(String(c))) + '</td>';
  }).join('') + '</tr>';
  out.innerHTML = '<div class="card report">'
    + '<div class="coupon-head"><div><h2 style="margin:0">Model raporu · ' + esc(rep.title) + '</h2><span class="sub">' + rep.byLeague.length + ' lig · ' + rep.rows.length + ' maç, ' + S.n + ' biten · ' + secs + ' sn</span></div>'
    + '<div class="form-row no-print"><button class="btn" id="r-word">Word olarak indir</button><button class="btn ghost" id="r-print">Yazdır / PDF</button></div></div>'
    + (S.n ? '<div class="kpis">' + P.kpis.map(([l, v]) => kpi(v, l)).join('') + '</div>' : '<p class="muted">Bu dönemde henüz biten maç yok; aşağıda maç öncesi tahminler listelenir.</p>')
    + (P.leagueRows.length > 1 ? '<h3>Lig lig</h3>' + table(LEAGUE_HEAD, P.leagueRows.map(r)) : '')
    + (P.mrows.length ? '<h3>2.5 Alt/Üst ve KG: model ve iddaa piyasası</h3>' + table(['', { t: 'Model', r: 1 }, { t: 'İddaa piyasası', r: 1 }], P.mrows.map(r)) + '<p class="sub">Oranı arşivlenmiş ' + (P.M.o25?.n ?? P.M.btts?.n) + ' biten maç.</p>' : '')
    + '<h3>Maç maç</h3>' + table(MATCH_HEAD, P.matches.map(mrow))
    + '<p class="sub">' + REPORT_NOTE + '</p></div>';
  $('#r-word').addEventListener('click', () => downloadWord(rep));
  $('#r-print').addEventListener('click', () => print());
}

/** Raporu Word'ün açabildiği HTML tabanlı .doc dosyası olarak indirir. */
function downloadWord(rep) {
  const P = reportParts(rep), S = P.S;
  const th = (h) => '<th style="background:#E8EEF6;border:1px solid #bbb;padding:3pt 5pt;text-align:left">' + esc(h.t ?? h) + '</th>';
  const td = (c, al) => '<td style="border:1px solid #bbb;padding:3pt 5pt;text-align:' + (al || 'left') + '">' + c + '</td>';
  const tbl = (head, rows) => '<table style="border-collapse:collapse;width:100%;font-size:9pt"><tr>' + head.map(th).join('') + '</tr>' + rows.join('') + '</table>';
  const plain = (cells) => '<tr>' + cells.map((c, i) => td(esc(String(c)), i ? 'right' : 'left')).join('') + '</tr>';
  const yes = (b) => (b == null ? '' : b ? '<span style="color:#1B7F2A;font-weight:bold">✓</span>' : '<span style="color:#C0392B;font-weight:bold">✗</span>');
  const mrow = ({ cells, hitPred, hitSur }) => '<tr>' + cells.map((c, i) => {
    if (i === 7 || i === 9 || i === 11) return td(yes(c), 'center');
    const hit = (i === 4 && hitPred) || (i === 5 && hitSur);
    return td(hit ? '<b style="color:#1B7F2A">' + esc(c) + '</b>' : esc(String(c)), i >= 3 ? 'right' : 'left');
  }).join('') + '</tr>';
  const h1 = (t) => '<h2 style="color:#1F3864;font-size:14pt;margin:14pt 0 6pt">' + esc(t) + '</h2>';
  const body = '<h1 style="color:#1F3864;font-size:20pt;margin:0">Model Raporu</h1>'
    + '<p style="color:#666">' + esc(rep.title) + ' · ' + rep.byLeague.length + ' lig · ' + rep.rows.length + ' maç, ' + S.n + ' biten · oluşturma ' + new Date().toLocaleString('tr-TR') + '</p>'
    + (S.n ? h1('Özet') + tbl(['Ölçü', 'Sonuç'], P.kpis.map(plain)) : '<p>Bu dönemde biten maç yok.</p>')
    + (P.leagueRows.length > 1 ? h1('Lig lig') + tbl(LEAGUE_HEAD, P.leagueRows.map(plain)) : '')
    + (P.mrows.length ? h1('2.5 Alt/Üst ve KG: model ve iddaa piyasası') + tbl(['', 'Model', 'İddaa piyasası'], P.mrows.map(plain)) : '')
    + h1('Maç maç') + tbl(MATCH_HEAD, P.matches.map(mrow))
    + '<p style="color:#666;font-size:8pt;font-style:italic">' + esc(REPORT_NOTE) + ' Bahis tavsiyesi değildir.</p>';
  const html = '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>Model Raporu</title>'
    + '<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View></w:WordDocument></xml><![endif]-->'
    + '<style>@page WordSection1{size:841.9pt 595.3pt;mso-page-orientation:landscape;margin:36pt}div.WordSection1{page:WordSection1}body{font-family:Arial;font-size:10pt}</style></head><body><div class="WordSection1">' + body + '</div></body></html>';
  const blob = new Blob(['﻿', html], { type: 'application/msword' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'Mac_Raporu_' + rep.from + '_' + rep.to + '.doc';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- Sekme: Kupon ----------
function setupCoupon() {
  const saved = JSON.parse(store.get('kupon') || '{}');
  const ligs = saved.leagues?.filter((l) => state.leagues.some((x) => x.code === l)) ?? [state.league];
  $('#c-leagues').innerHTML = state.leagues.map((l) => `<label><input type="checkbox" value="${l.code}" ${ligs.includes(l.code) ? 'checked' : ''}>${esc(l.name)}</label>`).join('');
  const mk = saved.markets ?? ['ms', 'cs', 'au25', 'kg'];
  $('#c-markets').innerHTML = Object.entries(E.MARKETS).map(([k, m]) => `<label><input type="checkbox" value="${k}" ${mk.includes(k) ? 'checked' : ''}>${esc(m.label)}</label>`).join('');
  for (const [id, key] of [['#c-count', 'count'], ['#c-days', 'days'], ['#c-minodd', 'minOdd']]) if (saved[key] != null) $(id).value = String(saved[key]);
  if (saved.useMarket != null) $('#c-market').checked = saved.useMarket;
  setupTarget(saved);
}

// Hedef toplam oran: kaydırıcı logaritmik (0 → 1.00, 1000 → 100.000); sayı kutusuna her değer
// yazılabilir (üst sınır yok), kaydırıcı dışında kalan değerde kaydırıcı uca yaslanır.
const T_MAX_LOG = 5;
const sliderToOdd = (v) => 10 ** ((v / 1000) * T_MAX_LOG);
const oddToSlider = (o) => Math.round((Math.log10(Math.max(o, 1)) / T_MAX_LOG) * 1000);
const niceOdd = (o) => (o < 10 ? Math.round(o * 100) / 100 : o < 100 ? Math.round(o * 10) / 10 : Math.round(o));
function setupTarget(saved) {
  const on = $('#c-target-on'), r = $('#c-target-r'), n = $('#c-target');
  if (saved.target) { on.checked = true; n.value = String(saved.target); }
  const sync = () => {
    const t = Number(n.value), active = on.checked && t > 1;
    $('.target-ctl').classList.toggle('off', !on.checked);
    $('#c-minodd').disabled = active;
    const N = Number($('#c-count').value) || E.autoCount(t);
    $('#c-perpick').textContent = active ? `Seçim başı ≈ ${fx(t ** (1 / N))} oran${Number($('#c-count').value) ? '' : ` · otomatik ${N} maç`} (en düşük oran bu hedeften belirlenir)` : on.checked ? 'Geçerli bir oran girin (1’den büyük).' : '';
  };
  r.addEventListener('input', () => { n.value = String(niceOdd(sliderToOdd(Number(r.value)))); on.checked = true; sync(); });
  n.addEventListener('input', () => { const t = Number(n.value); if (t > 0) r.value = String(Math.min(1000, oddToSlider(t))); on.checked = true; sync(); });
  const step = (k) => { const t = Math.max(1.01, Number(n.value) || 2); n.value = String(niceOdd(k > 0 ? (t < 1.5 ? t + 0.05 : t * 1.25) : Math.max(1.01, t < 1.5 ? t - 0.05 : t / 1.25))); r.value = String(Math.min(1000, oddToSlider(Number(n.value)))); on.checked = true; sync(); };
  $('#c-target-up').addEventListener('click', () => step(1));
  $('#c-target-dn').addEventListener('click', () => step(-1));
  on.addEventListener('change', sync);
  $('#c-count').addEventListener('change', sync);
  r.value = String(Math.min(1000, oddToSlider(Number(n.value))));
  sync();
}

// Son üretilen kupon ve "Tut" ile sabitlenen maçlar (anahtar: lig|ev|dep|tarih).
const cpn = { picks: [], locked: new Set(), opts: null };

async function makeCoupon(vary) {
  const out = $('#coupon-result');
  const opts = {
    leagues: [...document.querySelectorAll('#c-leagues input:checked')].map((i) => i.value),
    markets: [...document.querySelectorAll('#c-markets input:checked')].map((i) => i.value),
    count: Number($('#c-count').value), days: Number($('#c-days').value), minOdd: Number($('#c-minodd').value), vary,
    useMarket: $('#c-market').checked,
    target: $('#c-target-on').checked && Number($('#c-target').value) > 1 ? Number($('#c-target').value) : null,
  };
  if (!opts.target && !opts.count) opts.count = 3; // "Otomatik" yalnız hedef oranla anlamlı
  if (!opts.leagues.length) { out.innerHTML = `<div class="card empty">En az bir lig seçin.</div>`; return; }
  if (!opts.markets.length) { out.innerHTML = `<div class="card empty">En az bir bahis türü seçin.</div>`; return; }
  store.set('kupon', JSON.stringify({ ...opts, vary: undefined }));
  // Sabitlenen seçimler aynen kalır; "Tekrar üret"te önceki kupondaki diğer maçlar mümkünse getirilmez.
  opts.locked = cpn.picks.filter((p) => cpn.locked.has(p.key));
  opts.avoid = vary ? cpn.picks.filter((p) => !cpn.locked.has(p.key)).map((p) => p.key) : [];
  out.innerHTML = spinner(`${opts.leagues.length} ligin modeli kuruluyor ve maçlar taranıyor…`);
  await new Promise((r) => setTimeout(r, 30));
  try {
    const c = await E.coupon(opts);
    cpn.picks = c.picks; cpn.opts = opts;
    cpn.locked = new Set(c.picks.filter((p) => cpn.locked.has(p.key)).map((p) => p.key));
    renderCoupon(c, opts);
  } catch (e) { out.innerHTML = `<div class="card empty">Hata: ${esc(e.message)}</div>`; }
}

function renderCoupon(c, opts) {
  const out = $('#coupon-result');
  if (!c.picks.length) { out.innerHTML = `<div class="card empty">Seçilen ölçütlere uyan maç bulunamadı (${c.scanned} maç tarandı). Zaman aralığını genişletin, lig ekleyin veya oran sınırını düşürün.</div>`; return; }
  const lname = (code) => state.leagues.find((l) => l.code === code)?.name ?? code;
  const nLock = cpn.locked.size;
  out.innerHTML = `<div class="card">
    <div class="coupon-head">
      <div><h2 style="margin:0">${opts.vary ? 'Alternatif' : 'En olası'} kupon · ${c.picks.length} maç</h2><span class="sub">${c.scanned} maç tarandı, ${c.candidates} uygun aday${nLock ? ` · ${nLock} maç sabit` : ''}</span></div>
      <div class="coupon-total">
        ${c.target ? `<div><div class="l">Kupon oranı / hedef</div><div class="v">${fx(c.couponOdd)} <span class="sub">/ ${fx(c.target)}</span></div></div>` : ''}
        <div><div class="l">Tutma olasılığı</div><div class="v">${c.total >= 0.01 ? pct(c.total, 1) : `≈ 1/${Math.round(1 / c.total).toLocaleString('tr-TR')}`}</div></div>
        <div><div class="l">Adil toplam oran</div><div class="v">${fx(c.fairOdd)}</div></div>
        ${c.bookOdd ? `<div><div class="l">İddaa toplam oran</div><div class="v">${fx(c.bookOdd)}</div></div>` : ''}
      </div>
    </div>
    ${c.picks.length < (c.wanted ?? opts.count) && !(c.target && c.couponOdd >= c.target * 0.8) ? `<p class="sub">İstenen ${c.wanted ?? opts.count} maç yerine ${c.picks.length} uygun maç bulundu.</p>` : ''}
    ${c.target && c.couponOdd < c.target * 0.8 ? `<p class="sub">Hedef orana (${fx(c.target)}) ulaşılamadı: seçili bahis türlerinde en yüksek seçim oranı ${fx(c.maxOdd)}. Maç sayısını artırın, "Otomatik" seçin veya Doğru skor / Sürpriz skor / İY-MS gibi yüksek oranlı türleri ekleyin.</p>` : ''}
    ${c.picks.map((p) => {
      const on = cpn.locked.has(p.key);
      return `<div class="pick-row${on ? ' locked' : ''}">
      <div><div class="when">${trDate(p.date)} · ${esc(lname(p.league))}</div><div class="teams">${esc(p.home)} – ${esc(p.away)}</div></div>
      <div class="sel"><b class="${p.market === 'surpriz' ? 'surprise' : ''}">${esc(p.pick)}</b><div class="p">%${(100 * p.p).toFixed(1)} · adil ${fx(1 / p.p)}${p.odd ? ` · iddaa <b>${fx(p.odd)}</b>` : ''}</div>${p.odd && Math.abs(p.model - p.p) > 0.005 ? `<div class="p">yalnız model %${(100 * p.model).toFixed(0)}</div>` : ''}</div>
      <div class="bar">${hbar(p.p, 1, '')}</div>
      <button class="btn ghost lock" data-key="${esc(p.key)}" aria-pressed="${on}" title="${on ? 'Sabitlemeyi kaldır' : 'Bu seçimi sabitle: yeniden üretince kuponda kalır'}">${on ? '🔒 Sabit' : 'Tut'}</button>
      ${p.alt.length ? `<div class="when" style="grid-column:1/-1">Alternatif: ${p.alt.map((a) => `${esc(a.pick)} (%${(100 * a.p).toFixed(0)})`).join(' · ')}</div>` : ''}
    </div>`;
    }).join('')}
    <div class="form-row coupon-actions">
      <button class="btn" data-act="vary">Tekrar üret${nLock ? ` (${nLock} sabit kalır)` : ''}</button>
      <button class="btn ghost" data-act="best">En olası ile tamamla</button>
      ${nLock ? '<button class="btn ghost" data-act="clear">Sabitleri kaldır</button>' : ''}
    </div>
    <p class="sub">${opts.markets.includes('surpriz') && opts.markets.length > 1 && !opts.target ? 'Sürpriz skor seçili olduğu için kupona olasılığı en yüksek bir sürpriz skor eklendi (yalnız sürpriz skor seçerseniz tüm maçlar sürpriz skor olur). ' : ''}"Tut" ile sabitlediğiniz seçimler kuponda kalır; "Tekrar üret" kalan yerleri önceki kupondakilerden farklı maçlarla, olasılığa göre ağırlıklı rastgele doldurur. Olasılıklar modelden gelir${opts.useMarket ? '; iddaa oranı olan maçlarda model ile Nesine oranlarından çıkan (bahis payı arındırılmış) olasılığın eşit ağırlıklı ortalaması kullanılır' : ''}. Toplam olasılık maçların birbirinden bağımsız olduğu varsayımıyla çarpılarak bulunur. "Adil oran" = 1 ÷ olasılık; bahis sitesinin oranı bundan yüksekse model o seçimi değerli bulur. Bu bir örnektir, kazanç garantisi yoktur.</p>
  </div>`;
  out.querySelectorAll('button.lock').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.key;
    cpn.locked.has(k) ? cpn.locked.delete(k) : cpn.locked.add(k);
    renderCoupon(c, opts);
  }));
  out.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.act === 'clear') { cpn.locked.clear(); renderCoupon(c, opts); return; }
    makeCoupon(b.dataset.act === 'vary');
  }));
}

// ---------- Sekme: Maç Analizi ----------
async function loadRoster(side) {
  const team = $(side === 'home' ? '#f-home' : '#f-away').value;
  state.roster[side] = [];
  try { state.roster[side] = (await E.team(state.league, team)).players; } catch { /* oyuncu verisi yok */ }
  const sel = $(side === 'home' ? '#f-add-home' : '#f-add-away');
  const opts = state.roster[side].filter((p) => !state.abs[side].includes(p.name)).map((p) => ({ v: p.name, l: `${p.name} · ${p.goals} gol${p.assists ? ` ${p.assists} asist` : ''}${p.suspension ? ' · olası cezalı' : p.missing ? ' · kadroda yok' : ''}` }));
  fillSelect(sel, opts, '', state.roster[side].length ? '+ oyuncu ekle' : 'Bu takım için oyuncu verisi yok');
  sel.disabled = !state.roster[side].length;
}

function renderChips(side, auto = []) {
  const box = $(side === 'home' ? '#f-abs-home' : '#f-abs-away');
  const autoChips = $('#f-susp').checked ? auto.filter((a) => (a.suspension || a.missing) && !state.abs[side].includes(a.name)) : [];
  box.innerHTML = autoChips.map((a) => `<span class="chip auto" title="Otomatik: ${esc(a.suspension ?? a.missing)}">${a.suspension ? '⛔' : '✚'} ${esc(a.name)}</span>`).join('') +
    state.abs[side].map((n) => `<span class="chip">${esc(n)}<button data-rm="${esc(n)}" aria-label="${esc(n)} kaldır">×</button></span>`).join('');
  box.querySelectorAll('button[data-rm]').forEach((b) => b.addEventListener('click', () => {
    state.abs[side] = state.abs[side].filter((x) => x !== b.dataset.rm);
    loadRoster(side); runPredict();
  }));
}

function heatmap(m, home, away) {
  const steps = [0.005, 0.01, 0.02, 0.04, 0.06, 0.08, 0.11];
  const bucket = (p) => steps.filter((s) => p >= s).length;
  const dark = document.documentElement.dataset.theme === 'dark';
  const ink = (b) => (dark ? (b >= 6 ? '#191919' : '#efefef') : (b >= 4 ? '#ffffff' : '#191919'));
  let html = `<div class="heat" role="table" aria-label="Skor olasılık matrisi"><div></div>`;
  for (let y = 0; y < 7; y++) html += `<div class="ax">${y}</div>`;
  for (let x = 0; x < 7; x++) {
    html += `<div class="ax">${x}</div>`;
    for (let y = 0; y < 7; y++) {
      const p = m[x][y], b = bucket(p);
      html += `<div class="c" style="background:var(--seq-${b});color:${ink(b)}" data-tip="<b>${esc(home)} ${x} – ${y} ${esc(away)}</b><br>Olasılık: ${pct(p, 1)}">${p >= 0.01 ? (100 * p).toFixed(0) : ''}</div>`;
    }
  }
  return html + `</div><div class="heat-cap"><span>↓ ${esc(home)}</span><span>${esc(away)} →</span></div>
    <div class="ramp">Olasılık <span class="sw">${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<i style="background:var(--seq-${i})"></i>`).join('')}</span> %0 → %11+ · hücreler %</div>`;
}

function compareTable(r) {
  const a = r.profiles.home, b = r.profiles.away;
  const row = (l, k, d = 2, p = false) => `<tr><td>${l}</td><td class="r">${p ? pct(a[k]) : fx(a[k], d)}</td><td class="r">${p ? pct(b[k]) : fx(b[k], d)}</td></tr>`;
  return table(['Son 10 maç', { t: esc(r.homeTeam), r: 1 }, { t: esc(r.awayTeam), r: 1 }], [
    `<tr><td>Form</td><td class="r">${formBadges(a.form)}</td><td class="r">${formBadges(b.form)}</td></tr>`,
    row('Attığı gol / maç', 'gf'), row('Yediği gol / maç', 'ga'), row('xG vekili (üretilen)', 'xgf'), row('xG vekili (izin verilen)', 'xga'),
    row('Şut', 'shots', 1), row('İsabetli şut', 'sot', 1), row('Topa sahip olma %', 'poss', 0), row('Korner', 'corners', 1),
    row('Sarı kart / maç', 'yc'), row('Gol yemeden', 'cleanSheet', 0, true), row('2.5 üst', 'over25', 0, true), row('KG var', 'btts', 0, true),
  ]);
}

function timingCard(r) {
  const T = r.timing, L = ['1', 'X', '2'];
  const th = T.teams.home, ta = T.teams.away;
  const max = Math.max(...T.htft.flat());
  const htft = `<div class="htft" role="table" aria-label="İlk yarı / maç sonu olasılıkları"><div></div>${L.map((l) => `<div class="ax">MS ${l}</div>`).join('')}
    ${T.htft.map((row, a) => `<div class="ax">İY ${L[a]}</div>${row.map((p, b) => { const k = Math.min(7, Math.round((7 * p) / max)); return `<div class="c" style="background:var(--seq-${k});color:${k >= 4 ? '#fff' : 'inherit'}" data-tip="<b>İY ${L[a]} / MS ${L[b]}</b><br>${pct(p, 1)}">${pct(p)}</div>`; }).join('')}`).join('')}</div>`;
  const trow = (l, a, b) => `<tr><td>${l}</td><td class="r">${a}</td><td class="r">${b}</td></tr>`;
  return `<div class="card"><h2>İlk yarı ve gol zamanlaması</h2>
    ${bar1x2(r.ht, [r.homeTeam, r.awayTeam])}
    <div class="tiles">
      <div class="tile"><div class="l">İY beklenen gol</div><div class="v">${fx(T.htLambda.home)} – ${fx(T.htLambda.away)}</div></div>
      <div class="tile"><div class="l">İY 0.5 Üst</div><div class="v">${pct(r.ht05)}</div></div>
      <div class="tile"><div class="l">İY 1.5 Üst</div><div class="v">${pct(r.ht15)}</div></div>
      <div class="tile"><div class="l">2. yarıda gol</div><div class="v">${pct(r.sh05)}</div></div>
      <div class="tile"><div class="l">İlk golü ${esc(r.homeTeam)}</div><div class="v">${pct(T.firstGoal.home)}</div></div>
      <div class="tile"><div class="l">İlk golü ${esc(r.awayTeam)}</div><div class="v">${pct(T.firstGoal.away)}</div></div>
    </div>
    <div class="grid g2">
      <div><h3>Dakika aralıklarına göre beklenen gol</h3>${intervalChart(T.intervals, [r.homeTeam, r.awayTeam])}
        <div class="legend"><span><i style="background:var(--home)"></i>${esc(r.homeTeam)}</span><span><i style="background:var(--away)"></i>${esc(r.awayTeam)}</span><span>Alttaki %: o aralıkta gol olma olasılığı</span></div></div>
      <div><h3>İlk yarı / maç sonu</h3>${htft}</div>
    </div>
    ${th && ta ? table(['Son ~1 yıl', { t: esc(r.homeTeam), r: 1 }, { t: esc(r.awayTeam), r: 1 }], [
      trow('Maç', th.n, ta.n),
      trow('İlk golü atan taraf oldu', pct(th.scoredFirstPct), pct(ta.scoredFirstPct)),
      trow('Ortalama ilk gol dakikası (attığında)', fx(th.avgFirstGoalMin, 0), fx(ta.avgFirstGoalMin, 0)),
      trow('Gollerinin ilk yarıdaki payı', pct(th.firstHalfScored), pct(ta.firstHalfScored)),
      trow('Yediği gollerin ilk yarıdaki payı', pct(th.firstHalfConceded), pct(ta.firstHalfConceded)),
      trow('76–90+ dakikada attığı gol', th.scored[5], ta.scored[5]),
      trow('76–90+ dakikada yediği gol', th.conceded[5], ta.conceded[5]),
    ]) : ''}
    <p class="sub">Gol dakikaları ESPN maç olaylarından alınır. Takımın attığı/yediği gollerin dakika dağılımı lig ortalamasıyla harmanlanır (az veride aşırı uç değerleri önlemek için). İlk ve ikinci yarı gol sayıları bağımsız Poisson kabul edilir.</p></div>`;
}

function marketCard(r) {
  if (!r.market) return '';
  const M = r.market, C = r.combined, O = r.odds;
  const row = (l, model, mkt, odd, comb) => `<tr><td>${l}</td><td class="r">${pct(model)}</td><td class="r">${mkt != null ? pct(mkt) : '–'}</td><td class="r">${odd ? fx(odd) : '–'}</td><td class="r">${edgeTag(model, mkt)}</td><td class="r"><b>${comb != null ? pct(comb) : '–'}</b></td></tr>`;
  return `<div class="card"><h2>Model ve iddaa karşılaştırması</h2>
    ${table(['Seçim', { t: 'Model', r: 1 }, { t: 'İddaa (paysız)', r: 1 }, { t: 'Oran', r: 1 }, { t: 'Fark', r: 1 }, { t: 'Birleşik', r: 1 }], [
      row('MS 1', r.p.home, M.home, O.ms?.[0], C.home), row('MS X', r.p.draw, M.draw, O.ms?.[1], C.draw), row('MS 2', r.p.away, M.away, O.ms?.[2], C.away),
      row('1.5 Üst', r.over15, M.over15, O.au15?.[1], C.over15), row('2.5 Üst', r.over25, M.over25, O.au25?.[1], C.over25), row('3.5 Üst', r.over35, M.over35, O.au35?.[1], C.over35),
      row('KG Var', r.btts, M.btts, O.kg?.[0], C.btts),
      ...(M.iy ? [row('İY 1', r.ht.home, M.iy.home, O.iy?.[0], C.ht?.home), row('İY X', r.ht.draw, M.iy.draw, O.iy?.[1], C.ht?.draw), row('İY 2', r.ht.away, M.iy.away, O.iy?.[2], C.ht?.away)] : []),
      ...(M.ht15 != null ? [row('İY 1.5 Üst', r.ht15, M.ht15, O.iy15?.[1], C.ht15)] : []),
    ])}
    <p class="sub">Kaynak: Nesine iddaa bülteni (maç öncesi oranlar). Bahis payı ${pct(M.margin, 1)}; "paysız" olasılık bu pay oranlara orantılı dağıtılarak çıkarılır. Fark = model − iddaa (puan); + ise model o seçimi piyasadan daha olası görüyor. Birleşik = %${Math.round(100 * (1 - C.weight))} model + %${Math.round(100 * C.weight)} piyasa.</p></div>`;
}

let predictSeq = 0;
async function runPredict() {
  const home = $('#f-home').value, away = $('#f-away').value, out = $('#match-result');
  if (!home || !away) return;
  if (home === away) { out.innerHTML = `<div class="card empty">Farklı iki takım seçin.</div>`; return; }
  const seq = ++predictSeq;
  try {
    const r = await E.predict(state.league, { ev: home, dep: away, hakem: $('#f-ref').value, eksikEv: state.abs.home, eksikDep: state.abs.away, ceza: $('#f-susp').checked, hakemEtki: $('#f-refeff').checked });
    if (seq !== predictSeq) return;
    renderChips('home', r.absences.home); renderChips('away', r.absences.away);
    const ref = r.referee, avg = state.ov.avg;
    const adjusted = Math.abs(r.lambda.home - r.base.home) > 0.005 || Math.abs(r.lambda.away - r.base.away) > 0.005;
    out.innerHTML = `
      <div class="card">
        <div class="matchhead">
          <div class="team">${esc(r.homeTeam)}</div>
          <div class="xg"><div class="v">${fx(r.lambda.home)} – ${fx(r.lambda.away)}</div><div class="l">beklenen gol${adjusted ? ` · düzeltmesiz ${fx(r.base.home)} – ${fx(r.base.away)}` : ''}</div></div>
          <div class="team away">${esc(r.awayTeam)}</div>
        </div>
        ${bar1x2(r.p, [r.homeTeam, r.awayTeam], true)}
        ${legend1x2(r.homeTeam, r.awayTeam)}
        <div class="tiles">
          <div class="tile wide"><div class="l">Adil oran 1 / X / 2</div><div class="v">${fx(1 / r.p.home)} · ${fx(1 / r.p.draw)} · ${fx(1 / r.p.away)}</div></div>
          <div class="tile"><div class="l">1.5 Üst</div><div class="v">${pct(r.over15)}</div></div>
          <div class="tile"><div class="l">2.5 Üst</div><div class="v">${pct(r.over25)}</div></div>
          <div class="tile"><div class="l">3.5 Üst</div><div class="v">${pct(r.over35)}</div></div>
          <div class="tile"><div class="l">Karşılıklı gol</div><div class="v">${pct(r.btts)}</div></div>
          <div class="tile"><div class="l">Beklenen kart puanı</div><div class="v">${fx(r.expCards, 1)}</div></div>
          <div class="tile"><div class="l">Tahmini skor</div><div class="v">${r.predicted.score}</div><div class="l">en olası tek skor ${r.top[0].score} (${pct(r.top[0].p)})</div></div>
          ${r.surprise ? `<div class="tile surprise-tile"><div class="l">Sürpriz skor</div><div class="v">${r.surprise.score}</div><div class="l">${pct(r.surprise.p, 1)} · ${esc(r.surprise.reason)}</div></div>` : ''}
        </div>
        ${r.notes.length ? `<ul class="notes">${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      </div>
      <div class="grid g2">
        <div class="card"><h2>Skor olasılıkları</h2>${heatmap(r.matrix, r.homeTeam, r.awayTeam)}
          <h3 style="margin-top:16px">Tek tek en olası skorlar</h3>
          <p class="sub">Tek bir skorun olasılığı en fazla %10–15'tir ve en olası tek skor neredeyse her zaman 1-1, 1-0 gibi düşük skordur: gollü maç ihtimali çok sayıda farklı skora bölünür. "Tahmini skor" bu yüzden en olası sonuç (1/X/2) ve beklenen gol sayısıyla uyumlu skor olarak seçilir.</p>
          ${table(['Skor', { t: 'Olasılık', r: 1 }], r.top.map((s) => `<tr><td class="score">${s.score}</td><td>${hbar(s.p, r.top[0].p, pct(s.p, 1))}</td></tr>`))}
          ${r.surprise ? `<h3 style="margin-top:16px">Sürpriz skorlar</h3>
          ${table(['Skor', 'Neden', { t: 'Olasılık', r: 1 }, { t: 'Adil oran', r: 1 }], [r.surprise, ...r.surprise.alts].map((s, i) => `<tr><td class="score${i ? '' : ' surprise'}">${s.score}</td><td>${esc(s.reason)}</td><td class="r">${pct(s.p, 1)}</td><td class="r">${fx(1 / s.p)}</td></tr>`))}
          <p class="sub">Sürpriz skor: en olası 3 skorun ve tahmini skorun dışında kalan, en az 3 gollü (ve tahmini skordan daha gollü) skorlar arasında en olası olanı. Olasılığı %2'nin altındaki skorlar dikkate alınmaz. Tutma şansı düşüktür; adil oran bunu gösterir.</p>` : ''}
        </div>
        <div>
          <div class="card"><h2>Takım karşılaştırması</h2>${compareTable(r)}</div>
          <div class="card"><h2>Hakem</h2>${ref ? (ref.n ? `<p><b>${esc(ref.name)}</b> — bu sezon ${ref.n} maç</p>
            ${table(['', { t: 'Hakem', r: 1 }, { t: 'Lig ort.', r: 1 }], [
              `<tr><td>Gol / maç</td><td class="r">${fx(ref.goalsPM)}</td><td class="r">${fx(avg.goals)}</td></tr>`,
              `<tr><td>Kart puanı / maç</td><td class="r">${fx(ref.cardsPM, 1)}</td><td class="r">${fx(avg.cards, 1)}</td></tr>`,
              `<tr><td>Penaltı golü / maç</td><td class="r">${fx(ref.pensPM)}</td><td class="r">${fx(avg.pens)}</td></tr>`,
              `<tr><td>Ev sahibi galibiyeti</td><td class="r">${pct(ref.homeWinPct)}</td><td class="r">${pct(avg.homeWin)}</td></tr>`])}
            <p class="sub">Modeldeki gol çarpanı ×${fx(ref.goalFactor, 3)} (az maçlı hakemler lig ortalamasına çekilir).</p>`
            : `<p>${esc(ref.name)} — bu sezon veri yok.</p>`) : '<p class="muted">Hakem seçilmedi.</p>'}</div>
        </div>
      </div>
      ${timingCard(r)}
      ${oddsCard(r)}
      ${marketCard(r)}
      <div class="card"><h2>Aralarındaki son maçlar</h2>${r.h2h.length ? table(['Tarih', 'Maç', { t: 'Skor', r: 1 }], r.h2h.map((m) => `<tr><td class="num">${new Date(m.date).toLocaleDateString('tr-TR')}</td><td>${esc(m.home)} – ${esc(m.away)}</td><td class="r score">${m.hg}–${m.ag}</td></tr>`)) : '<p class="muted">Veri setinde karşılaşma yok.</p>'}</div>`;
  } catch (e) {
    if (seq === predictSeq) out.innerHTML = `<div class="card empty">Hata: ${esc(e.message)}</div>`;
  }
}

function setupMatchForm() {
  const ov = state.ov;
  fillSelect($('#f-home'), ov.teams, ov.teams[0]);
  fillSelect($('#f-away'), ov.teams, ov.teams[1]);
  fillSelect($('#f-ref'), ov.referees.map((r) => ({ v: r.name, l: `${r.name} (${r.n} maç)` })), '', ov.referees.length ? 'Hakem yok / bilinmiyor' : 'Bu ligde hakem verisi yok');
}

async function openMatch(home, away, referee) {
  state.abs = { home: [], away: [] };
  $('#f-home').value = home; $('#f-away').value = away;
  $('#f-ref').value = referee && state.ov.referees.some((r) => r.name === referee) ? referee : '';
  $('#match-result').innerHTML = spinner('Hesaplanıyor…');
  selectTab('match', { load: false });
  scrollTo({ top: 0 });
  await Promise.all([loadRoster('home'), loadRoster('away')]);
  runPredict();
}

// ---------- Sekme: Puan Durumu ----------
function renderTable() {
  const ov = state.ov, maxP = Math.max(...ov.standings.map((s) => s.power));
  const rows = ov.standings.map((s) => `<tr class="click" data-team="${esc(s.team)}" tabindex="0">
    <td class="r">${s.rank}</td><td><b>${esc(s.team)}</b></td><td class="r">${s.p}</td><td class="r">${s.w}</td><td class="r">${s.d}</td><td class="r">${s.l}</td>
    <td class="r">${s.gf}:${s.ga}</td><td class="r"><b>${s.pts}</b></td><td>${formBadges(s.form)}</td>
    <td class="r">${fx(s.att)}</td><td class="r">${fx(s.def)}</td><td style="min-width:130px" data-tip="<b>${esc(s.team)}</b><br>Güç = hücum ÷ savunma = ${fx(s.power)}<br>1.00 = lig ortalaması">${hbar(s.power, maxP, fx(s.power))}</td></tr>`);
  $('#tab-table').innerHTML = `<div class="card"><h2>${esc(ov.name)} ${seasonLabel(ov.season)} puan durumu ve model güçleri</h2>
    ${table([{ t: '#', r: 1 }, 'Takım', { t: 'O', r: 1 }, { t: 'G', r: 1 }, { t: 'B', r: 1 }, { t: 'M', r: 1 }, { t: 'Gol', r: 1 }, { t: 'P', r: 1 }, 'Son 5', { t: 'Hücum', r: 1 }, { t: 'Savunma', r: 1 }, 'Model gücü'], rows)}
    <p class="sub">Hücum: lig ortalamasına göre gol üretme çarpanı (yüksek = iyi). Savunma: rakibe izin verilen gol çarpanı (düşük = iyi). Takıma dokunarak profilini açın.</p></div>
    <div class="card"><h2>Son oynanan maçlar</h2>${table(['Tarih', 'Maç', { t: 'Skor', r: 1 }, { t: 'Şut (isabetli)', r: 1 }, 'Hakem'],
      ov.recent.map((m) => `<tr><td class="num">${trDate(m.date, false)}</td><td>${esc(m.home)} – ${esc(m.away)}</td><td class="r score">${m.hg}–${m.ag}</td>
        <td class="r">${m.stats?.home?.shots != null ? `${m.stats.home.shots} (${m.stats.home.sot}) – ${m.stats.away.shots} (${m.stats.away.sot})` : '–'}</td><td>${esc(m.referee ?? '–')}</td></tr>`))}</div>`;
  $('#tab-table').querySelectorAll('tr[data-team]').forEach((tr) => {
    const go = () => openTeam(tr.dataset.team);
    tr.addEventListener('click', go);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}

// ---------- Sekme: Takım ----------
async function renderTeam() {
  const out = $('#team-result'), name = $('#t-team').value;
  out.innerHTML = spinner('Yükleniyor…');
  try {
    const t = await E.team(state.league, name), p = t.profile;
    const maxMin = Math.max(1, ...t.players.map((x) => x.minutes));
    out.innerHTML = `
      <div class="kpis">
        ${kpi(`${fx(p.gf)} / ${fx(p.ga)}`, 'Attığı / yediği gol (maç başı)')}
        ${kpi(`${fx(p.xgf)} / ${fx(p.xga)}`, 'xG vekili üretilen / izin verilen')}
        ${kpi(`${fx(t.att)} / ${fx(t.def)}`, 'Model hücum / savunma')}
        ${kpi(`${fx(p.shots, 1)} (${fx(p.sot, 1)})`, 'Şut (isabetli) / maç')}
        ${kpi(fx(p.poss, 0) + '%', 'Topa sahip olma')}
        ${kpi(pct(p.cleanSheet), 'Gol yemeden biten maç')}
      </div>
      <div class="card"><h2>Oyuncular</h2>${t.players.length ? table(['Oyuncu', 'Mevki', { t: 'Maç', r: 1 }, { t: 'İlk 11', r: 1 }, 'Dakika', { t: 'Gol', r: 1 }, { t: 'Asist', r: 1 }, { t: 'Gol payı', r: 1 }, { t: 'Sarı', r: 1 }, { t: 'Kırm.', r: 1 }, 'Durum'],
        t.players.map((x) => `<tr data-player="${esc(x.name)}"><td>${esc(x.name)}</td><td>${posLabel(x.pos)}</td><td class="r">${x.apps}</td><td class="r">${x.starts}</td><td style="min-width:120px">${hbar(x.minutes, maxMin, x.minutes)}</td><td class="r">${x.goals}${x.pens ? ` <span class="sub">(${x.pens}P)</span>` : ''}</td><td class="r">${x.assists || '–'}</td><td class="r">${pct(x.goalShare)}</td><td class="r">${x.yellows}</td><td class="r">${x.reds}</td><td>${suspBadge(x)}</td></tr>`))
        + `<p class="sub">Kaynak: ${state.league === 'tur.1' ? 'TFF maç sayfaları' : 'ESPN maç kadroları'} (bu sezon). Dakikalar ilk 11 ve değişikliklerden hesaplanır. Varsayım: ${t.yellowLimit} sarı kart = 1 maç ceza. "Kadroda yok": düzenli ilk 11 oyuncusu son maçın kadrosunda değildi.</p>`
        : '<p class="muted">Bu takım için oyuncu verisi yok.</p>'}</div>
      ${t.timing?.n ? `<div class="card"><h2>Gol zamanlaması (son ~1 yıl, ${t.timing.n} maç)</h2>
        <div class="kpis">${kpi(pct(t.timing.scoredFirstPct), 'İlk golü atan taraf')}${kpi(fx(t.timing.avgFirstGoalMin, 0) + "'", 'Ortalama ilk gol dakikası')}${kpi(pct(t.timing.firstHalfScored), 'Gollerin ilk yarı payı')}${kpi(pct(t.timing.firstHalfConceded), 'Yenen gollerin ilk yarı payı')}</div>
        ${table(['Dakika', { t: 'Attığı', r: 1 }, { t: 'Yediği', r: 1 }, 'Attığı gollerin dağılımı', { t: 'Lig', r: 1 }], t.intervals.map((iv, i) => `<tr><td>${iv}</td><td class="r">${t.timing.scored[i]}</td><td class="r">${t.timing.conceded[i]}</td><td style="min-width:140px">${hbar(t.timing.scoredShare[i], 0.4, pct(t.timing.scoredShare[i]))}</td><td class="r">${pct(t.timingLeague[i])}</td></tr>`))}
        <p class="sub">Dağılım sütunu lig ortalamasıyla harmanlanmış paydır; modelde ilk yarı / İY-MS ve dakika aralığı olasılıkları buradan hesaplanır.</p></div>` : ''}
      <div class="card"><h2>Sezon maçları</h2>${table(['Tarih', 'Maç', { t: 'Skor', r: 1 }, 'Sonuç', { t: 'Şut (isab.)', r: 1 }, 'Hakem'], t.matches.map((m) => {
        const isH = m.home === t.team, gf = isH ? m.hg : m.ag, ga = isH ? m.ag : m.hg, res = gf > ga ? 'G' : gf === ga ? 'B' : 'M';
        const s = m.stats?.[isH ? 'home' : 'away'];
        return `<tr><td class="num">${trDate(m.date, false)}</td><td>${esc(m.home)} – ${esc(m.away)}</td><td class="r score">${m.hg}–${m.ag}</td><td>${formBadges(res)}</td><td class="r">${s?.shots != null ? `${s.shots} (${s.sot})` : '–'}</td><td>${esc(m.referee ?? '–')}</td></tr>`;
      }))}</div>`;
  } catch (e) { out.innerHTML = `<div class="card empty">Hata: ${esc(e.message)}</div>`; }
}
async function openTeam(name, player) {
  $('#t-team').value = name;
  selectTab('team', { load: false });
  await renderTeam();
  if (player) flash([...document.querySelectorAll('#team-result tr[data-player]')].find((tr) => tr.dataset.player === player));
  else scrollTo({ top: 0 });
}

// ---------- Sekme: Hakemler ----------
function renderRefs() {
  const ov = state.ov, el = $('#tab-refs');
  if (!ov.referees.length) { el.innerHTML = `<div class="card empty">Bu ligde hakem verisi yok. Hakem verisi şu an yalnızca Süper Lig için TFF'den alınıyor.</div>`; return; }
  const assigned = ov.upcoming.filter((u) => u.referee);
  el.innerHTML = `
    <div class="kpis">${kpi(ov.referees.length, 'Hakem (bu sezon)')}${kpi(fx(ov.avg.goals), 'Lig ort. gol / maç')}${kpi(fx(ov.avg.cards, 1), 'Lig ort. kart puanı')}${kpi(fx(ov.avg.pens), 'Lig ort. penaltı golü')}</div>
    ${assigned.length ? `<div class="card"><h2>Atanmış yaklaşan maçlar</h2>${table(['Tarih', 'Maç', 'Hakem', { t: 'Maç', r: 1 }, { t: 'Gol/m', r: 1 }, { t: 'Kart/m', r: 1 }], assigned.map((u) => {
      const r = ov.referees.find((x) => x.name === u.referee);
      return `<tr><td class="num">${trDate(u.date)}</td><td>${esc(u.home)} – ${esc(u.away)}</td><td><b>${esc(u.referee)}</b></td><td class="r">${r?.n ?? 0}</td><td class="r">${fx(r?.goalsPM)}</td><td class="r">${fx(r?.cardsPM, 1)}</td></tr>`;
    }))}</div>` : ''}
    <div class="card"><h2>Hakem istatistikleri</h2>${table(['Hakem', { t: 'Maç', r: 1 }, { t: 'Gol/m', r: 1 }, { t: 'Kart/m', r: 1 }, { t: 'Kırm.', r: 1 }, { t: 'Pen./m', r: 1 }, { t: 'Ev G%', r: 1 }, 'Gol çarpanı'],
      ov.referees.map((r) => `<tr data-ref="${esc(r.name)}"><td>${esc(r.name)}</td><td class="r">${r.n}</td><td class="r">${fx(r.goalsPM)}</td><td class="r">${fx(r.cardsPM, 1)}</td><td class="r">${r.reds}</td><td class="r">${fx(r.pensPM)}</td><td class="r">${pct(r.homeWinPct)}</td>
        <td style="min-width:150px">${dbar(r.goalFactor, 0.3, `<b>${esc(r.name)}</b><br>Gol çarpanı ×${fx(r.goalFactor, 3)}`)}</td></tr>`))}
      <div class="legend"><span><i style="background:var(--home)"></i>Ortalamadan az gol</span><span><i style="background:var(--away)"></i>Ortalamadan çok gol</span><span>Orta çizgi = ×1.00</span></div>
      <p class="sub">Kart puanı: sarı = 1, kırmızı = 2. Gol çarpanı, hakem ortalamasının 8 maçlık lig ortalamasıyla harmanlanmasıyla bulunur; modelde [0.85, 1.15] ile sınırlanır.</p></div>`;
}

// ---------- Sekme: Model Testi ----------
async function renderBacktest() {
  const out = $('#bt-result'), sel = $('#bt-season');
  try {
    const all = await E.backtests(state.league);
    const seasons = Object.keys(all).sort().reverse();
    if (!seasons.length) { out.innerHTML = `<div class="card empty">Bu lig için test sonucu yok.</div>`; return; }
    if (sel.dataset.lig !== state.league) { fillSelect(sel, seasons.map((s) => ({ v: s, l: seasonLabel(Number(s)) })), seasons[0]); sel.dataset.lig = state.league; }
    const r = all[sel.value];
    const rows = Object.entries(r.rows), maxR = Math.max(...rows.map(([, m]) => m.rps)), best = Math.min(...rows.map(([, m]) => m.rps));
    out.innerHTML = `<div class="card"><h2>${seasonLabel(r.season)} sezonu · ${r.nTest} test maçı${r.withReferee ? ` (${r.withReferee} maçta hakem bilgisi)` : ''}</h2>
      ${table(['Model', { t: 'Maç', r: 1 }, 'RPS ↓', { t: 'Log loss ↓', r: 1 }, { t: 'Brier ↓', r: 1 }, { t: '1X2 isabet', r: 1 }, { t: 'Tam skor', r: 1 }],
        rows.map(([k, m]) => `<tr><td>${m.rps === best ? `<b>${esc(k)}</b>` : esc(k)}</td><td class="r">${m.n}</td><td style="min-width:160px">${hbar(m.rps, maxR, fx(m.rps, 4))}</td><td class="r">${fx(m.logLoss, 4)}</td><td class="r">${fx(m.brier, 4)}</td><td class="r">${pct(m.accuracy, 1)}</td><td class="r">${pct(m.exact, 1)}</td></tr>`))}
      <p class="sub">↓ düşük daha iyi. RPS, 1X2 tahminlerinde standart hata ölçüsüdür. Taban: geçmiş ev/beraberlik/deplasman frekansları. Sezonun ilk 5 haftası test dışıdır. 0.002'den küçük farklar gürültü düzeyindedir. Oyuncu durumu yalnızca kadro verisi olan (güncel) sezonda etkilidir.</p></div>
      ${r.htRows ? `<div class="card"><h2>İlk yarı sonucu tahmini</h2>${table(['Model', { t: 'Maç', r: 1 }, { t: 'RPS ↓', r: 1 }, { t: 'Log loss ↓', r: 1 }, { t: 'İsabet', r: 1 }],
        Object.entries(r.htRows).map(([k, m]) => `<tr><td>${esc(k)}</td><td class="r">${m.n}</td><td class="r">${fx(m.rps, 4)}</td><td class="r">${fx(m.logLoss, 4)}</td><td class="r">${pct(m.accuracy, 1)}</td></tr>`))}
        <p class="sub">İlk yarı skoru gol dakikalarından çıkarılır. Taban: geçmiş ilk yarı 1/X/2 frekansları.</p></div>` : ''}`;
  } catch (e) { out.innerHTML = `<div class="card empty">Hata: ${esc(e.message)}</div>`; }
}

// ---------- Arama ----------
let searchIdx = null, searchItems = [], searchSel = 0;
async function openSearch() {
  $('#search').hidden = false;
  try { history.pushState({ search: true }, ''); } catch { /* gömülü çerçevede geçmiş kapalı olabilir */ }
  const inp = $('#search-input');
  inp.value = ''; inp.focus();
  if (!searchIdx) {
    $('#search-results').innerHTML = `<div class="empty"><span class="spinner"></span>Dizin yükleniyor…</div>`;
    try { searchIdx = await E.searchIndex(); } catch (e) { $('#search-results').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  }
  doSearch(inp.value);
}
function closeSearch(fromPop = false) {
  if ($('#search').hidden) return;
  $('#search').hidden = true;
  if (!fromPop && history.state?.search) history.back();
}
function doSearch(q) {
  const box = $('#search-results');
  const nq = normalize(q);
  const lname = (c) => state.leagues.find((l) => l.code === c)?.name ?? c;
  if (!nq) {
    searchItems = state.leagues.map((l) => ({ kind: 'league', code: l.code, label: l.name, meta: `${l.upcoming} yaklaşan maç` }));
    renderResults(box, [['Ligler', searchItems]]);
    return;
  }
  const score = (name) => { const n = normalize(name); if (n.startsWith(nq)) return 3; if (n.split(' ').some((w) => w.startsWith(nq))) return 2; return n.includes(nq) ? 1 : 0; };
  const pick = (arr, map) => arr.map((x) => [score(x.name), x]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0] || (b[1].league === state.league) - (a[1].league === state.league)).slice(0, 8).map(([, x]) => map(x));
  const teams = pick(searchIdx.teams, (t) => ({ kind: 'team', ...t, label: t.name, meta: lname(t.league) }));
  const players = pick(searchIdx.players, (p) => ({ kind: 'player', ...p, label: p.name, meta: `${p.team} · ${p.goals} gol` }));
  const refs = pick(searchIdx.referees, (r) => ({ kind: 'ref', ...r, label: r.name, meta: `Hakem · ${r.n} maç` }));
  const leagues = state.leagues.filter((l) => normalize(l.name).includes(nq)).map((l) => ({ kind: 'league', code: l.code, label: l.name, meta: 'Lig' }));
  searchItems = [...teams, ...players, ...refs, ...leagues];
  if (!searchItems.length) { box.innerHTML = `<div class="empty">“${esc(q)}” için sonuç yok.</div>`; return; }
  renderResults(box, [['Takımlar', teams], ['Oyuncular', players], ['Hakemler', refs], ['Ligler', leagues]]);
}
function renderResults(box, groups) {
  searchSel = 0;
  let i = 0;
  box.innerHTML = groups.filter(([, items]) => items.length).map(([title, items]) => `<h4>${title}</h4>` + items.map((it) => `<button data-k="${i++}"><span>${esc(it.label)}</span><span class="meta">${esc(it.meta)}</span></button>`).join('')).join('');
  box.querySelectorAll('button[data-k]').forEach((b) => b.addEventListener('click', () => goResult(searchItems[b.dataset.k])));
  highlight();
}
function highlight() {
  const bs = [...document.querySelectorAll('#search-results button[data-k]')];
  bs.forEach((b, j) => b.classList.toggle('active', j === searchSel));
  bs[searchSel]?.scrollIntoView({ block: 'nearest' });
}
async function switchLeague(code) {
  if (code === state.league) return;
  $('#league').value = code; state.league = code; store.set('lig', code);
  await loadLeague();
}
async function goResult(it) {
  if (!it) return;
  closeSearch();
  await switchLeague(it.league ?? it.code);
  if (it.kind === 'team') openTeam(it.name);
  else if (it.kind === 'player') openTeam(it.team, it.name);
  else if (it.kind === 'ref') { selectTab('refs'); flash(document.querySelector(`#tab-refs tr[data-ref="${CSS.escape(it.name)}"]`)); }
  else selectTab('upcoming');
}

// ---------- Sekmeler & yükleme ----------
function selectTab(name, { load = true } = {}) {
  if (!document.getElementById(`tab-${name}`)) name = 'upcoming'; // kaldırılmış/bilinmeyen sekme (eski bağlantılar)
  state.tab = name;
  document.querySelectorAll('.tabs button').forEach((b) => {
    b.setAttribute('aria-selected', b.dataset.tab === name);
    if (b.dataset.tab === name) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  document.querySelectorAll('.tab').forEach((s) => (s.hidden = s.id !== `tab-${name}`));
  if (!load || !state.ov) return;
  if (name === 'match' && !$('#match-result').innerHTML) Promise.all([loadRoster('home'), loadRoster('away')]).then(runPredict);
  if (name === 'team' && !$('#team-result').innerHTML) renderTeam();
  if (name === 'test') renderBacktest();
}

async function loadLeague() {
  banner(null);
  $('#meta').innerHTML = '<span class="spinner"></span>Model kuruluyor…';
  for (const s of ['#match-result', '#team-result', '#bt-result', '#tab-upcoming', '#tab-table', '#tab-refs']) $(s).innerHTML = '';
  $('#tab-upcoming').innerHTML = spinner('Veri indiriliyor ve model kuruluyor…');
  try {
    state.ov = await E.overview(state.league);
  } catch (e) {
    state.ov = null; $('#meta').textContent = 'Veri yok'; $('#tab-upcoming').innerHTML = '';
    banner(e.message);
    return;
  }
  const ov = state.ov;
  $('#meta').textContent = `${ov.name} ${seasonLabel(ov.season)} · veri ${new Date(ov.updatedAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}`;
  state.abs = { home: [], away: [] };
  setupMatchForm();
  fillSelect($('#t-team'), ov.teams, ov.teams[0]);
  renderUpcoming(); renderTable(); renderRefs();
  selectTab(state.tab);
}

async function init() {
  const savedTheme = store.get('tema');
  document.documentElement.dataset.theme = savedTheme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  $('#theme').addEventListener('click', () => {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t; store.set('tema', t);
    if (state.tab === 'match' && $('#match-result').innerHTML) runPredict();
  });
  try {
    state.leagues = (await E.leagues()).leagues;
  } catch (e) { banner('Veri dizini yüklenemedi: ' + e.message); return; }
  if (!state.leagues.some((l) => l.code === state.league)) state.league = state.leagues[0].code;
  fillSelect($('#league'), state.leagues.map((l) => ({ v: l.code, l: l.name })), state.league);
  $('#league').addEventListener('change', () => { state.league = $('#league').value; store.set('lig', state.league); loadLeague(); });

  if (isLocal) {
    const b = $('#refresh'); b.hidden = false;
    b.addEventListener('click', async () => {
      b.disabled = true; b.innerHTML = '<span class="spinner"></span>İndiriliyor…';
      banner('Veri indiriliyor ve site yeniden derleniyor (1-2 dk sürebilir)…', 'ok');
      try {
        const res = await fetch(`/api/refresh?lig=${state.league}`, { method: 'POST' });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        location.reload();
      } catch (e) { banner('Güncelleme başarısız: ' + e.message); b.disabled = false; b.textContent = 'Veriyi güncelle'; }
    });
  }

  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => selectTab(b.dataset.tab)));
  for (const side of ['home', 'away']) {
    $(`#f-${side}`).addEventListener('change', () => { state.abs[side] = []; loadRoster(side); runPredict(); });
    $(`#f-add-${side}`).addEventListener('change', (e) => {
      if (!e.target.value) return;
      state.abs[side].push(e.target.value); loadRoster(side); runPredict();
    });
  }
  $('#f-swap').addEventListener('click', async () => {
    const h = $('#f-home').value; $('#f-home').value = $('#f-away').value; $('#f-away').value = h;
    state.abs = { home: state.abs.away, away: state.abs.home };
    await Promise.all([loadRoster('home'), loadRoster('away')]); runPredict();
  });
  ['#f-ref', '#f-susp', '#f-refeff'].forEach((s) => $(s).addEventListener('change', runPredict));
  $('#t-team').addEventListener('change', renderTeam);
  $('#bt-season').addEventListener('change', renderBacktest);

  setupCoupon();
  setupReport();
  $('#c-make').addEventListener('click', () => makeCoupon(false));
  $('#c-vary').addEventListener('click', () => makeCoupon(true));

  $('#search-open').addEventListener('click', openSearch);
  $('#search-close').addEventListener('click', () => closeSearch());
  $('#search').addEventListener('click', (e) => { if (e.target.id === 'search') closeSearch(); });
  $('#search-input').addEventListener('input', (e) => { if (searchIdx) doSearch(e.target.value); });
  $('#search-input').addEventListener('keydown', (e) => {
    const n = searchItems.length;
    if (e.key === 'ArrowDown') { searchSel = Math.min(n - 1, searchSel + 1); highlight(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { searchSel = Math.max(0, searchSel - 1); highlight(); e.preventDefault(); }
    else if (e.key === 'Enter') goResult(searchItems[searchSel]);
    else if (e.key === 'Escape') closeSearch();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.key === '/' || (e.key === 'k' && (e.ctrlKey || e.metaKey))) && $('#search').hidden && !/input|select|textarea/i.test(document.activeElement.tagName)) { e.preventDefault(); openSearch(); }
  });
  addEventListener('popstate', () => closeSearch(true));

  await loadLeague();
}

init();
