import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_TAGS,
  VOCABULARY,
  cleanTagCandidate,
  dropUngroundedTags,
  extractTagArray,
  hasTagEvidence,
  normalizeTags,
  tagCategoryKey,
} from '../server/lib/tags.js';

function tagsOf(text) {
  return normalizeTags(extractTagArray(text) ?? []).tags;
}

test('纯文本：进步明显、专注度高', () => {
  assert.deepEqual(tagsOf('进步明显、专注度高'), ['进步明显', '专注度高']);
  assert.deepEqual(tagsOf('本次表现：专注度高，进步明显。'), ['专注度高', '进步明显']);
});

test('JSON 字符串本身也能当标签', () => {
  assert.deepEqual(tagsOf('"进步明显"'), ['进步明显']);
  assert.deepEqual(tagsOf('"进步明显、专注度高"'), ['进步明显', '专注度高']);
});

test('带解释的 JSON：取第一个字符串数组字段', () => {
  const text = '分析如下：\n{"tags":["状态稳定","作业认真"]}\n以上，供参考。';
  assert.deepEqual(tagsOf(text), ['状态稳定', '作业认真']);
});

test('```json 代码块（带前后解释）', () => {
  const text = '结果：\n```json\n{"tags": ["思维活跃", "配合度高"]}\n```\n希望有帮助。';
  assert.deepEqual(tagsOf(text), ['思维活跃', '配合度高']);
});

test('全角引号/全角标点的 JSON', () => {
  assert.deepEqual(tagsOf('{“tags”：[“进步明显”，“专注度高”]}'), ['进步明显', '专注度高']);
});

test('对象非标准 key：任意第一个字符串数组字段都接受', () => {
  assert.deepEqual(tagsOf('{"analysis":"最近不错","labels":["理解力强"]}'), ['理解力强']);
  assert.deepEqual(tagsOf('{"result":["基础薄弱"],"note":"继续观察"}'), ['基础薄弱']);
});

test('对象字段值是字符串：也接受（按分隔符拆）', () => {
  assert.deepEqual(tagsOf('{"tags":"进步明显、专注度高"}'), ['进步明显', '专注度高']);
  assert.deepEqual(tagsOf('{"label":"状态稳定"}'), ['状态稳定']);
});

test('项目符号 / 序号 / 全角引号清理', () => {
  assert.equal(cleanTagCandidate('  1. “进步明显”， '), '进步明显');
  assert.equal(cleanTagCandidate('• 专注度高。'), '专注度高');
  assert.equal(cleanTagCandidate('（2）「作业认真」'), '作业认真');
  assert.deepEqual(tagsOf('["1. 进步明显", "• 专注度高", "- 作业认真"]'), [
    '进步明显',
    '专注度高',
    '作业认真',
  ]);
});

test('数组里是说明句：先扫词表', () => {
  assert.deepEqual(tagsOf('["该生进步明显，课堂上专注度高"]'), ['进步明显', '专注度高']);
});

test('模型复读完整词表：直接判无效', () => {
  const echoed = VOCABULARY.join('、');
  assert.equal(extractTagArray(echoed), null, '纯文本复读应视为无效');
  const result = normalizeTags(VOCABULARY);
  assert.equal(result.valid, false);
  assert.equal(result.echoedVocabulary, true);
  assert.deepEqual(result.tags, []);

  // JSON 里塞满 20 个标签也不能截前 3 个当成有效
  const fromJson = normalizeTags(extractTagArray(JSON.stringify({ tags: VOCABULARY })) ?? []);
  assert.equal(fromJson.valid, false);
  assert.equal(fromJson.echoedVocabulary, true);
});

test('词表外标签丢弃、最多 3 个', () => {
  const result = normalizeTags(['状态稳定', '瞎编标签', '专注度高', '进步明显', '积极性高']);
  assert.deepEqual(result.tags, ['状态稳定', '专注度高', '进步明显']);
  assert.equal(result.dropped.includes('瞎编标签'), true);
  assert.equal(result.truncated, true);
  assert.equal(MAX_TAGS, 3);
});

test('没有可识别标签：null / invalid', () => {
  assert.equal(extractTagArray('抱歉，我无法判断。'), null);
  // 对象里只有普通字符串字段：提取得到原文，但校验必须判无效
  assert.equal(normalizeTags(extractTagArray('{"note":"没有结论"}') ?? []).valid, false);
  assert.equal(normalizeTags([]).valid, false);
  assert.equal(normalizeTags(['完全无关']).valid, false);
});

