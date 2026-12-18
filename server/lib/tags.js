/**
 * 固定词表与模型输出校验（技术方案 §6.2）。
 * 词表唯一来源：shared/vocabulary.json（前后端共用一份）。
 *
 * 模型输出千奇百怪：纯 JSON、```json 代码块、带解释的 JSON、全角标点、
 * 直接给数组、纯文本列标签、项目符号/序号……这里统一做容错解析，
 * 最终仍只接受词表内的标签。
 */
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from '../config.js';

const VOCAB_FILE = path.join(PROJECT_ROOT, 'shared', 'vocabulary.json');

/** 词表允许的类别 key（新库/老数据都按这个集合认） */
export const VOCAB_CATEGORY_KEYS = Object.freeze([
  'positive',
  'attention',
  'learning',
  'social',
  'status',
]);

/** polarity 只允许这三种：正向 / 需关注 / 状态 */
export const POLARITY_KEYS = Object.freeze(['positive', 'attention', 'status']);

const MIN_TAGS_PER_CATEGORY = 3;
const MIN_TOTAL_TAGS = 20;
const MAX_TOTAL_TAGS = 60;
const DEFAULT_FLAGS = 'u';

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

/**
 * 词表结构校验（词表被改坏时启动即炸，别等标签校验静默失败）。
 *
 * 判据从「数量等于 20」换成「结构」：每类 ≥3、总数 20~60、标签不重复、
 * 每条都有非空 criteria / evidenceHint、类别与 polarity 合法、正则必须能编译。
 * @param {unknown} raw
 * @returns {{maxPerStudent:number, categories:object[], criteria:Record<string,RegExp>, labels:string[]}}
 */
export function validateVocabulary(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('shared/vocabulary.json 顶层必须是对象');
  }
  if (!Array.isArray(raw.categories) || !raw.categories.length) {
    throw new Error('shared/vocabulary.json 缺少 categories 数组');
  }

  const maxPerStudent =
    Number.isInteger(raw.maxPerStudent) && raw.maxPerStudent > 0 ? raw.maxPerStudent : 3;
  const seen = new Set();
  const categories = [];
  const criteria = {};

  for (const [index, group] of raw.categories.entries()) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) {
      throw new Error(`categories[${index}] 必须是对象`);
    }
    const key = nonEmptyString(group.key);
    if (!VOCAB_CATEGORY_KEYS.includes(key)) {
      throw new Error(
        `categories[${index}].key 非法：${String(group.key)}（允许 ${VOCAB_CATEGORY_KEYS.join(' / ')}）`,
      );
    }
    if (categories.some((item) => item.key === key)) {
      throw new Error(`categories 里类别重复：${key}`);
    }
    const label = nonEmptyString(group.label);
    if (!label) throw new Error(`categories[${index}].label 不能为空`);

    if (!Array.isArray(group.tags)) throw new Error(`categories[${index}].tags 必须是数组`);
    if (group.tags.length < MIN_TAGS_PER_CATEGORY) {
      throw new Error(
        `categories[${index}]（${key}）至少要有 ${MIN_TAGS_PER_CATEGORY} 个标签，实际 ${group.tags.length} 个`,
      );
    }

    const tags = [];
    for (const [tagIndex, item] of group.tags.entries()) {
      const where = `categories[${index}].tags[${tagIndex}]`;
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`${where} 必须是对象`);
      }
      const tagLabel = nonEmptyString(item.label);
      if (!tagLabel) throw new Error(`${where}.label 不能为空`);
      if (seen.has(tagLabel)) throw new Error(`标签重复：${tagLabel}`);
      seen.add(tagLabel);

      const polarity = nonEmptyString(item.polarity);
      if (!POLARITY_KEYS.includes(polarity)) {
        throw new Error(
          `${where}（${tagLabel}）.polarity 非法：${String(item.polarity)}（允许 ${POLARITY_KEYS.join(' / ')}）`,
        );
      }

      const criteriaSource = nonEmptyString(item.criteria);
      if (!criteriaSource) throw new Error(`${where}（${tagLabel}）.criteria 不能为空`);

      const evidenceHint = nonEmptyString(item.evidenceHint);
      if (!evidenceHint) throw new Error(`${where}（${tagLabel}）.evidenceHint 不能为空`);

      const flags = nonEmptyString(item.flags) || DEFAULT_FLAGS;
      let pattern;
      try {
        pattern = new RegExp(criteriaSource, flags);
      } catch (err) {
        throw new Error(`${where}（${tagLabel}）判据正则编译失败：${err.message}`);
      }

      tags.push({ label: tagLabel, polarity, criteria: criteriaSource, flags, evidenceHint });
      criteria[tagLabel] = pattern;
    }

    categories.push({ key, label, tags });
  }

  if (seen.size < MIN_TOTAL_TAGS || seen.size > MAX_TOTAL_TAGS) {
    throw new Error(
      `shared/vocabulary.json 标签总数应为 ${MIN_TOTAL_TAGS}~${MAX_TOTAL_TAGS} 个，实际 ${seen.size} 个`,
    );
  }

  return { maxPerStudent, categories, criteria, labels: [...seen] };
}

