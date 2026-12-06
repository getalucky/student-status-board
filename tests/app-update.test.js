import test from 'node:test';
import assert from 'node:assert/strict';

import { pickApk, versionCodeOf } from '../server/routes/app-update.js';

test('versionCodeOf：x*10000+y*100+z，和 android/build.gradle 的算法一致', () => {
  assert.equal(versionCodeOf('1.0.0'), 10000);
  assert.equal(versionCodeOf('1.0.1'), 10001);
  assert.equal(versionCodeOf('1.2.1'), 10201);
  assert.equal(versionCodeOf('v2.10.3'), 21003);
  // 从资产文件名里也能抠出来
  assert.equal(versionCodeOf('StudentStatusBoard-1.0.1.apk'), 10001);
  assert.equal(versionCodeOf('no-version-here'), 0);
  assert.equal(versionCodeOf(undefined), 0);
});

test('pickApk：一个 release 里多个 apk 时取 versionCode 最大的', () => {
  const release = {
    tag_name: 'v1.2.2',
    assets: [
      { name: 'student-status-board-1.2.2.zip', size: 1, browser_download_url: 'zip' },
      {
        name: 'StudentStatusBoard-1.0.1.apk',
        size: 10,
        browser_download_url: 'apk-1',
        digest: `sha256:${'a'.repeat(64)}`,
      },
      { name: 'StudentStatusBoard-1.1.0.apk', size: 20, browser_download_url: 'apk-2' },
    ],
  };
  const apk = pickApk(release);
  assert.ok(apk);
  assert.equal(apk.file, 'StudentStatusBoard-1.1.0.apk');
  assert.equal(apk.versionName, '1.1.0');
  assert.equal(apk.versionCode, 10100);
  assert.equal(apk.url, 'apk-2');
  assert.equal(apk.size, 20);
  // 没有 digest 时留空字符串，别塞 undefined
  assert.equal(apk.sha256, '');
});

test('pickApk：有 digest 时保留小写 sha256', () => {
  const sha = 'B'.repeat(64).toLowerCase();
  const apk = pickApk({
    tag_name: 'v1.0.0',
    assets: [
      {
        name: 'StudentStatusBoard-1.0.0.apk',
        size: 5,
        browser_download_url: 'u',
        digest: `sha256:${'B'.repeat(64)}`,
      },
    ],
  });
  assert.equal(apk.sha256, sha);
});

test('pickApk：没有 apk 资产 / 空输入返回 null', () => {
  assert.equal(pickApk({ tag_name: 'v1.0.0', assets: [{ name: 'a.zip' }] }), null);
  assert.equal(pickApk({ tag_name: 'v1.0.0', assets: [] }), null);
  assert.equal(pickApk(null), null);
});
