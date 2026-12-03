#!/usr/bin/env bun
// Name Lab — 局域网纯前端静态托管服务（Bun，零依赖）
// 端口 8270；所有筛选、规则推演与设定集持久化全在浏览器端完成；内网无认证（与 portal 同策略）

import { resolve, sep } from 'node:path';

const PORT = Number(process.env.PORT || 8270);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = resolve(import.meta.dir, 'public');

function safePath(pathname) {
  let p = decodeURIComponent(pathname);
  if (p.endsWith('/')) p += 'index.html';
  const filePath = resolve(ROOT, '.' + p);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + sep)) return null;
  return filePath;
}

Bun.serve({
  hostname: HOST,
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/healthz') {
      return new Response('ok\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    const filePath = safePath(url.pathname);
    if (!filePath) return new Response('forbidden\n', { status: 403 });
    const file = Bun.file(filePath);
    if (!(await file.exists())) return new Response('not found\n', { status: 404 });
    const isJson = filePath.endsWith('.json');
    return new Response(file, {
      headers: {
        'cache-control': isJson ? 'public, max-age=300' : 'no-cache',
      },
    });
  },
});

console.log(`[name-lab] serving ${ROOT} on http://${HOST}:${PORT}`);
