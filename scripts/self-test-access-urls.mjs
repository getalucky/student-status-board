#!/usr/bin/env node
/**
 * 地址推导自检：node scripts/self-test-access-urls.mjs
 *
 * 锁住几条硬规则（项目没有测试框架，这个脚本零依赖、失败退 1）：
 * - 虚拟网卡 / 链路本地 / CGNAT / 整改网段不进候选；
 * - 系统默认出口在候选里就用它，多网卡时这是「手机连得上那条」的最好线索；
 * - 出口不在候选时按 192.168 > 10 > 其他 排序，结果稳定；
 * - 写进 logs\access-urls.txt 的内容只有 ASCII（菜单脚本按 key=value 读）。
 */
import {
  buildAccessUrls,
  filterLanAddresses,
  pickPrimaryLan,
  serializeAccessUrls,
} from './access-urls.mjs';

let failed = 0;
let total = 0;

function check(name, actual, expected) {
  total += 1;
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) {
    console.log(`ok   ${name}`);
    return;
  }
  failed += 1;
  console.error(`FAIL ${name}`);
  console.error(`     期望 ${JSON.stringify(expected)}`);
  console.error(`     实际 ${JSON.stringify(actual)}`);
}

function iface(address, extra = {}) {
  return { address, family: 'IPv4', internal: false, ...extra };
}

const noisy = {
  Tailscale: [iface('100.101.1.2'), iface('169.254.83.107')],
  'vEthernet (WLAN)': [iface('192.168.176.1')],
  'vEthernet (以太网)': [iface('172.17.48.1')],
  WLAN: [iface('192.168.1.6'), { address: 'fe80::1', family: 'IPv6', internal: false }],
  'Loopback Pseudo-Interface 1': [iface('127.0.0.1', { internal: true })],
  '本地连接* 1': [iface('192.168.137.1')],
};

check('虚拟网卡 / 链路本地 / CGNAT / 172 网段都被过滤', filterLanAddresses(noisy), ['192.168.1.6']);

check(
  '没有可用网卡时返回空数组',
  filterLanAddresses({
    Tailscale: [iface('100.101.1.2')],
    'Loopback Pseudo-Interface 1': [iface('127.0.0.1', { internal: true })],
  }),
  [],
);

check('多网卡：默认出口在候选里就用它', pickPrimaryLan(['192.168.1.6', '10.0.0.8'], '10.0.0.8'), '10.0.0.8');

check(
  '出口不在候选（比如是虚拟网卡）时按网段排序',
  pickPrimaryLan(['10.0.0.8', '192.168.1.6'], '192.168.176.1'),
  '192.168.1.6',
);

check('同一档内按字典序，结果稳定', pickPrimaryLan(['192.168.1.9', '192.168.1.10'], null), '192.168.1.10');

check('没有候选就是 null', pickPrimaryLan([], '192.168.1.6'), null);
check('传 null 也不炸', pickPrimaryLan(null, null), null);

check('只有本机入口时 lan 为 null', buildAccessUrls({ port: 3210 }), {
  local: 'http://127.0.0.1:3210',
  lan: null,
  remote: null,
});

check('局域网 + 跨网都带上端口/协议', buildAccessUrls({ port: 3210, lan: '192.168.1.6', remote: 'https://x.ts.net' }), {
  local: 'http://127.0.0.1:3210',
  lan: 'http://192.168.1.6:3210',
  remote: 'https://x.ts.net',
});

check('非法端口回落 3210', buildAccessUrls({ port: 0 }).local, 'http://127.0.0.1:3210');

const text = serializeAccessUrls({
  local: 'http://127.0.0.1:3210',
  lan: 'http://192.168.1.6:3210',
  remote: 'https://x.ts.net',
});
check('地址表：三行 key=value，末尾换行', text, 'local=http://127.0.0.1:3210\nlan=http://192.168.1.6:3210\nremote=https://x.ts.net\n');
check('地址表：只有 ASCII（无 BOM、无全角字符）', /^[\x20-\x7E\r\n]*$/.test(text), true);
check(
  '地址表：没网的机器不写空行',
  serializeAccessUrls({ local: 'http://127.0.0.1:3210', lan: null, remote: null }),
  'local=http://127.0.0.1:3210\n',
);

console.log(`\n${total - failed}/${total} 通过`);
if (failed) {
  console.error(`${failed} 条没过`);
  process.exitCode = 1;
}
