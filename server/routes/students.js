/**
 * 学生卡片 CRUD（技术方案 §5 / §6.5）。
 * 拖动换栏 = PATCH {weekday, sort}；只给 weekday 时自动追加到目标栏末尾。
 */
import { badRequest, notFound, parseOrThrow } from '../lib/errors.js';
import {
  idParamSchema,
  studentCreateSchema,
  studentDeleteSchema,
  studentPatchSchema,
  studentTagsPatchSchema,
} from '../lib/schemas.js';
import { MAX_TAGS, VOCAB_SET } from '../lib/tags.js';

export default async function studentRoutes(app) {
  const repo = app.students;
  const auth = { preHandler: app.authenticate };

  app.get('/students', auth, async (req) => {
    const raw = req.query?.weekday;
    const weekday = raw === undefined ? undefined : Number(raw);
    return repo.list({
      weekday: Number.isInteger(weekday) && weekday >= 1 && weekday <= 7 ? weekday : undefined,
    });
  });

  app.get('/students/:id', auth, async (req) => {
    const { id } = parseOrThrow(idParamSchema, req.params, '路径参数');
    return repo.mustGet(id);
  });

  app.post('/students', auth, async (req, reply) => {
    const payload = parseOrThrow(studentCreateSchema, req.body, '学生参数');
    const student = repo.create({
      name: payload.name,
      school: payload.school?.trim() ? payload.school.trim() : null,
      weekday: payload.weekday,
    });
    reply.code(201);
    return student;
  });

  app.patch('/students/:id', auth, async (req) => {
    const { id } = parseOrThrow(idParamSchema, req.params, '路径参数');
    const payload = parseOrThrow(studentPatchSchema, req.body, '学生参数');
    // 空字符串统一落成 NULL，避免前端把 '' 当成有效学校
    const patch = { ...payload };
    if (Object.prototype.hasOwnProperty.call(payload, 'school')) {
      patch.school = payload.school?.trim() ? payload.school.trim() : null;
    }
    const updated = repo.update(id, patch);
    if (!updated) throw notFound('学生不存在');
    return updated;
  });

  app.delete('/students/:id', auth, async (req) => {
    const { id } = parseOrThrow(idParamSchema, req.params, '路径参数');
    parseOrThrow(studentDeleteSchema, req.body, '删除确认');
    const deleted = repo.remove(id);
    if (!deleted) throw notFound('学生不存在');
    return { ok: true, deleted };
  });

  /**
   * 手动设置标签（老师勾选，模型给不出标签时的兜底）。
   * 词表外标签 → 400；去重；超 MAX_TAGS 截断；空数组＝清空；
   * 成功后 tags_at 落库、tags_source='manual'，返回学生 DTO。
   */
  app.patch('/students/:id/tags', auth, async (req) => {
    const { id } = parseOrThrow(idParamSchema, req.params, '路径参数');
    const payload = parseOrThrow(studentTagsPatchSchema, req.body, '标签参数');
    repo.mustGet(id);

    const tags = [];
    const invalid = [];
    for (const raw of payload.tags) {
      const tag = raw.trim();
      if (!tag) continue;
      if (!VOCAB_SET.has(tag)) {
        if (!invalid.includes(tag)) invalid.push(tag);
        continue;
      }
      if (!tags.includes(tag)) tags.push(tag);
    }

    if (invalid.length) {
      throw badRequest(
        `标签不在词表内：${invalid.join('、')}`,
        'VALIDATION_ERROR',
        { invalid_tags: invalid },
      );
    }

    return repo.setTagsManual(id, tags.slice(0, MAX_TAGS));
  });
}
