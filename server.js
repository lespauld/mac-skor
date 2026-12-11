#!/usr/bin/env node
// Yerel önizleme sunucusu: derlenmiş statik siteyi (dist/) sunar.
//   node server.js   →  http://localhost:3210
// Yayındaki site sunucu gerektirmez; bu dosya yalnızca bilgisayarda çalıştırmak içindir.
// Yerelde ek olarak POST /api/refresh?lig=... veriyi indirip siteyi yeniden derler.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { LEAGUES } from './src/sources/espn.js';

const PORT = Number(process.env.PORT ?? 3210);
const ROOT = import.meta.dirname;
const DIST = path.join(ROOT, 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

function runBuild(extra = []) {
  return new Promise((resolve, reject) => {
    const out = [];
    const p = spawn(process.execPath, [path.join(ROOT, 'build.js'), ...extra], { cwd: ROOT });
    p.stdout.on('data', (d) => out.push(String(d)));
    p.stderr.on('data', (d) => out.push(String(d)));
    p.on('close', (code) => (code === 0 ? resolve(out.join('')) : reject(new Error(out.join('').trim().split('\n').at(-1)))));
  });
}

let busy = false;
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const send = (code, body, type = 'application/json; charset=utf-8') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  try {
    if (url.pathname === '/api/refresh') {
      const lig = url.searchParams.get('lig');
      if (req.method !== 'POST' || !LEAGUES[lig]) return send(400, JSON.stringify({ error: 'POST ve geçerli lig gerekli' }));
      if (busy) return send(409, JSON.stringify({ error: 'Güncelleme zaten sürüyor' }));
      busy = true;
      try {
        const out = await runBuild(['--fetch', '--lig', lig]);
        return send(200, JSON.stringify({ ok: true, log: out.trim().split('\n').filter((l) => !l.startsWith('  ESPN')).slice(-10) }));
      } finally { busy = false; }
    }
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const file = path.resolve(DIST, rel);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, 'Bulunamadı', 'text/plain; charset=utf-8');
    send(200, fs.readFileSync(file), MIME[path.extname(file)] ?? 'application/octet-stream');
  } catch (e) {
    send(500, JSON.stringify({ error: e.message }));
  }
}).listen(PORT, '127.0.0.1', async () => {
  if (!fs.existsSync(path.join(DIST, 'index.html')) || process.argv.includes('--build')) {
    console.log('Site derleniyor...');
    try { console.log(await runBuild()); } catch (e) { console.error('Derleme hatası:', e.message); }
  }
  console.log(`Maç Skoru Analizi: http://localhost:${PORT}`);
});
