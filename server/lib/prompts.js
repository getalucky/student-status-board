/**
 * 提示词（技术方案 §6.2 / §6.3）。集中管理，便于前端文案与后端一致。
 */
import { VOCABULARY, VOCAB_CATEGORIES } from './tags.js';
import { formatShanghaiDate, formatShanghaiDateTime } from './time.js';

/** polarity → 中文标记（只有 3 个值，不是第二份词表；标签本身仍只从 JSON 读） */
const POLARITY_LABELS = Object.freeze({
  positive: '正向',
  attention: '需关注',
  status: '状态',
});

const polarityLabel = (polarity) => POLARITY_LABELS[polarity] ?? String(polarity);

/** 标签抽取：最近 10 条反馈 + 固定词表 → {"tags": [...]} */
export function buildTagMessages({ studentName, feedbacks, maxTags = 3 }) {
  const list = feedbacks
    .map((f, i) => `${i + 1}. [${formatShanghaiDateTime(f.happened_at)}] ${f.content}`)
    .join('\n');

  // 词表按类别分组列给模型：模型分不清「正向」和「需关注」时会照着夸奖挑出反向标签
  const groups = VOCAB_CATEGORIES.filter((group) => Array.isArray(group.tags) && group.tags.length);
  const allTags = groups.flatMap((group) => group.tags);
  const grouped = groups
    .map((group) => `${group.label}：${group.tags.map((tag) => tag.label).join('、')}`)
    .join('；');

  // 判据段落由 shared/vocabulary.json 生成：每条「标签（极性）＝evidenceHint」，按类别分组。
  // 带上 polarity 标记，规则 3 才可能按极性说话，而不是按类别名把 learning / social 里的正向标签排除掉。
  const criteriaBlock = groups
    .map(
      (group) =>
        `【${group.label}】\n${group.tags
          .map((tag) => `${tag.label}（${polarityLabel(tag.polarity)}）＝${tag.evidenceHint}`)
          .join('\n')}`,
    )
    .join('\n');

  // 状态类标签举例也从 JSON 取，避免第二份硬编码
  const statusExample = allTags
    .filter((tag) => tag.polarity === 'status')
    .slice(0, 2)
    .map((tag) => tag.label)
    .join('、');

  const system = [
    '你是一名严谨的学情分析助手，负责把老师日常记录的学生反馈归纳成固定的表现标签。',
    `只能从下面这份固定词表里选（共 ${VOCABULARY.length} 个）：${grouped || VOCABULARY.join('、')}。`,
    `最多选 ${maxTags} 个；只输出一个 JSON 对象，形如 {"tags":["标签1","标签2"]}，不要任何解释、不要代码块。`,
    '每个标签的判据（标签（极性）＝什么情况下才选它）：',
    criteriaBlock,
    '判断规则（按顺序执行）：',
    '1. 每个标签都必须在反馈原文里有明确依据，找不到依据就不选；词表之外的词一律不要输出。',
    '2. 至少给 1 个标签：反馈里有 2~3 个不同方向的明确证据就给 2~3 个；证据只够支撑一个方面就只给一个，不要为了凑数补标签。',
    `3. 反馈是夸奖、进步、做得好的，只选标了「正向」的标签（不管是哪个类别里的）；不要为了显得「客观」「全面」而补一个「需关注」标签。状态类标签（${statusExample} 等）只有反馈里明确写出这种状态才选。`,
    '4. 强度门槛：带「个别」「偶尔」「有时」「一次」「只不过」「只是」的轻微提醒不算问题，不要选标了「需关注」的标签；',
    '   只有反复出现（经常、每次、总是、反复）才算。',
    '5. 把「能够记得以前学过的内容」「能独立完成」「理解得快」当作正面证据，绝不能反推成「记忆不牢」「基础薄弱」「主动性不足」。',
    '6. 若确实整段反馈没有任何可归类的表现，才输出 {"tags":[]}。',
    '示例：反馈「能够记得以前课堂上学习的搭建内容，带到下一节课使用，而且较快理解程序，能够独立编写、调试」→ {"tags":["理解力强","思维活跃"]}',
    '示例：反馈「对新知识掌握得不错，能顺利完成课堂内容，只不过有个别任务需要老师提醒、检查」→ {"tags":["理解力强"]}',
    '示例：反馈「每次上课都要老师催才动手，作业也经常拖到最后一刻」→ {"tags":["主动性不足","作业拖延"]}',
    '示例：反馈「搭建时很有想法，但编程逻辑还要加强，有时沉迷搭建没有时间观念」→ {"tags":["思维活跃","基础薄弱"]}',
  ].join('\n');

  const user = [
    `学生：${studentName || '未填写姓名'}`,
    '最近反馈（时间从早到晚）：',
    list || '（无）',
    '',
    `请综合上面这些反馈判断该生当前状态，从固定词表中选 1~${maxTags} 个标签（有几分证据就给几个），输出 {"tags":[...]}。`,
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** 家长反馈生成：老师视角、面向家长、可直接复制、只依据区间内反馈 */
export function buildGenerateMessages({ studentName, school, range, feedbacks }) {
  const dateRange = `${formatShanghaiDate(range.from)} ~ ${formatShanghaiDate(range.to)}`;
  const list = feedbacks
    .map((f) => `- [${formatShanghaiDateTime(f.happened_at)}] ${f.content}`)
    .join('\n');

  const system = [
    '你是一位认真负责、说话实在的一线老师，正在给学生的家长写阶段反馈。',
    '要求：',
    '1. 以老师口吻、面向家长，用第二人称称呼家长（如「孩子最近…」），语气专业、温和、具体；',
    '2. 只依据给出的反馈记录归纳，不得编造记录里没有的事实、分数、事件或承诺；',
    '3. 结构：先总述这段时间的整体状态，再讲具体表现（可引用记录里的细节），最后给出 1~2 条可执行的建议；',
    '4. 篇幅 200~350 字，纯文本段落，不要小标题、不要 Markdown 符号、不要项目符号；',
    '5. 输出内容会被老师直接复制发给家长，因此不要出现「根据记录」「以下是」这类元话语，也不要在开头写称呼和落款。',
  ].join('\n');

  const user = [
    `学生姓名：${studentName || '未填写'}`,
    school ? `学校：${school}` : null,
    `参考时间范围：${dateRange}（共 ${range.weeks} 周）`,
    '这段时间老师记录的反馈：',
    list || '（无）',
    '',
    '请据此写出给家长的阶段反馈。',
  ]
    .filter(Boolean)
    .join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** /llm/test 用的极小请求 */
export function buildPingMessages() {
  return [
    { role: 'system', content: '你是一个连通性探针，只回一个字。' },
    { role: 'user', content: 'ping' },
  ];
}
