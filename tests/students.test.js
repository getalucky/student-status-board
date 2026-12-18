import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createTestApp, resetData } from './helpers/harness.js';
import { openDatabase } from '../server/db.js';

let ctx;

test.before(async () => {
  ctx = await createTestApp();
  const res = await ctx.login();
  assert.equal(res.statusCode, 200, '测试前置登录应成功');
});

test.beforeEach(() => {
  resetData(ctx.app);
});

test.after(async () => {
  await ctx.cleanup();
});

const post = (url, payload) => ctx.client.call('POST', url, payload);
const patch = (url, payload) => ctx.client.call('PATCH', url, payload);
const del = (url, payload) => ctx.client.call('DELETE', url, payload);

test('创建学生：姓名必填，学校可空，weekday 1-7', async () => {
  const res = await post('/api/students', { name: ' 张三 ', weekday: 1 });
  assert.equal(res.statusCode, 201);
  const student = res.json();
  assert.equal(student.name, '张三');
  assert.equal(student.school, null);
  assert.equal(student.weekday, 1);
  assert.deepEqual(student.tags, []);
  assert.ok(student.id > 0);
  assert.ok(student.sort > 0);
});

test('创建学生：参数校验（姓名空 / weekday 越界 / 缺 weekday）', async () => {
  for (const payload of [
    { name: '', weekday: 1 },
    { name: '   ', weekday: 1 },
    { name: '李四', weekday: 0 },
    { name: '李四', weekday: 8 },
    { name: '李四', weekday: 2.5 },
    { name: '李四' },
  ]) {
    const res = await post('/api/students', payload);
    assert.equal(res.statusCode, 400, `payload=${JSON.stringify(payload)}`);
    assert.equal(res.json().error, 'VALIDATION_ERROR');
  }
});

test('列表：按 weekday 升序、同栏按 sort 升序', async () => {
  await post('/api/students', { name: '周三生', weekday: 3 });
  await post('/api/students', { name: '周一A', weekday: 1 });
  await post('/api/students', { name: '周一B', weekday: 1 });

  const res = await ctx.client.call('GET', '/api/students');
  assert.equal(res.statusCode, 200);
  const list = res.json();
  assert.deepEqual(
    list.map((s) => `${s.weekday}:${s.name}`),
    ['1:周一A', '1:周一B', '3:周三生'],
  );
  // 同栏内 sort 递增
  const monday = list.filter((s) => s.weekday === 1);
  assert.ok(monday[0].sort < monday[1].sort);

  // 可选 weekday 过滤
  const filtered = await ctx.client.call('GET', '/api/students?weekday=3');
  assert.equal(filtered.json().length, 1);
});

test('编辑：姓名/学校局部更新，未传字段不动', async () => {
  const created = (await post('/api/students', { name: '王五', school: '实验小学', weekday: 2 })).json();

  const res = await patch(`/api/students/${created.id}`, { name: '王五五' });
  assert.equal(res.statusCode, 200);
  const updated = res.json();
  assert.equal(updated.name, '王五五');
  assert.equal(updated.school, '实验小学');
  assert.equal(updated.weekday, 2);

  const cleared = await patch(`/api/students/${created.id}`, { school: null });
  assert.equal(cleared.json().school, null);

  const bad = await patch(`/api/students/${created.id}`, {});
  assert.equal(bad.statusCode, 400);
});

test('改星期：未带 sort 时自动追加到目标栏末尾', async () => {
  const a = (await post('/api/students', { name: 'A', weekday: 1 })).json();
  const target1 = (await post('/api/students', { name: '目标1', weekday: 4 })).json();
  const target2 = (await post('/api/students', { name: '目标2', weekday: 4 })).json();
  assert.ok(target2.sort > target1.sort);

  const moved = await patch(`/api/students/${a.id}`, { weekday: 4 });
  assert.equal(moved.statusCode, 200);
  assert.equal(moved.json().weekday, 4);
  assert.ok(moved.json().sort > target2.sort, '应追加到周四末尾');

  const list = (await ctx.client.call('GET', '/api/students?weekday=4')).json();
  assert.deepEqual(list.map((s) => s.name), ['目标1', '目标2', 'A']);
});

