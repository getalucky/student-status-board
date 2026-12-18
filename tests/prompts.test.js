import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildGenerateMessages, buildTagMessages } from '../server/lib/prompts.js';

const VOCAB_FILE = fileURLToPath(new URL('../shared/vocabulary.json', import.meta.url));
const RAW_VOCAB = JSON.parse(fs.readFileSync(VOCAB_FILE, 'utf8'));
const TAGS = RAW_VOCAB.categories.flatMap((group) => group.tags);

/** polarity 的中文标记（测试侧独立一份，用来和提示词对齐） */
const POLARITY_LABELS = { positive: '正向', attention: '需关注', status: '状态' };

function tagPrompt({ maxTags = 3 } = {}) {
  const messages = buildTagMessages({
    studentName: '小明',
    feedbacks: [
      {
        happened_at: Date.parse('2026-11-03T10:00:00+08:00'),
        content: '上课很专注，作业也认真完成',
      },
    ],
    maxTags,
  });
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[1].role, 'user');
  return { system: messages[0].content, user: messages[1].content };
}

test('判据段落：36 个标签每个都带 polarity 标记，且标记与 vocabulary.json 一致', () => {
  const { system } = tagPrompt();
  assert.equal(TAGS.length, 36);

  for (const tag of TAGS) {
    const cn = POLARITY_LABELS[tag.polarity];
    assert.ok(cn, `${tag.label} 的 polarity 未识别：${tag.polarity}`);
    const line = `${tag.label}（${cn}）＝${tag.evidenceHint}`;
    assert.ok(system.includes(line), `判据行缺少极性标记或内容：${line}`);
  }

  // 三类标记都出现，且是按类别分组后的段落格式
  for (const cn of ['正向', '需关注', '状态']) {
    assert.ok(system.includes(`（${cn}）＝`), `提示词里没有「（${cn}）＝」标记`);
  }
  for (const group of RAW_VOCAB.categories) {
    assert.ok(system.includes(`【${group.label}】`), `缺少类别分组：${group.label}`);
  }
});

test('规则 3 改成按 polarity 说话：不再把夸奖类反馈锁死在「正向表现」类别里', () => {
  const { system } = tagPrompt();

  assert.equal(system.includes('只从「正向表现」里选'), false, '旧口径必须消失');
  assert.equal(system.includes('宁少勿滥'), false);
  assert.equal(system.includes('宁可少给'), false);

  assert.ok(system.includes('只选标了「正向」的标签'), '规则 3 要按 polarity 选正向标签');
  assert.ok(
    system.includes('不要为了显得「客观」「全面」而补一个「需关注」标签'),
    '规则 3 要说明不补「需关注」标签',
  );

  // learning / social 里的正向标签必须能被夸奖类反馈选中（带正向标记、不被类别名排除）
  for (const label of [
    '书写工整',
    '纠错及时',
    '会做笔记',
    '时间管理好',
    '愿意表达',
    '乐于助人',
    '团队配合好',
  ]) {
    const tag = TAGS.find((item) => item.label === label);
    assert.ok(tag, `词表里应有 ${label}`);
    assert.equal(tag.polarity, 'positive', `${label} 应为 positive`);
    assert.ok(system.includes(`${label}（正向）＝`), `${label} 必须以「正向」标记出现`);
  }
});

test('状态类仍要求明确写出；强度门槛与「不能反推」两条规则保留', () => {
  const { system } = tagPrompt();
  assert.ok(system.includes('状态类标签'));
  assert.ok(system.includes('只有反馈里明确写出这种状态才选'));
  assert.ok(system.includes('强度门槛'));
  assert.ok(system.includes('只有反复出现（经常、每次、总是、反复）才算'));
  assert.ok(system.includes('绝不能反推'));
  // 至少 1 个的口径
  assert.ok(system.includes('至少给 1 个标签'));
});

test('maxTags 仍为 3：system 与 user 都写 1~3，改值也跟着变', () => {
  const { system, user } = tagPrompt();
  assert.ok(system.includes('最多选 3 个'));
  assert.ok(user.includes('选 1~3 个标签'));

  const custom = tagPrompt({ maxTags: 2 });
  assert.ok(custom.system.includes('最多选 2 个'));
  assert.ok(custom.user.includes('选 1~2 个标签'));
});

test('生成提示词未动（逐字快照）', () => {
  const messages = buildGenerateMessages({
    studentName: '小明',
    school: '实验小学',
    range: {
      from: Date.parse('2026-11-02T00:00:00+08:00'),
      to: Date.parse('2026-11-08T23:59:59+08:00'),
      weeks: 1,
    },
    feedbacks: [
      {
        happened_at: Date.parse('2026-11-03T10:00:00+08:00'),
        content: '上课很专注',
      },
    ],
  });

  const expectedSystem = [
    '你是一位认真负责、说话实在的一线老师，正在给学生的家长写阶段反馈。',
    '要求：',
    '1. 以老师口吻、面向家长，用第二人称称呼家长（如「孩子最近…」），语气专业、温和、具体；',
    '2. 只依据给出的反馈记录归纳，不得编造记录里没有的事实、分数、事件或承诺；',
    '3. 结构：先总述这段时间的整体状态，再讲具体表现（可引用记录里的细节），最后给出 1~2 条可执行的建议；',
    '4. 篇幅 200~350 字，纯文本段落，不要小标题、不要 Markdown 符号、不要项目符号；',
    '5. 输出内容会被老师直接复制发给家长，因此不要出现「根据记录」「以下是」这类元话语，也不要在开头写称呼和落款。',
  ].join('\n');

  const expectedUser = [
    '学生姓名：小明',
    '学校：实验小学',
    '参考时间范围：2026-11-02 ~ 2026-11-08（共 1 周）',
    '这段时间老师记录的反馈：',
    '- [2026-11-03 10:00] 上课很专注',
    '请据此写出给家长的阶段反馈。',
  ].join('\n');

  assert.deepEqual(messages, [
    { role: 'system', content: expectedSystem },
    { role: 'user', content: expectedUser },
  ]);

  // 生成提示词里不能混进标签词表 / 判据
  assert.equal(expectedSystem.includes('学情分析'), false);
  assert.equal(expectedSystem.includes('判据'), false);
});