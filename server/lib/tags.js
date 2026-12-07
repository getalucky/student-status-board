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

function loadVocabulary() {
  const raw = JSON.parse(fs.readFileSync(VOCAB_FILE, 'utf8'));
  const flat = Array.isArray(raw.tags) ? raw.tags : [];
  const fromCategories = Array.isArray(raw.categories)
    ? raw.categories.flatMap((c) => (Array.isArray(c.tags) ? c.tags : []))
    : [];
  const tags = flat.length ? flat : fromCategories;
  const unique = [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))];
  return {
    tags: unique,
    maxPerStudent: Number.isInteger(raw.maxPerStudent) && raw.maxPerStudent > 0 ? raw.maxPerStudent : 3,
    categories: Array.isArray(raw.categories) ? raw.categories : [],
  };
}

const loaded = loadVocabulary();

/** 20 个固定标签（顺序即词表顺序） */
export const VOCABULARY = Object.freeze(loaded.tags);
export const VOCAB_SET = new Set(VOCABULARY);
export const MAX_TAGS = loaded.maxPerStudent;
export const VOCAB_CATEGORIES = Object.freeze(loaded.categories);

if (VOCABULARY.length !== 20) {
  // 词表被改坏时早点炸，别等标签校验静默失败
  throw new Error(`shared/vocabulary.json 词表应为 20 个，实际 ${VOCABULARY.length} 个`);
}

/** 文本里出现这么多个不同标签，基本可以判定模型在复读词表/提示词，不是真的在选标签 */
const ECHO_THRESHOLD = 10;

/** 标签 → 词表类别（positive / attention / status） */
const CATEGORY_OF_TAG = new Map();
for (const group of VOCAB_CATEGORIES) {
  const key = typeof group.key === 'string' ? group.key.trim() : '';
  if (!key || !Array.isArray(group.tags)) continue;
  for (const tag of group.tags) {
    const label = String(tag).trim();
    if (label) CATEGORY_OF_TAG.set(label, key);
  }
}

/** 词表类别 key（词表里查不到的返回 null） */
export function tagCategoryKey(tag) {
  return typeof tag === 'string' ? (CATEGORY_OF_TAG.get(tag) ?? null) : null;
}

/**
 * 「非正向」类别：需关注 / 状态类。
 * 正向表现可以只凭「做得好」下结论；这两类必须有明确的问题描述做依据。
 */
const NON_POSITIVE_CATEGORIES = new Set(['attention', 'status']);

/**
 * 每个负面标签自己的判据：反馈原文命中该标签自己的说法才放行。
 *
 * 以前是「全文出现任一负面词就全放行」，于是「忘记带笔记本」能推出「粗心马虎」、
 * 「个别任务需要老师提醒、检查」能推出「主动性不足」——轻微提醒被翻译成重标签。
 * 判据写得偏窄：宁可漏判，也不乱扣帽子。
 */
export const NEGATIVE_TAG_CRITERIA = Object.freeze({
  // 上课说话/吵闹/走神才叫注意力，光"和同学说话"这种一笔带过不算
  注意力不集中: /(注意力不集中|不专注|不专心|不专一|分心|走神|开小差|东张西望|话[^，。；\n]{0,6}(多|吵)|(上课|课堂|和同学)[^，。；\n]{0,6}(说话|聊天|吵闹)|需要[^，。；\n]{0,6}提醒[^，。；\n]{0,6}(回到|集中|注意))/,
  // 要「反复错/漏/不检查」，忘带东西不算粗心
  粗心马虎: /(粗心|马虎|漏做|漏掉|写错|算错|看错|笔误|(不|没|忘(记)?)[^，。；\n]{0,2}检查)/,
  基础薄弱: /(基础[^，。；\n]{0,4}(薄弱|差)|底子[^，。；\n]{0,3}(薄|差)|跟不上|明显落后|比较弱|较弱|较差|比较差|能力[^，。；\n]{0,4}(弱|差)|(有待|需要|还需)[^，。；\n]{0,3}(加强|提高)|还不太行|不太行|比较(薄|弱))/,
  // 要「催/督促/依赖/自己不肯想」，只是"需要老师提醒、检查"不算
  主动性不足: /(催(促)?|督促|不主动|不太主动|不爱动脑|依赖老师|不肯自己|不愿自己|等老师|推一下就动|不太自己(思考|动手)|抵触[^，。；\n]{0,4}(思考|动手|尝试)|要老师[^，。；\n]{0,6}才)/,
  作业拖延: /(拖延|拖拉|拖沓|磨蹭|拖到|作业[^，。；\n]{0,4}(没|不)(做|写|交))/,
  畏难情绪: /(畏难|想放弃|放弃|气馁|抵触|抗拒|不敢(试|动手|下笔)|怕难)/,
  // 忘带笔记本 ≠ 记忆不牢，只认"记不住内容"
  记忆不牢: /(记不住|记不清|记不牢|没记住|遗忘|学过[^，。；\n]{0,3}就忘|记性(差|不好)|忘记(?!带|拿|做|交|写))/,
  缺乏自信: /(缺乏自信|不自信|没信心|不敢(说|答|举手|尝试))/,
  情绪波动: /(情绪[^，。；\n]{0,4}(波动|不稳|低落|不好)|闹情绪|发脾气)/,
  状态起伏: /(状态[^，。；\n]{0,4}(起伏|不稳)|忽好忽坏)/,
  瓶颈期: /(瓶颈|停滞|长时间[^，。；\n]{0,6}(没|没有)(进步|突破))/,
  适应期: /(适应期|不适应|刚(来|转来)|新生)/,
});

/** 这个负面标签在反馈原文里有没有它自己的依据（没有判据的一律不放行） */
export function hasTagEvidence(tag, text) {
  const pattern = NEGATIVE_TAG_CRITERIA[tag];
  if (!pattern) return false;
  return pattern.test(typeof text === 'string' ? text : '');
}

/**
 * 剔除没有依据的非正向标签（需关注 / 状态类），逐个标签判：
 * 该标签自己的判据没命中就丢掉；正向标签不受影响。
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
    const category = tagCategoryKey(tag);
    const nonPositive = Boolean(category && NON_POSITIVE_CATEGORIES.has(category));
    if (nonPositive && !hasTagEvidence(tag, feedbackText)) dropped.push(tag);
    else kept.push(tag);
  }
  return { tags: kept, dropped };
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
 * - 一次出现 >=10 个不同词表标签 ⇒ 视为复读词表，valid=false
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

/** 文本里是否出现了 >=10 个不同词表标签（模型复读词表/提示词的典型特征） */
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

/** 在文本里按出现顺序找词表标签；>=10 个不同标签视为复读词表，返回 null */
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