function loadVocabulary() {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(VOCAB_FILE, 'utf8'));
  } catch (err) {
    throw new Error(`读取 shared/vocabulary.json 失败：${err.message}`);
  }
  return validateVocabulary(raw);
}

const loaded = loadVocabulary();

/** 固定标签（顺序即词表顺序） */
export const VOCABULARY = Object.freeze(loaded.labels);
export const VOCAB_SET = new Set(VOCABULARY);
export const MAX_TAGS = loaded.maxPerStudent;
/** 类别 → 标签元数据（label / polarity / criteria / flags / evidenceHint） */
export const VOCAB_CATEGORIES = Object.freeze(loaded.categories);

/** 标签 → 判据正则：唯一来源是 shared/vocabulary.json（不再第二份硬编码） */
export const TAG_CRITERIA = Object.freeze(loaded.criteria);

/** 过渡别名：以前只有负面标签有判据，现在每条标签都有 */
export const NEGATIVE_TAG_CRITERIA = TAG_CRITERIA;

/**
 * 文本里出现这么多个不同标签，基本可以判定模型在复读词表/提示词，不是真的在选标签。
 * 词表变大后固定 10 会误判，按比例动态算（36 个 ⇒ 13）。
 */
export const ECHO_THRESHOLD = Math.max(10, Math.ceil(VOCABULARY.length * 0.35));

/** 标签 → 词表类别（positive / attention / learning / social / status） */
const CATEGORY_OF_TAG = new Map();
/** 标签 → polarity（positive / attention / status） */
const POLARITY_OF_TAG = new Map();
const TAG_META = new Map();
for (const group of VOCAB_CATEGORIES) {
  for (const item of group.tags) {
    CATEGORY_OF_TAG.set(item.label, group.key);
    POLARITY_OF_TAG.set(item.label, item.polarity);
    TAG_META.set(item.label, Object.freeze({ ...item, category: group.key }));
  }
}

/** 词表类别 key（词表里查不到的返回 null） */
export function tagCategoryKey(tag) {
  return typeof tag === 'string' ? (CATEGORY_OF_TAG.get(tag) ?? null) : null;
}

/** 标签的 polarity（词表里查不到的返回 null） */
export function tagPolarity(tag) {
  return typeof tag === 'string' ? (POLARITY_OF_TAG.get(tag) ?? null) : null;
}

/** 标签元数据（label / polarity / criteria / flags / evidenceHint / category） */
export function tagMeta(tag) {
  return typeof tag === 'string' ? (TAG_META.get(tag) ?? null) : null;
}

