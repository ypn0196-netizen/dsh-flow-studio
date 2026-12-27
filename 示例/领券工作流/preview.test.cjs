'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compile, workflow, resources, render, layers } = require('./preview.cjs');

test('只选中受影响项目，两个客户端可并行', () => {
  const p = compile();
  assert.deepEqual(p.affected, ['coupon-api','shop-web','admin-web','coupon-e2e']);
  assert.deepEqual(p.order, [['contract'],['shop','admin'],['regression']]);
});
test('同一输入驱动每个节点提示词、领取次数和断言', () => {
  const f = structuredClone(workflow);
  f.cases = [{ id: 'custom', limit: 3 }];
  const [s] = compile(f).scenarios;
  assert.ok(s.prompts.every(p => p.prompt.includes('第 4 次') && !p.prompt.includes('{{')));
  assert.deepEqual(s.steps.filter(x => x.action === 'claim').map(x => x.expectedStatus), [201,201,201,409]);
  assert.equal(s.steps.at(-1).expectedCount, 3);
});
test('管理端与接口可并行，写操作不能放入并行组', () => {
  const [s] = compile().scenarios;
  assert.deepEqual(s.stages.at(-1).map(x => x.action), ['checkAdmin','checkApi']);
  const f = structuredClone(workflow);
  f.e2e.steps[1].parallelGroup = 'mutations';
  assert.throws(() => compile(f), /并行组只允许独立的只读检查/);
});
test('缺少技能、工具或节点授权时标明原因', () => {
  const r = structuredClone(resources);
  delete r.skills['contract-review'];
  assert.throws(() => compile(workflow, r), /contract 缺少 Skill/);
  const offline = structuredClone(resources);
  offline.mcp['cases.read'].available = false;
  assert.throws(() => compile(workflow, offline), /regression 缺少可用 MCP 工具 cases.read/);
  const f = structuredClone(workflow);
  f.nodes[0].allow = [];
  assert.throws(() => compile(f), /未在节点允许列表/);
});
test('拒绝写入类工具、未绑定变量与循环依赖', () => {
  const f = structuredClone(workflow);
  f.nodes[3].allow.push('cases.delete');
  assert.throws(() => compile(f), /仅允许读取工具/);
  assert.throws(() => render('{{missing}}', {}), /未定义变量/);
  assert.throws(() => layers([{id:'a', needs:['b']},{id:'b', needs:['a']}]), /循环依赖/);
});
test('不允许删除超限断言、后台断言或清理步骤', () => {
  for (const action of ['checkAdmin','checkApi']) {
    const f = structuredClone(workflow);
    f.e2e.steps = f.e2e.steps.filter(x => x.action !== action);
    assert.throws(() => compile(f), /超限后缺少断言/);
  }
  const f = structuredClone(workflow);
  f.e2e.steps[2].expectedStatus = 201;
  assert.throws(() => compile(f), /超限步骤/);
  const g = structuredClone(workflow);
  delete g.e2e.finally;
  assert.throws(() => compile(g), /必须清理/);
});
