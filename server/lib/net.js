/**
 * 来源判断：只认内网 / 回环 / Tailscale CGNAT。
 *
 * 用途：安卓壳专用的那几个免登录接口，不接受公网来源。
 * 正常路径（局域网直连、tailscale serve 反代）来源都是私有地址；
 * 万一哪天端口被映射到公网，这些接口也不会变成侦察入口或免费下载源。
 */

/** @param {string} rawIp  req.ip，可能是 ::ffff:a.b.c.d 的 IPv4-mapped 形式 */
export function isTrustedSource(rawIp) {
  if (!rawIp) return false;
  let ip = String(rawIp).trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1' || ip === '127.0.0.1') return true;

  const parts = ip.split('.').map(Number);
  if (parts.length !== 4) return false;
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;

  const [a, b] = parts;
  if (a === 10) return true; // 局域网
  if (a === 127) return true; // 回环段
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale CGNAT 100.64/10
  return false;
}
