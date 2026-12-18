import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ECHO_THRESHOLD,
  MAX_TAGS,
  NEGATIVE_TAG_CRITERIA,
  TAG_CRITERIA,
  VOCABULARY,
  VOCAB_CATEGORIES,
  cleanTagCandidate,
  dropUngroundedTags,
  extractTagArray,
  hasTagEvidence,
  isVocabularyEcho,
  normalizeTags,
  suggestTags,
  tagCategoryKey,
  tagPolarity,
  validateVocabulary,
} from '../server/lib/tags.js';

const VOCAB_FILE = fileURLToPath(new URL('../shared/vocabulary.json', import.meta.url));
const RAW_VOCAB = JSON.parse(fs.readFileSync(VOCAB_FILE, 'utf8'));
const cloneVocab = () => JSON.parse(JSON.stringify(RAW_VOCAB));

function tagsOf(text) {
  return normalizeTags(extractTagArray(text) ?? []).tags;
}

/** 造一份结构合法、可以随意改坏的词表（labels 唯一） */
function syntheticVocabulary(total) {
  const keys = ['positive', 'attention', 'learning', 'social', 'status'];
  const base = Math.floor(total / keys.length);
  const remainder = total % keys.length;
  let counter = 0;
  return {
    version: 2,
    maxPerStudent: 3,
    categories: keys.map((key, index) => {
      const count = base + (index < remainder ? 1 : 0);
      const tags = Array.from({ length: count }, () => {
        counter += 1;
        return {
          label: `合成标签${counter}`,
          polarity: 'positive',
          criteria: '(合成判据)',
          evidenceHint: '合成说明',
        };
      });
      return { key, label: `${key}类`, tags };
    }),
  };
}

// ---------------- 词表结构 ----------------

test('词表是 v2 结构：5 类 / 36 个（10+9+5+5+7），每条带 polarity / criteria / evidenceHint', () => {
  assert.equal(RAW_VOCAB.version, 2);
  assert.equal(RAW_VOCAB.maxPerStudent, 3);
  assert.equal(RAW_VOCAB.tags, undefined, '不允许再有顶层扁平 tags 数组（唯一来源是 categories[].tags）');

  const byKey = Object.fromEntries(VOCAB_CATEGORIES.map((group) => [group.key, group.tags.length]));
  assert.deepEqual(byKey, { positive: 10, attention: 9, learning: 5, social: 5, status: 7 });
  assert.equal(VOCABULARY.length, 36);

  for (const group of VOCAB_CATEGORIES) {
    for (const tag of group.tags) {
      assert.equal(typeof tag.label, 'string');
      assert.ok(tag.label.trim());
      assert.ok(['positive', 'attention', 'status'].includes(tag.polarity));
      assert.ok(tag.criteria.trim(), `${tag.label} 缺 criteria`);
      assert.ok(tag.evidenceHint.trim(), `${tag.label} 缺 evidenceHint`);
      assert.equal(tag.flags, 'u', `${tag.label} flags 缺省 u`);
      assert.doesNotThrow(() => new RegExp(tag.criteria, tag.flags));
    }
  }

  // 现有 12 条负面判据原样搬进 JSON；其余标签也各有判据
  const negative = RAW_VOCAB.categories
    .flatMap((group) => group.tags)
    .filter((tag) => tag.polarity !== 'positive');
  assert.equal(negative.length, 19);
  assert.equal(Object.keys(TAG_CRITERIA).length, 36);
  assert.equal(NEGATIVE_TAG_CRITERIA, TAG_CRITERIA, 'NEGATIVE_TAG_CRITERIA 是过渡别名');
});

test('结构校验：真实词表能通过 validateVocabulary', () => {
  const validated = validateVocabulary(cloneVocab());
  assert.equal(validated.labels.length, 36);
  assert.equal(validated.maxPerStudent, 3);
});

