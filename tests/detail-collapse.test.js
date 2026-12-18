import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COLLAPSED_COUNT,
  COLLAPSE_STORAGE_KEY,
  LONG_TEXT_LINES,
  LONG_TEXT_THRESHOLD,
  MAX_INITIAL_VISIBLE,
  firstLineSummary,
  needsClamp,
  visibleFeedbacks,
} from '../web/src/lib/detail-collapse.ts';

const twenty = Array.from({ length: 20 }, (_, index) => ({ id: index + 1 }));

test('常量锁死：折叠 2 条 / 初始露出上限 4 / 长文阈值 160 字 4 行', () => {
  assert.equal(COLLAPSED_COUNT, 2);
  assert.equal(MAX_INITIAL_VISIBLE, 4);
  assert.equal(LONG_TEXT_THRESHOLD, 160);
  assert.equal(LONG_TEXT_LINES, 4);
  assert.ok(COLLAPSED_COUNT <= MAX_INITIAL_VISIBLE);
  assert.equal(COLLAPSE_STORAGE_KEY, 'ssb.detail.collapse.v1');
});

test('20 条反馈：折叠态恒为前 2 条', () => {
  const visible = visibleFeedbacks(twenty, false);
  assert.equal(visible.length, COLLAPSED_COUNT);
  assert.equal(visible.length, 2);
  assert.deepEqual(
    visible.map((item) => item.id),
    [1, 2],
  );
  assert.ok(visible.length <= MAX_INITIAL_VISIBLE, '初始露出不得超过 4 条');
});

test('反馈 ≤ 2 条：折叠态就是全部', () => {
  assert.deepEqual(visibleFeedbacks([], false), []);
  assert.deepEqual(
    visibleFeedbacks(twenty.slice(0, 1), false).map((item) => item.id),
    [1],
  );
  assert.deepEqual(
    visibleFeedbacks(twenty.slice(0, 2), false).map((item) => item.id),
    [1, 2],
  );
});

test('展开态：全部条数、顺序不变', () => {
  const visible = visibleFeedbacks(twenty, true);
  assert.equal(visible.length, 20);
  assert.deepEqual(visible, twenty);
});

test('任何条数下折叠态都不超过初始露出上限', () => {
  for (let count = 0; count <= 50; count += 1) {
    const all = Array.from({ length: count }, (_, index) => index);
    assert.ok(visibleFeedbacks(all, false).length <= MAX_INITIAL_VISIBLE);
  }
});

test('不改入参，返回新数组', () => {
  const all = [1, 2, 3];
  const collapsed = visibleFeedbacks(all, false);
  const expanded = visibleFeedbacks(all, true);
  assert.notEqual(collapsed, all);
  assert.notEqual(expanded, all);
  collapsed.push(99);
  expanded.push(99);
  assert.deepEqual(all, [1, 2, 3]);
});

test('非数组入参不炸', () => {
  assert.deepEqual(visibleFeedbacks(undefined, false), []);
  assert.deepEqual(visibleFeedbacks(null, true), []);
});

test('160 字边界：160 不折叠，161 折叠', () => {
  assert.equal(needsClamp('字'.repeat(160)), false);
  assert.equal(needsClamp('字'.repeat(161)), true);
});

test('4 行边界：4 行不折叠，5 行折叠', () => {
  assert.equal(needsClamp('一\n二\n三\n四'), false);
  assert.equal(needsClamp('一\n二\n三\n四\n五'), true);
});

test('长文 / 多行短文都折叠，短文不折叠', () => {
  assert.equal(needsClamp('字'.repeat(1200)), true);
  assert.equal(needsClamp('字'.repeat(100)), false);
  const thirtyShortLines = Array.from({ length: 30 }, (_, index) => `第 ${index + 1} 行`).join('\n');
  assert.equal(needsClamp(thirtyShortLines), true);
  assert.equal(needsClamp('字'.repeat(120) + '\n'.repeat(4) + '尾'), true, '120 字 + 5 行');
});

test('空串 / 非字符串不折叠', () => {
  assert.equal(needsClamp(''), false);
  assert.equal(needsClamp(undefined), false);
  assert.equal(needsClamp(null), false);
  assert.equal(needsClamp(123), false);
});

test('摘要取首行并去掉首尾空白', () => {
  assert.equal(firstLineSummary('第一行\n第二行\n第三行'), '第一行');
  assert.equal(firstLineSummary('  第一行  \n第二行'), '第一行');
  assert.equal(firstLineSummary('只有一行'), '只有一行');
});

test('摘要默认截 60 字并补省略号', () => {
  const exactly = '字'.repeat(60);
  assert.equal(firstLineSummary(exactly), exactly);
  assert.equal(firstLineSummary('字'.repeat(61)), `${'字'.repeat(60)}…`);
  assert.equal(firstLineSummary('字'.repeat(1200)), `${'字'.repeat(60)}…`);
  assert.equal(Array.from(firstLineSummary('字'.repeat(1200))).length, 61);
});

test('摘要自定义上限', () => {
  assert.equal(firstLineSummary('一二三四五', 3), '一二三…');
  assert.equal(firstLineSummary('一二三', 3), '一二三');
  assert.equal(firstLineSummary('一二三四五', 0), '一二三四五', '非法上限退回 60');
});

test('摘要：空串 / 全空行 / 非字符串 → 空串；开头空行顺延到第一行有字的', () => {
  assert.equal(firstLineSummary(''), '');
  assert.equal(firstLineSummary('\n\n  \n'), '');
  assert.equal(firstLineSummary(undefined), '');
  assert.equal(firstLineSummary(null), '');
  assert.equal(firstLineSummary('\n\n第二行才是正文\n第三行'), '第二行才是正文');
});

test('摘要不把 emoji 劈成两半', () => {
  assert.equal(firstLineSummary('😀'.repeat(61)), `${'😀'.repeat(60)}…`);
});
