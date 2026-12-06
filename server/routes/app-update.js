/**
 * 安卓壳自动更新：查 GitHub Release、取 APK。
 *
 * GET /api/app/version  → 最新发布的 APK 版本信息
 * GET /api/app/apk      → 下载最新 APK（服务端缓存，手机不必直连 GitHub）
 *
 * 两个接口都不需要登录：壳在进登录页之前就要判断版本。
 * 版本来源：deploy/release.json 的 repo，查该仓库 latest release 的 .apk 资产。
 * 文件名约定 StudentStatusBoard-<x.y.z>.apk；versionCode = x*10000 + y*100 + z，
 * 与 android/build.gradle 里算出来的值一致，壳只比较 versionCode。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PROJECT_ROOT } from '../config.js';
import { isTrustedSource } from '../lib/net.js';

const RELEASE_CONFIG_PATH = path.join(PROJECT_ROOT, 'deploy', 'release.json');
const CACHE_DIR_NAME = 'cache';
/** 版本查询结果缓存：太短浪费 GitHub 配额，太长会让「刚发完版手机看不到」 */
const CHECK_TTL_MS = 3 * 60 * 1000;
/** GitHub 不可达时，短 TTL 重试，别把失败记 10 分钟 */
const FAIL_TTL_MS = 60 * 1000;
const GH_TIMEOUT_MS = 15000;
const GH_HEADERS = {
  'User-Agent': 'student-status-board-updater',
  Accept: 'application/vnd.github+json',
};

/** 读 deploy/release.json：只关心 repo / api_base，占位符当未配置 */
function readReleaseRepo() {
  try {
    const cfg = JSON.parse(fs.readFileSync(RELEASE_CONFIG_PATH, 'utf8'));
    const repo = typeof cfg.repo === 'string' ? cfg.repo.trim() : '';
    const apiBase =
      (typeof cfg.api_base === 'string' && cfg.api_base.trim()) || 'https://api.github.com';
    if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) return null;
    if (/^(owner\/name|OWNER\/|CHANGE_ME)/i.test(repo)) return null;
    return { repo, apiBase: apiBase.replace(/\/+$/, '') };
  } catch {
    return null;
  }
}

/** x.y.z → x*10000+y*100+z，和 build.gradle 里的算法一致 */
export function versionCodeOf(text) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(text ?? ''));
  if (!m) return 0;
  return Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]);
}

/** 从资产里挑版本号最大的 APK；一个 release 里挂多个包时也能选对 */
export function pickApk(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const candidates = [];
  for (const asset of assets) {
    if (typeof asset?.name !== 'string' || !asset.name.toLowerCase().endsWith('.apk')) continue;
    const fromName = /(\d+\.\d+\.\d+)/.exec(asset.name);
    const fromTag = /(\d+\.\d+\.\d+)/.exec(String(release.tag_name ?? ''));
    const versionName = fromName ? fromName[1] : fromTag ? fromTag[1] : '';
    if (!versionName) continue;
    const digest = typeof asset.digest === 'string' ? asset.digest.replace(/^sha256:/i, '') : '';
    candidates.push({
      file: asset.name,
      versionName,
      versionCode: versionCodeOf(versionName),
      size: Number(asset.size) || 0,
      sha256: /^[0-9a-f]{64}$/i.test(digest) ? digest.toLowerCase() : '',
      url: asset.browser_download_url,
    });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.versionCode - a.versionCode);
  return candidates[0];
}

/** 缓存文件是否和 GitHub 报的 sha256 对得上；对不上就当缓存被改过，丢掉重下 */
function cacheIntact(filePath, expectedSha256) {
  if (!expectedSha256) return true;
  try {
    const got = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
    return got === expectedSha256;
  } catch {
    return false;
  }
}

/**
 * 发布机自己就有这个包：release\StudentStatusBoard-<x.y.z>.apk。
 * 有的话直接拿本地的，不必绕一圈去 GitHub 下——那一步最容易被网络拖垮。
 */
