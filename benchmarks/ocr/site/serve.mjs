#!/usr/bin/env node
// 정적 사이트 서버 (의존성 0) — benchmarks/ocr/site 출력물을 서빙.
//   node serve.mjs <siteDir> [port=8801] [host=0.0.0.0]
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(process.argv[2] ?? '.')
const port = Number(process.argv[3] ?? 8801)
const host = process.argv[4] ?? '0.0.0.0'
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8' }

http.createServer((req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    if (p === '/') p = '/index.html'
    if (p.endsWith('/')) p += 'index.html'
    const file = path.join(root, path.normalize(p))
    if (!file.startsWith(root)) { res.writeHead(403); res.end('forbidden'); return }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('404 not found'); return }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache' })
    fs.createReadStream(file).pipe(res)
  } catch (e) { res.writeHead(500); res.end(String(e)) }
}).listen(port, host, () => console.log(`SITE_READY http://127.0.0.1:${port}/ (host ${host})`))