test('拖动换栏：显式 weekday + sort（取前后中点）直接生效', async () => {
  const a = (await post('/api/students', { name: '甲', weekday: 1 })).json();
  const b = (await post('/api/students', { name: '乙', weekday: 1 })).json();
  const c = (await post('/api/students', { name: '丙', weekday: 1 })).json();

  // 把丙拖到甲和乙中间：sort 取两者中点
  const mid = (a.sort + b.sort) / 2;
  const res = await patch(`/api/students/${c.id}`, { weekday: 1, sort: mid });
  assert.equal(res.statusCode, 200);

  const list = (await ctx.client.call('GET', '/api/students?weekday=1')).json();
  assert.deepEqual(list.map((s) => s.name), ['甲', '丙', '乙']);
});

test('详情：不存在返回 404', async () => {
  const res = await ctx.client.call('GET', '/api/students/999999');
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error, 'NOT_FOUND');
});

test('删除：必须 confirm:true，否则 400', async () => {
  const created = (await post('/api/students', { name: '待删', weekday: 5 })).json();

  const noConfirm = await del(`/api/students/${created.id}`, {});
  assert.equal(noConfirm.statusCode, 400);
  assert.equal(noConfirm.json().error, 'VALIDATION_ERROR');

  const falseConfirm = await del(`/api/students/${created.id}`, { confirm: false });
  assert.equal(falseConfirm.statusCode, 400);

  // 还在
  assert.equal((await ctx.client.call('GET', `/api/students/${created.id}`)).statusCode, 200);
});

test('删除：事务级联删掉反馈与生成历史', async () => {
  const created = (await post('/api/students', { name: '小明', weekday: 6 })).json();
  const other = (await post('/api/students', { name: '小红', weekday: 6 })).json();

  // 直接通过 repo 造数据（生成历史不依赖 LLM）
  ctx.app.students.addFeedback(created.id, { content: '本周表现不错', happenedAt: Date.now() });
  ctx.app.students.addFeedback(created.id, { content: '作业有点拖拉', happenedAt: Date.now() });
  ctx.app.students.addGeneration(created.id, { content: '家长反馈草稿一', weeks: 1 });
  ctx.app.students.addGeneration(created.id, { content: '家长反馈草稿二', weeks: 2 });
  ctx.app.students.addFeedback(other.id, { content: '别的孩子的记录', happenedAt: Date.now() });

  const res = await del(`/api/students/${created.id}`, { confirm: true });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().deleted, { student: 1, feedbacks: 2, generations: 2 });

  // 学生没了
  assert.equal((await ctx.client.call('GET', `/api/students/${created.id}`)).statusCode, 404);
  // 级联删干净
  assert.equal(ctx.app.db.prepare('SELECT COUNT(*) n FROM feedbacks WHERE student_id = ?').get(created.id).n, 0);
  assert.equal(ctx.app.db.prepare('SELECT COUNT(*) n FROM generations WHERE student_id = ?').get(created.id).n, 0);
  // 别的学生数据不受影响
  assert.equal(ctx.app.db.prepare('SELECT COUNT(*) n FROM feedbacks WHERE student_id = ?').get(other.id).n, 1);
});

test('删除不存在的学生：404', async () => {
  const res = await del('/api/students/999999', { confirm: true });
  assert.equal(res.statusCode, 404);
});

// ---------------- 手动标签 PATCH /students/:id/tags ----------------

const patchTags = (id, tags) => ctx.client.call('PATCH', `/api/students/${id}/tags`, { tags });

test('手动设置标签：合法设置、tags_at 落库、tags_source=manual', async () => {
  const created = (await post('/api/students', { name: '手动标签', weekday: 3 })).json();
  assert.equal(created.tags_source, 'auto');
  assert.deepEqual(created.tags, []);

  const res = await patchTags(created.id, ['进步明显', '专注度高']);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.deepEqual(body.tags, ['进步明显', '专注度高']);
  assert.equal(body.tags_source, 'manual');
  assert.ok(body.tags_at > 0, 'tags_at 必须落库');

  const detail = (await ctx.client.call('GET', `/api/students/${created.id}`)).json();
  assert.deepEqual(detail.tags, ['进步明显', '专注度高']);
  assert.equal(detail.tags_source, 'manual');
  assert.equal(detail.tags_at, body.tags_at);
});

test('手动设置标签：词表外标签 → 400 VALIDATION_ERROR，列出具体标签', async () => {
  const created = (await post('/api/students', { name: '词表外', weekday: 3 })).json();
  const res = await patchTags(created.id, ['进步明显', '瞎编标签', '另一个瞎编']);
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error, 'VALIDATION_ERROR');
  assert.match(res.json().message, /瞎编标签/);
  assert.match(res.json().message, /另一个瞎编/);

  const detail = (await ctx.client.call('GET', `/api/students/${created.id}`)).json();
  assert.deepEqual(detail.tags, [], '被拒绝时不落库');
  assert.equal(detail.tags_source, 'auto');
});