function localReleaseApk(versionName) {
  if (!versionName) return null;
  try {
    const candidate = path.join(
      PROJECT_ROOT,
      'release',
      `StudentStatusBoard-${versionName}.apk`,
    );
    return fs.existsSync(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

export default async function appUpdateRoutes(app) {
  let cache = { at: 0, ttl: CHECK_TTL_MS, data: null };
  /** 预缓存进行中标记，别并发拉同一个包 */
  let prefetching = false;

  /**
   * 查版本时顺手把包准备好：本地 release 目录有就拷，没有再去 GitHub 拉。
   * 这样用户点「立即更新」时多半已经命中缓存，不用当场等 GitHub。
   */
  function prefetchApk(apk) {
    if (prefetching) return;
    const dir = path.join(app.cfg.dataDir, CACHE_DIR_NAME);
    const filePath = path.join(dir, `app-${apk.versionCode}.apk`);
    if (fs.existsSync(filePath) && cacheIntact(filePath, apk.sha256)) return;

    prefetching = true;
    (async () => {
      try {
        fs.mkdirSync(dir, { recursive: true });

        const local = localReleaseApk(apk.versionName);
        if (local && cacheIntact(local, apk.sha256)) {
          fs.copyFileSync(local, filePath);
          app.log.info({ file: path.basename(filePath) }, 'APK 预缓存：取自本地 release 目录');
          return;
        }

        const res = await fetch(apk.url, {
          headers: GH_HEADERS,
          redirect: 'follow',
          signal: AbortSignal.timeout(60000),
        });
        if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (apk.sha256) {
          const got = crypto.createHash('sha256').update(buf).digest('hex');
          if (got !== apk.sha256) throw new Error('sha256 不符');
        }
        const tmp = `${filePath}.part`;
        fs.writeFileSync(tmp, buf);
        fs.renameSync(tmp, filePath);
        app.log.info({ file: path.basename(filePath) }, 'APK 预缓存完成');
      } catch (err) {
        // 预缓存失败不影响主流程，用户真点更新时会再试一次
        app.log.warn({ err }, 'APK 预缓存失败');
      } finally {
        prefetching = false;
      }
    })();
  }

  async function fetchLatest() {
    const now = Date.now();
    if (cache.data && now - cache.at < cache.ttl) return cache.data;

    const target = readReleaseRepo();
    if (!target) {
      const data = { ok: false, reason: 'deploy/release.json 里还没配置 repo' };
      cache = { at: now, ttl: FAIL_TTL_MS, data };
      return data;
    }

    try {
      const headers = { ...GH_HEADERS };
      if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
      const apiRoot = `${target.apiBase}/repos/${target.repo}/releases`;
      const fetchJson = async (url) => {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(GH_TIMEOUT_MS) });
        if (!res.ok) throw new Error(`GitHub ${res.status}`);
        return res.json();
      };

      let release = await fetchJson(`${apiRoot}/latest`);
      let apk = pickApk(release);
      if (!apk) {
        // latest 只发了服务端包：往前翻几个 release，找最近一个带 APK 的
        const list = await fetchJson(`${apiRoot}?per_page=10`);
        for (const item of Array.isArray(list) ? list : []) {
          if (item?.draft) continue;
          const found = pickApk(item);
          if (found) {
            release = item;
            apk = found;
            break;
          }
        }
      }
      if (!apk) throw new Error('最近的 release 里没有带版本号的 .apk 资产');

      const data = {
        ok: true,
        repo: target.repo,
        tag: release.tag_name ?? '',
        published_at: release.published_at ?? '',
        notes: typeof release.body === 'string' ? release.body : '',
        apk,
        checked_at: new Date(now).toISOString(),
      };
      cache = { at: now, ttl: CHECK_TTL_MS, data };
      // 查版本成功后顺手把包准备好，用户点更新时就不用等 GitHub 了
      prefetchApk(apk);
      return data;
    } catch (err) {
      const data = { ok: false, reason: String(err?.message || err) };
      cache = { at: now, ttl: FAIL_TTL_MS, data };
      app.log.warn({ err }, '查询 APK 最新版本失败');
      return data;
    }
  }

  /** 查最新版本：失败也返回 200 + {ok:false}，壳静默跳过，不打扰用户 */
  app.get(
    '/app/version',
    { config: { rateLimit: { max: 30, timeWindow: 60_000 } } },
    async () => fetchLatest(),
  );

  /** 下载最新 APK：服务端先缓存到 data/cache，手机只跟本机服务说话 */
  app.get(
    '/app/apk',
    { config: { rateLimit: { max: 10, timeWindow: 60_000 } } },
    async (req, reply) => {
      // 只对内网 / Tailscale 来源开放：别让它变成一个公开的 APK 下载点
      if (!isTrustedSource(req.ip)) {
        return reply.code(403).send({
          error: 'FORBIDDEN_SOURCE',
          message: '更新包只对内网来源提供',
        });
      }

      const latest = await fetchLatest();
      if (!latest.ok) {
        return reply.code(503).send({ error: 'UPDATE_UNAVAILABLE', message: latest.reason });
      }

    const dir = path.join(app.cfg.dataDir, CACHE_DIR_NAME);
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `app-${latest.apk.versionCode}.apk`);

    // 缓存被换过（磁盘篡改 / 上次写到一半）就别发出去，删掉重下
    if (fs.existsSync(filePath) && !cacheIntact(filePath, latest.apk.sha256)) {
      req.log.warn({ file: path.basename(filePath) }, 'APK 缓存校验不符，删除重下');
      fs.rmSync(filePath, { force: true });
    }

    // 发布机本机就有这个包（release\StudentStatusBoard-<ver>.apk）：直接拷进缓存，
    // 不必去 GitHub 绕一圈——那一步最容易被网络拖到超时。
    if (!fs.existsSync(filePath)) {
      const local = localReleaseApk(latest.apk.versionName);
      if (local && cacheIntact(local, latest.apk.sha256)) {
        fs.copyFileSync(local, filePath);
        req.log.info(
          { file: path.basename(filePath), from: path.basename(local) },
          'APK 取自本地 release 目录',
        );
      }
    }

    if (!fs.existsSync(filePath)) {
      try {
        const res = await fetch(latest.apk.url, {
          headers: GH_HEADERS,
          redirect: 'follow',
          signal: AbortSignal.timeout(120000),
        });
        if (!res.ok) {
          return reply.code(502).send({
            error: 'UPDATE_DOWNLOAD_FAILED',
            message: `GitHub 下载失败 HTTP ${res.status}`,
          });
        }
        const buf = Buffer.from(await res.arrayBuffer());
        // GitHub 会给出 asset 的 sha256（digest 字段），对上才落盘，防止传输损坏或被替换
        if (latest.apk.sha256) {
          const got = crypto.createHash('sha256').update(buf).digest('hex');
          if (got !== latest.apk.sha256) {
            throw new Error(
              `APK 校验失败：${got.slice(0, 12)}… ≠ ${latest.apk.sha256.slice(0, 12)}…`,
            );
          }
        }
        const tmp = `${filePath}.part`;
        fs.writeFileSync(tmp, buf);
        fs.renameSync(tmp, filePath);
        req.log.info({ file: path.basename(filePath), bytes: buf.length }, 'APK 已缓存');
      } catch (err) {
        // 网络超时 / 中断：告诉壳换个时间再试，别抛 500
        req.log.warn({ err }, 'APK 下载失败');
        return reply.code(502).send({
          error: 'UPDATE_DOWNLOAD_FAILED',
          message: `下载失败：${err?.message || err}`,
        });
      }
    }

      const size = fs.statSync(filePath).size;
      reply.header('Content-Disposition', `attachment; filename="${latest.apk.file}"`);
      reply.header('Content-Length', String(size));
      reply.type('application/vnd.android.package-archive');
      return reply.send(fs.createReadStream(filePath));
    },
  );
}