/**
 * 需要证据闸的 polarity：需关注 / 状态类。
 * 正向表现可以只凭「做得好」下结论；这两类必须有明确的问题描述做依据。
 * 判定按 polarity（不是类别）：learning / social 里的负面标签同样要过闸。
 */
const GATED_POLARITIES = new Set(['attention', 'status']);

/**
 * 这个标签在反馈原文里有没有它自己的依据（没有判据的一律不放行）。
 * 判据写得偏窄：宁可漏判，也不乱扣帽子。
 */
export function hasTagEvidence(tag, text) {
  const pattern = TAG_CRITERIA[tag];
  if (!pattern) return false;
  pattern.lastIndex = 0;
  return pattern.test(typeof text === 'string' ? text : '');
}

/**
 * 剔除没有依据的标签，逐个标签判：
 * polarity 为 attention / status 的标签，自己的判据没命中就丢掉；positive 不受闸。
 * @param {string[]} tags 已通过词表校验的标签
 * @param {string} feedbackText 参与判断的反馈原文（多条用换行拼接）
 * @returns {{tags: string[], dropped: string[]}}
 */
export function dropUngroundedTags(tags, feedbackText) {
  const list = Array.isArray(tags) ? tags.filter((t) => typeof t === 'string') : [];
  if (!list.length) return { tags: [], dropped: [] };

  const kept = [];
  const dropped = [];
  for (const tag of list) {
    const polarity = tagPolarity(tag);
    const gated = Boolean(polarity && GATED_POLARITIES.has(polarity));
    if (gated && !hasTagEvidence(tag, feedbackText)) dropped.push(tag);
    else kept.push(tag);
  }
  return { tags: kept, dropped };
}

/**
 * 候选标签兜底：模型给不出有效标签时，用本地判据从反馈原文里捞候选。
 * 按首次命中位置排序（越靠前越贴近原文叙述顺序），排除已有标签，截断到 max。
 * @param {string} text 反馈原文（多条用换行拼接）
 * @param {{exclude?: string[], max?: number}} [opts]
 * @returns {string[]}
 */
export function suggestTags(text, opts = {}) {
  if (typeof text !== 'string' || !text) return [];
  const exclude = new Set(
    Array.isArray(opts.exclude) ? opts.exclude.filter((tag) => typeof tag === 'string') : [],
  );
  const limit = Number.isInteger(opts.max) && opts.max > 0 ? opts.max : MAX_TAGS;

  const hits = [];
  for (const tag of VOCABULARY) {
    if (exclude.has(tag)) continue;
    const pattern = TAG_CRITERIA[tag];
    if (!pattern) continue;
    pattern.lastIndex = 0;
    const match = pattern.exec(text);
    if (match) hits.push({ tag, index: match.index });
  }

  hits.sort((a, b) => a.index - b.index);
  return hits.slice(0, limit).map((hit) => hit.tag);
}

const WRAP_QUOTES = '"\'`“”‘’「」『』';
const LEADING_BULLETS = /^[\s\-*•·▪◦‣–—+]+/;
const LEADING_NUMBERING = /^(?:[（(]\d{1,2}[)）]|[【\[]\d{1,2}[】\]]|\d{1,2}\s*[.、)）:：]|[①-⑳])\s*/;

/**
 * 清理单个标签候选：去掉首尾空白、全/半角引号、项目符号、序号、顿号/逗号/句号等。
 * @param {unknown} value
 * @returns {string}
 */