test('手动设置标签：去重、超过 3 个截断', async () => {
  const created = (await post('/api/students', { name: '截断', weekday: 3 })).json();

  const deduped = await patchTags(created.id, ['进步明显', '进步明显', '  专注度高  ']);
  assert.equal(deduped.statusCode, 200);
  assert.deepEqual(deduped.json().tags, ['进步明显', '专注度高']);

  const truncated = await patchTags(created.id, ['进步明显', '专注度高', '作业认真', '书写工整']);
  assert.equal(truncated.statusCode, 200);
  assert.deepEqual(truncated.json().tags, ['进步明显', '专注度高', '作业认真']);
});

test('手动设置标签：空数组＝清空', async () => {
  const created = (await post('/api/students', { name: '清空', weekday: 3 })).json();
  await patchTags(created.id, ['进步明显']);
  const cleared = await patchTags(created.id, []);
  assert.equal(cleared.statusCode, 200);
  assert.deepEqual(cleared.json().tags, []);
  assert.equal(cleared.json().tags_source, 'manual');
});

test('手动设置标签：学生不存在 404、未登录 401、body 不合法 400', async () => {
  const missing = await patchTags(999999, ['进步明显']);
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().error, 'NOT_FOUND');

  const created = (await post('/api/students', { name: '鉴权', weekday: 3 })).json();
  const noTags = await ctx.client.call('PATCH', `/api/students/${created.id}/tags`, {});
  assert.equal(noTags.statusCode, 400);
  assert.equal(noTags.json().error, 'VALIDATION_ERROR');

  const saved = ctx.client.cookie;
  ctx.client.cookie = null;
  const unauthorized = await ctx.client.call('PATCH', `/api/students/${created.id}/tags`, {
    tags: ['进步明显'],
  });
  assert.equal(unauthorized.statusCode, 401);
  ctx.client.cookie = saved;
});

// ---------------- 老库迁移 ----------------

test('迁移：老库（无 tags_source、user_version 0）打开后补列并默认 auto', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ssb-migrate-'));
  const dbPath = path.join(dir, 'legacy.db');
  try {
    const legacy = new Database(dbPath);
    legacy.exec(`
      CREATE TABLE students (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        name       TEXT NOT NULL,
        school     TEXT,
        weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
        sort       REAL NOT NULL DEFAULT 0,
        tags_json  TEXT NOT NULL DEFAULT '[]',
        tags_at    INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO students (name, weekday, tags_json, tags_at, created_at, updated_at)
      VALUES ('老学生', 2, '["状态稳定"]', 1700000000000, 1, 1);
    `);
    legacy.close();

    const db = openDatabase(dbPath);
    try {
      const columns = db.pragma('table_info(students)').map((column) => column.name);
      assert.ok(columns.includes('tags_source'), '老库应补上 tags_source 列');
      assert.equal(Number(db.pragma('user_version', { simple: true })), 1);

      const row = db.prepare('SELECT * FROM students').get();
      assert.equal(row.tags_source, 'auto', '老数据默认 auto');
      assert.equal(row.name, '老学生');
      assert.deepEqual(JSON.parse(row.tags_json), ['状态稳定']);
      assert.equal(Number(row.tags_at), 1_700_000_000_000);
    } finally {
      db.close();
    }

    // 再打开一次：迁移幂等，不重复 ALTER
    const again = openDatabase(dbPath);
    try {
      assert.equal(Number(again.pragma('user_version', { simple: true })), 1);
      const columns = again.pragma('table_info(students)').map((column) => column.name);
      assert.equal(columns.filter((name) => name === 'tags_source').length, 1);
    } finally {
      again.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('迁移：新库建表即带 tags_source 且 user_version=1', () => {
  const db = openDatabase(':memory:');
  try {
    const columns = db.pragma('table_info(students)').map((column) => column.name);
    assert.ok(columns.includes('tags_source'));
    assert.equal(Number(db.pragma('user_version', { simple: true })), 1);
    db.prepare(
      'INSERT INTO students (name, weekday, created_at, updated_at) VALUES (?, ?, ?, ?)',
    ).run('新学生', 1, 1, 1);
    const row = db.prepare('SELECT * FROM students').get();
    assert.equal(row.tags_source, 'auto');
  } finally {
    db.close();
  }
});
