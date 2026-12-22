/**
 * 访问地址推导：启动器（scripts/launch.mjs）和菜单（学生状态管理系统.cmd）共用同一份结论。
 *
 * 约束（别破坏）：
 * - 纯逻辑部分不碰文件系统、不联网，Node 能直接 import 做自检（scripts/self-test-access-urls.mjs）；
 * - 只有 readDefaultRouteAddress 会开一个 UDP socket（connect 不发包），用来问系统「默认走哪块网卡」；
 * - 输出只允许 ASCII，菜单脚本按 key=value 直接读，不走中文解析。
 */
import dgram from 'node:dgram';

/** 虚拟网卡：手机连不到这些地址，别列出来 */
const VIRTUAL_NAME =
  /tailscale|vethernet|hyper-v|virtualbox|vmware|loopback|wsl|docker|bluetooth|wi-?fi\s*direct|本地连接\s*\*|tap-|tun|vpn/i;

/** 本机 IPv4 是否可能是「手机能连的那个局域网地址」 */
export function isLanCandidate(address) {
  if (typeof address !== 'string') return false;
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 0 || a === 127) return false;
  if (a === 169 && b === 254) return false; // 链路本地
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT / Tailscale
  if (a === 172 && b >= 16 && b <= 31) return false; // Hyper-V / Docker / WSL 默认网段
  return true;
}

/**
 * 从 os.networkInterfaces() 的结果里挑出可作为局域网入口的 IPv4 地址（去重、保序）。
 * @param {Record<string, Array<{address: string, family: string|number, internal: boolean}>|undefined>} interfaces
 */
export function filterLanAddresses(interfaces) {
  const result = [];
  for (const [name, list] of Object.entries(interfaces || {})) {
    if (VIRTUAL_NAME.test(name)) continue;
    for (const item of list || []) {
      if (!item || item.internal) continue;
      // 老版 Node 用数字 4/6，新版用 'IPv4'/'IPv6'，两种都认
      if (item.family !== 'IPv4' && item.family !== 4) continue;
      if (!isLanCandidate(item.address)) continue;
      if (!result.includes(item.address)) result.push(item.address);
    }
  }
  return result;
}

/** 排序档位：越常见的家用/办公网段越靠前，结果稳定 */
function rank(address) {
  const [a, b] = address.split('.').map(Number);
  if (a === 192 && b === 168) return 0;
  if (a === 10) return 1;
  return 2;
}

/**
 * 选一个「手机该用」的局域网地址：
 * 1) 系统默认出口（defaultRouteIp）在候选里 → 就是它，多网卡时这条几乎总是对的；
 * 2) 否则按 192.168 > 10 > 172.16-31 > 其他 排序取第一；
 * 3) 没有候选 → null。
 */
export function pickPrimaryLan(candidates, defaultRouteIp = null) {
  const list = Array.isArray(candidates) ? candidates.filter((ip) => typeof ip === 'string' && ip) : [];
  if (!list.length) return null;
  if (defaultRouteIp && list.includes(defaultRouteIp)) return defaultRouteIp;
  return [...list].sort((x, y) => rank(x) - rank(y) || x.localeCompare(y))[0];
}

/** 探测系统默认出口的本地地址（不对外发包，只问路由表）；拿不到返回 null */
export function readDefaultRouteAddress(timeoutMs = 300, target = '223.5.5.5') {
  return new Promise((resolve) => {
    let settled = false;
    const socket = dgram.createSocket('udp4');
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        /* 已经关掉就算了 */
      }
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    socket.once('error', () => finish(null));
    try {
      socket.connect(53, target, () => {
        try {
          finish(socket.address().address || null);
        } catch {
          finish(null);
        }
      });
    } catch {
      finish(null);
    }
  });
}

/**
 * 组装三类入口。local 固定回环；lan / remote 拿不到就是 null，展示和文件都跳过。
 */
export function buildAccessUrls({ port, lan = null, remote = null }) {
  const p = Number(port);
  const safePort = Number.isInteger(p) && p > 0 && p < 65536 ? p : 3210;
  return {
    local: `http://127.0.0.1:${safePort}`,
    lan: lan ? `http://${lan}:${safePort}` : null,
    remote: remote || null,
  };
}

/**
 * 菜单脚本读的那份地址表：ASCII、key=value、无 BOM。
 * launcher 每次启动重写；空值不写行，菜单里 `set /p`/for 读不到就不显示。
 */
export function serializeAccessUrls(urls) {
  const lines = [`local=${urls.local}`];
  if (urls.lan) lines.push(`lan=${urls.lan}`);
  if (urls.remote) lines.push(`remote=${urls.remote}`);
  return `${lines.join('\n')}\n`;
}