test('结构校验：删掉任一标签的 criteria，启动即失败', () => {
  for (const [categoryIndex, group] of RAW_VOCAB.categories.entries()) {
    for (const [tagIndex, tag] of group.tags.entries()) {
      const broken = cloneVocab();
      delete broken.categories[categoryIndex].tags[tagIndex].criteria;
      assert.throws(
        () => validateVocabulary(broken),
        /criteria/,
        `${tag.label} 缺 criteria 时必须抛错`,
      );
    }
  }
});

test('结构校验：坏正则 / 重复标签 / 类太小 / 总数越界都抛错', () => {
  const badRegex = cloneVocab();
  badRegex.categories[0].tags[0].criteria = '(未闭合';
  assert.throws(() => validateVocabulary(badRegex), /正则编译失败/);

  const duplicated = cloneVocab();
  duplicated.categories[1].tags[0].label = duplicated.categories[0].tags[0].label;
  assert.throws(() => validateVocabulary(duplicated), /标签重复/);

  const tooSmall = syntheticVocabulary(20);
  tooSmall.categories[0].tags.pop();
  tooSmall.categories[0].tags.pop();
  assert.throws(() => validateVocabulary(tooSmall), /至少要有 3 个标签/);

  assert.throws(() => validateVocabulary(syntheticVocabulary(19)), /总数应为 20~60/);
  assert.throws(() => validateVocabulary(syntheticVocabulary(61)), /总数应为 20~60/);
  assert.doesNotThrow(() => validateVocabulary(syntheticVocabulary(20)));
  assert.doesNotThrow(() => validateVocabulary(syntheticVocabulary(60)));

  // polarity 也校验
  const badPolarity = cloneVocab();
  badPolarity.categories[0].tags[0].polarity = 'negative';
  assert.throws(() => validateVocabulary(badPolarity), /polarity 非法/);
});

// ---------------- 词表解析 / 复读 ----------------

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

test('复读阈值动态化：max(10, ceil(N×0.35))，36 个标签时为 13', () => {
  assert.equal(VOCABULARY.length, 36);
  assert.equal(ECHO_THRESHOLD, Math.max(10, Math.ceil(VOCABULARY.length * 0.35)));
  assert.equal(ECHO_THRESHOLD, 13);
});

test('模型复读完整词表（36 个）：直接判无效', () => {
  const echoed = VOCABULARY.join('、');
  assert.equal(extractTagArray(echoed), null, '纯文本复读应视为无效');
  const result = normalizeTags(VOCABULARY);
  assert.equal(result.valid, false);
  assert.equal(result.echoedVocabulary, true);
  assert.deepEqual(result.tags, []);

  // JSON 里塞满 36 个标签也不能截前 3 个当成有效
  const fromJson = normalizeTags(extractTagArray(JSON.stringify({ tags: VOCABULARY })) ?? []);
  assert.equal(fromJson.valid, false);
  assert.equal(fromJson.echoedVocabulary, true);
});

test('输出 20 个不同标签仍判复读（阈值 13）', () => {
  const twenty = VOCABULARY.slice(0, 20);
  const result = normalizeTags(twenty);
  assert.equal(result.echoedVocabulary, true);
  assert.equal(result.valid, false);
  assert.deepEqual(result.tags, []);

  // 纯文本里出现 20 个标签同样判复读
  assert.equal(isVocabularyEcho(twenty.join('、')), true);
  assert.equal(extractTagArray(twenty.join('、')), null);
});