export function cleanTagCandidate(value) {
  if (typeof value !== 'string') return '';
  let text = value.replace(/\u00A0/g, ' ').trim();

  const stripEdges = () => {
    // 首尾引号/反引号/书名号
    text = text.replace(new RegExp(`^[\\s${WRAP_QUOTES}]+|[\\s${WRAP_QUOTES}]+$`, 'g'), '');
    // 首尾顿号/逗号/句号等分隔符
    text = text.replace(/^[、,，.。;；:：\s]+|[、,，.。;；:：\s]+$/g, '');
  };

  stripEdges();

  // - / * / • / · / ▪ / ◦ 等项目符号（可能叠好几层）
  let prev;
  do {
    prev = text;
    text = text.replace(LEADING_BULLETS, '');
  } while (text !== prev);

  // 1. / 1、 / (1) / ① 等序号（可能叠好几层）
  do {
    prev = text;
    text = text.replace(LEADING_NUMBERING, '');
  } while (text !== prev);

  // 引号和分隔符可能互相包裹（例如 “进步明显”，），多剥几轮
  for (let i = 0; i < 3; i += 1) stripEdges();
  return text.trim();
}

/** 把 "进步明显、专注度高" / "1. 进步明显 2. 专注度高" 拆成候选 */
function splitTagString(value) {
  const cleaned = cleanTagCandidate(value);
  if (!cleaned) return [];
  if (VOCAB_SET.has(cleaned)) return [cleaned];
  return cleaned
    .split(/[、,，;；\n\r\t|/]+|\s+/)
    .map((part) => cleanTagCandidate(part))
    .filter(Boolean);
}

/**
 * 校验模型给出的标签：
 * - 词表外的丢弃
 * - 去重
 * - 超过 max 个（默认 3）截断
 * - tags 为空 ⇒ valid=false（调用方保留旧标签）
 * - 一次出现 >= ECHO_THRESHOLD 个不同词表标签 ⇒ 视为复读词表，valid=false
 * @param {unknown} input
 * @param {{max?: number}} [opts]
 */
export function normalizeTags(input, opts = {}) {
  const max = Number.isInteger(opts.max) && opts.max > 0 ? opts.max : MAX_TAGS;
  const rawList = Array.isArray(input) ? input : typeof input === 'string' ? [input] : [];
  const candidates = [];

  for (const item of rawList) {
    if (typeof item === 'string') candidates.push(...splitTagString(item));
    else candidates.push(item);
  }

  const kept = [];
  const dropped = [];
  const seen = new Set();

  for (const item of candidates) {
    if (typeof item !== 'string') {
      dropped.push(String(item));
      continue;
    }
    const tag = cleanTagCandidate(item);
    if (!tag) continue;
    if (!VOCAB_SET.has(tag)) {
      dropped.push(tag);
      continue;
    }
    if (seen.has(tag)) continue;
    seen.add(tag);
    kept.push(tag);
  }

  // 模型复读整份词表时，别把前 3 个当成它选出来的标签
  if (seen.size >= ECHO_THRESHOLD) {
    return {
      tags: [],
      dropped,
      truncated: false,
      valid: false,
      echoedVocabulary: true,
    };
  }

  const tags = kept.slice(0, max);
  return {
    tags,
    dropped,
    truncated: kept.length > tags.length,
    valid: tags.length > 0,
  };
}

/** 全角标点转半角，让模型写成中文标点的 JSON 也能尽量 parse */
function relaxJsonSyntax(text) {
  return text
    .replace(/[“”‘’]/g, '"')
    .replace(/：/g, ':')
    .replace(/，/g, ',')
    .replace(/［/g, '[')
    .replace(/］/g, ']')
    .replace(/｛/g, '{')
    .replace(/｝/g, '}')
    .replace(/,\s*([\]}])/g, '$1'); // 尾逗号
}

/** @returns {unknown|undefined} undefined 表示 parse 失败 */
function tryParseJson(candidate) {
  for (const variant of [candidate, relaxJsonSyntax(candidate)]) {
    try {
      return JSON.parse(variant);
    } catch {
      // 试下一个
    }
  }
  return undefined;
}

/** 文本里是否出现了 >= ECHO_THRESHOLD 个不同词表标签（模型复读词表/提示词的典型特征） */
export function isVocabularyEcho(text) {
  if (typeof text !== 'string' || !text) return false;
  let count = 0;
  for (const tag of VOCABULARY) {
    if (text.includes(tag)) {
      count += 1;
      if (count >= ECHO_THRESHOLD) return true;
    }
  }
  return false;
}

