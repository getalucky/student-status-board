#!/usr/bin/env node
// 下载更新包：直连 GitHub 容易慢/卡住时自动换镜像，支持断点续传、空闲超时和 sha256 校验。
// 用法：node scripts/download-update.mjs --url <url> --out <file> [--sha256 <hex>] [--mirrors a,b] [--idle-timeout 30] [--max-time 600]
import fs from 'node:fs';
import crypto from 'node:crypto';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
}

const directUrl = arg('url');
const outFile = arg('out');
const expectedSha = (arg('sha256', '') || '').toLowerCase();
const mirrors = (arg('mirrors', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const idleMs = Number(arg('idle-timeout', '30')) * 1000;
const maxMs = Number(arg('max-time', '600')) * 1000;

if (!directUrl || !outFile) {
  console.log('[download] usage: --url <url> --out <file> [--sha256 <hex>] [--mirrors a,b]');
  process.exit(2);
}

const partFile = outFile + '.part';

function sha256File(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return h.digest('hex');
}

function candidateUrls() {
  const all = [directUrl];
  for (const p of mirrors) all.push(p.replace(/\/+$/, '') + '/' + directUrl);
  return [...new Set(all)];
}

async function tryOne(url) {
  let start = 0;
  try { if (fs.existsSync(partFile)) start = fs.statSync(partFile).size; } catch { }
  const headers = { 'User-Agent': 'student-status-board-updater' };
  if (start > 0) headers['Range'] = `bytes=${start}-`;

  const controller = new AbortController();
  let idleTimer, maxTimer;
  const touch = () => { if (idleTimer) clearTimeout(idleTimer); idleTimer = setTimeout(() => controller.abort(new Error('idle timeout')), idleMs); };
  touch();
  maxTimer = setTimeout(() => controller.abort(new Error('total timeout')), maxMs);

  try {
    const res = await fetch(url, { headers, signal: controller.signal, redirect: 'follow' });
    if (res.status === 416 && start > 0) {
      // 已下载完整（或 .part 已到末尾）：交给 sha 校验
      console.log(`[download] 已有完整临时文件：${start} 字节`);
    } else if (res.status !== 200 && res.status !== 206) {
      throw new Error('HTTP ' + res.status);
    } else {
      const append = res.status === 206 && start > 0;
      if (!append) start = 0;
      const total = res.headers.get('content-length') ? start + Number(res.headers.get('content-length')) : null;
      const fh = fs.createWriteStream(partFile, { flags: append ? 'a' : 'w' });
      let got = start;
      let nextReport = 0.1;
      for await (const chunk of res.body) {
        touch();
        if (!fh.write(chunk)) await new Promise((r) => fh.once('drain', r));
        got += chunk.length;
        const pct = total ? got / total : 0;
        if (total && pct >= nextReport) {
          console.log(`[download] ${Math.floor(pct * 100)}% ${got}/${total}`);
          nextReport += 0.1;
        }
      }
      await new Promise((resolve, reject) => { fh.once('error', reject); fh.end(resolve); });
      console.log(`[download] 收到 ${got} 字节 ${url}`);
    }
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    if (maxTimer) clearTimeout(maxTimer);
  }

  if (expectedSha) {
    const actual = sha256File(partFile);
    if (actual !== expectedSha) {
      try { fs.rmSync(partFile, { force: true }); } catch { }
      throw new Error(`sha256 不匹配（期望 ${expectedSha}，实际 ${actual}）`);
    }
  }
  fs.renameSync(partFile, outFile);
  console.log(`[download] OK ${outFile}`);
}

async function main() {
  const urls = candidateUrls();
  let lastErr = null;
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    console.log(`[download] 尝试 ${i + 1}/${urls.length}: ${url}`);
    try { await tryOne(url); return 0; }
    catch (e) { lastErr = e; console.log(`[download] 失败：${e && e.message ? e.message : e}`); }
  }
  console.log(`[download] 全部失败：${lastErr && lastErr.message ? lastErr.message : lastErr}`);
  return 1;
}

main().then((code) => process.exit(code)).catch((e) => { console.log('[download] ERR ' + (e && e.stack ? e.stack : e)); process.exit(1); });