test('标签能查到类别', () => {
  assert.equal(tagCategoryKey('进步明显'), 'positive');
  assert.equal(tagCategoryKey('记忆不牢'), 'attention');
  assert.equal(tagCategoryKey('情绪波动'), 'status');
  assert.equal(tagCategoryKey('瞎编的'), null);
});

test('全是夸奖的反馈：非正向标签判为无依据并丢掉', () => {
  const text =
    '能够记得以前课堂上学习的搭建内容，带到下一节课使用，而且较快理解程序，能够独立编写、调试';
  assert.equal(hasTagEvidence('记忆不牢', text), false);
  const result = dropUngroundedTags(['记忆不牢', '理解力强'], text);
  assert.deepEqual(result.tags, ['理解力强']);
  assert.deepEqual(result.dropped, ['记忆不牢']);
});

test('反馈里写了问题：非正向标签保留', () => {
  const text = '遇到履带搭建不稳等问题，总是想着放弃，在老师给予一定帮助后才完成搭建。';
  assert.equal(hasTagEvidence('畏难情绪', text), true);
  assert.deepEqual(dropUngroundedTags(['思维活跃', '畏难情绪'], text).tags, ['思维活跃', '畏难情绪']);
});

test('状态类标签同样要有依据', () => {
  const praise = '今天搭建很快就完成了，程序也一次通过';
  assert.deepEqual(dropUngroundedTags(['进步明显', '情绪波动'], praise).tags, ['进步明显']);
  const troubled = '这周情绪有点波动，状态起伏比较大';
  assert.deepEqual(dropUngroundedTags(['情绪波动', '状态起伏'], troubled).tags, ['情绪波动', '状态起伏']);
});

test('「话还是比较多」这类中式表述也算注意力依据', () => {
  assert.equal(hasTagEvidence('注意力不集中', '程序上听老师得思路讲解就能逐步完成。就是话还是比较多'), true);
  assert.equal(hasTagEvidence('注意力不集中', '上课不太专注，容易走神'), true);
  assert.equal(hasTagEvidence('注意力不集中', '搭建得又快又好，还主动教了同学'), false);
});

test('逐标签判据：轻微提醒不再被翻译成重标签（黄泳棋那两条）', () => {
  const text = [
    '能够比较快的理解辩证的逻辑以及程序语法的运用。唯一的缺点就是经常忘记拿自己上课的笔记本来上课，有时候要用到之前课上一些内容时找不到相关的知识点',
    '对新知识掌握的不错，能够顺利完成课堂内容，只不过有个别任务需要老师提醒、检查',
  ].join('\n');
  // 忘带笔记本 ≠ 记忆不牢 / 粗心；「需要老师提醒、检查」≠ 主动性不足
  assert.equal(hasTagEvidence('粗心马虎', text), false);
  assert.equal(hasTagEvidence('主动性不足', text), false);
  assert.equal(hasTagEvidence('记忆不牢', text), false);
  const result = dropUngroundedTags(['理解力强', '粗心马虎', '主动性不足'], text);
  assert.deepEqual(result.tags, ['理解力强']);
  assert.deepEqual(result.dropped, ['粗心马虎', '主动性不足']);
});

test('逐标签判据：反复出现的问题照样给负面标签', () => {
  const text = '每次上课都要老师催才动手，作业也经常拖到最后一刻，记不住上节课讲的内容';
  assert.equal(hasTagEvidence('主动性不足', text), true);
  assert.equal(hasTagEvidence('作业拖延', text), true);
  assert.equal(hasTagEvidence('记忆不牢', text), true);
  const result = dropUngroundedTags(['主动性不足', '作业拖延', '记忆不牢'], text);
  assert.deepEqual(result.tags, ['主动性不足', '作业拖延', '记忆不牢']);
  assert.deepEqual(result.dropped, []);
});

test('只丢掉无依据的非正向标签，正向标签一个不少', () => {
  const text = '上课能够主动完成老师布置的任务，总是第一个完成';
  const result = dropUngroundedTags(['积极性高', '专注度高', '基础薄弱', '瓶颈期'], text);
  assert.deepEqual(result.tags, ['积极性高', '专注度高']);
  assert.deepEqual(result.dropped, ['基础薄弱', '瓶颈期']);
});