/** 在文本里按出现顺序找词表标签；>= ECHO_THRESHOLD 个不同标签视为复读词表，返回 null */
function scanVocabularyTags(text) {
  if (typeof text !== 'string' || !text) return null;
  const haystack = text.replace(/^\uFEFF/, '');
  const hits = [];
  for (const tag of VOCABULARY) {
    const index = haystack.indexOf(tag);
    if (index >= 0) hits.push({ tag, index });
  }
  if (hits.length >= ECHO_THRESHOLD) return null;
  if (!hits.length) return null;
  hits.sort((a, b) => a.index - b.index);
  return hits.slice(0, MAX_TAGS).map((hit) => hit.tag);
}

/** 数组里的字符串可能是 "该生进步明显" 这种说明句，先扫词表再退回原文 */
function normalizeParsedList(list) {
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') {
      out.push(item);
      continue;
    }
    const scanned = scanVocabularyTags(item);
    if (scanned) out.push(...scanned);
    else out.push(item);
  }
  return out;
}

/** 从任意 JSON 值里挑标签：数组直接用；对象取第一个字符串数组字段，其次取字符串字段 */
function pickTagsFromParsed(parsed) {
  if (Array.isArray(parsed)) return normalizeParsedList(parsed);
  if (typeof parsed === 'string') {
    const scanned = scanVocabularyTags(parsed);
    return scanned ?? [parsed];
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const values = Object.values(parsed);
  for (const value of values) {
    if (Array.isArray(value) && value.some((item) => typeof item === 'string')) {
      return normalizeParsedList(value);
    }
  }
  for (const value of values) {
    if (typeof value === 'string') {
      const scanned = scanVocabularyTags(value);
      return scanned ?? [value];
    }
  }
  return null;
}

/** 生成 JSON 解析候选：原文、代码块、去围栏文本、首尾大括号/中括号切片、逐段括号 */
function buildJsonCandidates(text) {
  const out = [];
  const add = (value) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    if (trimmed) out.push(trimmed);
  };

  add(text);

  for (const match of text.matchAll(/```[a-zA-Z0-9_-]*\s*([\s\S]*?)```/g)) {
    add(match[1]);
  }
  add(text.replace(/```[a-zA-Z0-9_-]*/g, '').replace(/```/g, ''));

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) add(text.slice(firstBrace, lastBrace + 1));
  const firstBracket = text.indexOf('[');
  const lastBracket = text.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) add(text.slice(firstBracket, lastBracket + 1));

  for (const match of text.matchAll(/\{[\s\S]*?\}/g)) add(match[0]);
  for (const match of text.matchAll(/\[[\s\S]*?\]/g)) add(match[0]);

  return [...new Set(out)];
}

/**
 * 从模型输出里抠出标签候选。
 * 顺序：JSON（含代码块/带解释/全角标点）→ 纯文本扫描词表。
 * @param {string} text
 * @returns {unknown[]|null}
 */
export function extractTagArray(text) {
  if (typeof text !== 'string') return null;
  const raw = text.replace(/^\uFEFF/, '').trim();
  if (!raw) return null;

  let parsedSomething = false;
  for (const candidate of buildJsonCandidates(raw)) {
    const parsed = tryParseJson(candidate);
    if (parsed === undefined) continue;
    parsedSomething = true;
    const picked = pickTagsFromParsed(parsed);
    if (picked) return picked;
  }

  // 已经成功 parse 出 JSON，只是里面没有标签字段：按无效处理，不再去文本里乱抓
  if (parsedSomething) return null;

  // JSON 解析失败：纯文本兜底（复读词表由 scanVocabularyTags 直接判 null）
  return scanVocabularyTags(raw);
}