test('输出 12 个不同标签不判复读', () => {
  const twelve = VOCABULARY.slice(0, 12);
  assert.equal(isVocabularyEcho(twelve.join('、')), false);
  const result = normalizeTags(twelve);
  assert.equal(result.echoedVocabulary, undefined);
  assert.equal(result.valid, true);
  assert.equal(result.tags.length, 3, '通过复读闸后仍按 maxTags 截断');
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

test('标签能查到类别和 polarity', () => {
  assert.equal(tagCategoryKey('进步明显'), 'positive');
  assert.equal(tagCategoryKey('记忆不牢'), 'attention');
  assert.equal(tagCategoryKey('情绪波动'), 'status');
  assert.equal(tagCategoryKey('书写工整'), 'learning');
  assert.equal(tagCategoryKey('团队配合好'), 'social');
  assert.equal(tagCategoryKey('瞎编的'), null);

  assert.equal(tagPolarity('进步明显'), 'positive');
  assert.equal(tagPolarity('复习不到位'), 'attention');
  assert.equal(tagPolarity('情绪稳定'), 'status');
  assert.equal(tagPolarity('不爱发言'), 'attention');
  assert.equal(tagPolarity('瞎编的'), null);
});

// ---------------- 证据闸 ----------------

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

test('新增的 attention / status 判据生效', () => {
  // 审题不清
  assert.equal(hasTagEvidence('审题不清', '这次作业有点审题不清，没看清题目要求'), true);
  assert.equal(hasTagEvidence('审题不清', '作业完成得很顺利，题目都做对了'), false);
  // 复习不到位
  assert.equal(hasTagEvidence('复习不到位', '这周复习不到位，学过的东西没复习'), true);
  assert.equal(hasTagEvidence('复习不到位', '这周复习很认真，错题都过了一遍'), false);
  // 不爱发言（学习习惯/社交类里的负面标签也走 polarity 闸）
  assert.equal(hasTagEvidence('不爱发言', '小组讨论时很少发言，也不太举手'), true);
  assert.equal(hasTagEvidence('不爱发言', '小组讨论时主动分享了自己的想法'), false);
  // 与同伴冲突
  assert.equal(hasTagEvidence('与同伴冲突', '和同学发生了冲突，抢玩具'), true);
  assert.equal(hasTagEvidence('与同伴冲突', '和同学合作得很愉快'), false);
  // 抗压弱
  assert.equal(hasTagEvidence('抗压弱', '一有压力就退缩，经不起批评'), true);
  assert.equal(hasTagEvidence('抗压弱', '遇到压力也能稳住，继续尝试'), false);

  const praise = '今天主动分享想法，和同学合作愉快';
  const result = dropUngroundedTags(['愿意表达', '团队配合好', '不爱发言', '与同伴冲突'], praise);
  assert.deepEqual(result.tags, ['愿意表达', '团队配合好']);
  assert.deepEqual(result.dropped, ['不爱发言', '与同伴冲突']);
});

test('positive 标签不被证据闸拦：没有判据命中照样保留', () => {
  const text = '今天表现不错';
  const positives = [
    '进步明显',
    '专注度高',
    '书写工整',
    '纠错及时',
    '会做笔记',
    '时间管理好',
    '愿意表达',
    '乐于助人',
    '团队配合好',
  ];
  for (const tag of positives) {
    assert.equal(tagPolarity(tag), 'positive', `${tag} 应为 positive`);
    const result = dropUngroundedTags([tag], text);
    assert.deepEqual(result.tags, [tag]);
    assert.deepEqual(result.dropped, []);
  }
});

// ---------------- 候选兜底 ----------------

test('suggestTags：按首次命中位置排序、排除已有标签、截断到 max', () => {
  const text = '这周作业认真完成，上课也很专注，书写工整，还主动帮同学';
  const all = suggestTags(text, { max: 10 });
  assert.deepEqual(all.slice(0, 3), ['作业认真', '专注度高', '书写工整']);

  const limited = suggestTags(text, { max: 2 });
  assert.equal(limited.length, 2);
  assert.deepEqual(limited, ['作业认真', '专注度高']);

  const excluded = suggestTags(text, { exclude: ['作业认真', '专注度高'] });
  assert.equal(excluded.includes('作业认真'), false);
  assert.equal(excluded.includes('专注度高'), false);
  assert.ok(excluded.length > 0);
  assert.ok(excluded.length <= MAX_TAGS);

  // 负面标签也能被捞出来（模型给不出标签时老师仍然有东西可点）
  assert.deepEqual(suggestTags('这次审题不清，题目都没看清'), ['审题不清']);

  // 空文本 / 没命中
  assert.deepEqual(suggestTags(''), []);
  assert.deepEqual(suggestTags('今天天气不错'), []);
  assert.deepEqual(suggestTags(null), []);
});
