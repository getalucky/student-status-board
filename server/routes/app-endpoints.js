/**
 * 告诉安卓壳「这台电脑现在有哪几个地址能连我」。
 *
 * GET /api/app/endpoints  → { lan: [...], tailscale: "...", suggestions: [...] }
 *
 * 免登录：壳连上任意一个入口后就来要一次，把新地址并进自己的地址簿。
 * 这样换电脑、换网络、换局域网段之后，手机上只要有一条能通，地址簿会自己补全。
 *
 * 数据来源：
 *   - 局域网：本机网卡里的私有 IPv4（排除 vEthernet / VMware / Tailscale 这类虚拟网卡）
 *   - 跨网：logs\tailscale-url.txt，由 deploy\tailscale-serve.ps1 / tailscale-bind.ps1 写入
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PROJECT_ROOT } from '../config.js';
import { isTrustedSource } from '../lib/net.js';

/** 这些不是手机能直连的「局域网」网卡，直接跳过 */
const VIRTUAL_IFACE =
  /vEthernet|VMware|VirtualBox|Loopback|Tailscale|WSL|Hyper-V|Bluetooth|Teredo|isatap|Npcap|Radmin|ZeroTier/i;

/** 只认真正的私有 IPv4；169.254.x（自动私有地址）和 127.x 都不算 */
function isUsableLanIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4) return false;
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function collectLanUrls(port) {
  const urls = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL_IFACE.test(name)) continue;
    for (const addr of addrs ?? []) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (!isUsableLanIPv4(addr.address)) continue;
      const url = `http://${addr.address}:${port}`;
      if (!urls.includes(url)) urls.push(url);
    }
  }
  return urls;
}

/** CLI 回退结果缓存：调用 tailscale.exe 有开销，别每次请求都拉一遍 */
const tsCache = { at: 0, url: null };
const TS_CACHE_MS = 10 * 60 * 1000;

/**
 * 跨网地址，两种来源：
 *   1. logs\tailscale-url.txt —— tailscale serve 配好后由脚本写入，最准
 *   2. 回退问 tailscale CLI 要本机 DNSName（MagicDNS 开着才有）
 */
function readTailscaleUrl() {
  try {
    const text = fs.readFileSync(
      path.join(PROJECT_ROOT, 'logs', 'tailscale-url.txt'),
      'utf8',
    );
    const m = /https:\/\/[^\s"'<>]+/.exec(text);
    if (m) return m[0].replace(/\/+$/, '');
  } catch {
    // 没配过 serve，往下走 CLI
  }

  const now = Date.now();
  if (tsCache.at && now - tsCache.at < TS_CACHE_MS) return tsCache.url;

  let url = null;
  try {
    const raw = execFileSync('tailscale', ['status', '--json'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    });
    const dnsName = JSON.parse(raw)?.Self?.DNSName;
    if (typeof dnsName === 'string' && dnsName.endsWith('.ts.net.')) {
      url = `https://${dnsName.replace(/\.$/, '')}`;
    }
  } catch {
    // 没装 / 没登录 / 没开 MagicDNS：当没有跨网入口
  }
  tsCache.at = now;
  tsCache.url = url;
  return url;
}

/** 只认内网 / 回环 / Tailscale CGNAT 来的请求；公网来源一律不告诉它入口列表 */
export default async function appEndpointsRoutes(app) {
  app.get(
    '/app/endpoints',
    {
      // 正常一次启动只查一次，给个宽松上限挡住脚本刷
      config: { rateLimit: { max: 30, timeWindow: 60_000 } },
    },
    async (req, reply) => {
      // 这个接口会报出内网网段和 tailnet 域名，不能对公网来源开放。
      // 正常路径（局域网直连 / Tailscale serve 反代）来源都是私有地址，不受影响。
      if (!isTrustedSource(req.ip)) {
        return reply.code(403).send({
          error: 'FORBIDDEN_SOURCE',
          message: '入口地址只对内网来源返回',
        });
      }

      const port = app.cfg.port;
      const lan = collectLanUrls(port);
      const tailscale = readTailscaleUrl();
      return {
        ok: true,
        port,
        lan,
        tailscale,
        // 局域网在前、跨网在后：照这个顺序探活，同 Wi-Fi 时走局域网更快
        suggestions: [...lan, ...(tailscale ? [tailscale] : [])],
        generated_at: new Date().toISOString(),
      };
    },
  );
}
