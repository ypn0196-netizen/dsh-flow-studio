'use strict';
const workflow = require('./workflow.json');
const resources = require('./resources.json');
const assert = require('node:assert/strict');

// A finite, local template language. A whole-variable reference preserves the type.
function render(text, vars) {
  assert.equal(typeof text, 'string', '模板必须是文本');
  const get = key => {
    assert.ok(Object.hasOwn(vars, key) && vars[key] !== undefined, '未定义变量 ' + key);
    return vars[key];
  };
  const full = text.match(/^{{(\w+)}}$/);
  return full ? get(full[1]) : text.replace(/{{(\w+)}}/g, (_, k) => String(get(k)));
}
function affectedProjects(start, projects) {
  assert.ok(Object.hasOwn(projects, start), '找不到变更项目 ' + start);
  const affected = new Set([start]);
  for (const selected of affected) {
    for (const [id, project] of Object.entries(projects)) {
      for (const upstream of project.uses) {
        assert.ok(Object.hasOwn(projects, upstream), id + ' 引用了未知项目 ' + upstream);
        if (upstream === selected) affected.add(id);
      }
    }
  }
  return [...affected];
}
function layers(nodes) {
  const pending = new Map(nodes.map(n => [n.id, n]));
  assert.equal(pending.size, nodes.length, '节点名称重复');
  for (const n of nodes) for (const d of n.needs) {
    assert.ok(pending.has(d), n.id + ' 引用了未知节点 ' + d);
  }
  const result = [];
  while (pending.size) {
    const ready = [...pending.values()].filter(n => n.needs.every(k => !pending.has(k)));
    assert.ok(ready.length, '存在循环依赖 ' + [...pending.keys()].join(', '));
    result.push(ready.map(n => n.id));
    for (const n of ready) pending.delete(n.id);
  }
  return result;
}
function compile(flow = workflow, inventory = resources) {
  const affected = affectedProjects(flow.change.project, inventory.projects);
  const nodes = flow.nodes.filter(n => affected.includes(n.project));
  const order = layers(nodes);
  for (const project of affected) {
    assert.ok(nodes.some(n => n.project === project), '受影响的项目缺少节点 ' + project);
  }
  for (const n of nodes) {
    const skill = inventory.skills[n.skill];
    assert.ok(Object.hasOwn(inventory.skills, n.skill), n.id + ' 缺少 Skill ' + n.skill);
    for (const tool of skill.tools) {
      assert.ok(n.allow.includes(tool), n.id + ' 所需工具未在节点允许列表中 ' + tool);
    }
    for (const tool of n.allow) {
      const capability = inventory.mcp[tool];
      assert.ok(capability?.available, n.id + ' 缺少可用 MCP 工具 ' + tool);
      assert.equal(capability.access, 'read', n.id + ' 示例仅允许读取工具 ' + tool);
    }
  }
  assert.ok(flow.cases.length, '测试矩阵不能为空');
  assert.equal(new Set(flow.cases.map(c => c.id)).size, flow.cases.length, '用例 ID 重复');
  assert.equal(flow.e2e.setup, 'createCampaign', '不支持的准备步骤');
  assert.equal(flow.e2e.finally, 'deleteCampaign', '必须清理活动数据');
  const scenarios = flow.cases.map(c => {
    assert.match(c.id, /^[A-Za-z0-9_-]+$/, '用例 ID 格式不合法');
    assert.ok(Number.isSafeInteger(c.limit) && c.limit >= 1 && c.limit <= 20, '限领数量须为 1 到 20 的整数');
    const base = { limit: c.limit, attempt: c.limit + 1, endpoint: flow.change.endpoint };
    const prompts = nodes.map(n => {
      const scope = { ...base, project: n.project, rule: inventory.projects[n.project].rule };
      const instruction = n.prompt.map(key => {
        assert.ok(Object.hasOwn(flow.blocks, key), n.id + ' 缺少提示词片段 ' + key);
        return render(flow.blocks[key], scope);
      }).join('\n');
      const skill = inventory.skills[n.skill];
      return { node: n.id, project: n.project, skill: n.skill + '@' + skill.revision,
        source: skill.source, tools: n.allow, prompt: instruction };
    });
    const steps = [];
    for (const raw of flow.e2e.steps) {
      const step = Object.fromEntries(Object.entries(raw).map(([k, v]) =>
        [k, typeof v === 'string' ? render(v, base) : v]));
      assert.ok(['openShop', 'claim', 'checkAdmin', 'checkApi'].includes(step.action),
        '未知 E2E 动作 ' + step.action);
      const times = step.repeat ?? 1;
      assert.ok(Number.isInteger(times) && times > 0 && times <= 20, '重复次数超出范围');
      if (step.action === 'claim') assert.ok([201, 409].includes(step.expectedStatus), '缺少有效领取状态码');
      if (step.action.startsWith('check')) assert.ok(Number.isInteger(step.expectedCount), '必须提供期望计数');
      delete step.repeat;
      for (let i = 0; i < times; i++) steps.push({ ...step });
    }
    assert.equal(steps[0]?.action, 'openShop', '请先打开用户端');
    const claims = steps.filter(s => s.action === 'claim');
    assert.equal(claims.length, c.limit + 1, '必须包含限额内领取和超限领取');
    assert.ok(claims.slice(0, -1).every(s => s.expectedStatus === 201) &&
      claims.at(-1).expectedStatus === 409, '超限步骤不可省略或改成成功');
    const lastClaim = steps.findLastIndex(s => s.action === 'claim');
    for (const action of ['checkAdmin', 'checkApi']) {
      assert.ok(steps.slice(lastClaim + 1).some(s => s.action === action),
        '超限后缺少断言 ' + action);
    }
    // Only adjacent read-only checks may share a parallel group.
    const stages = [], seen = new Set();
    for (const step of steps) {
      const group = step.parallelGroup;
      if (group !== undefined) {
        assert.ok(typeof group === 'string' && group.length > 0, '并行组名不能为空');
        assert.ok(['checkApi', 'checkAdmin'].includes(step.action), '并行组只允许独立的只读检查');
        const last = stages.at(-1);
        if (last && last[0].parallelGroup === group) {
          assert.ok(!last.some(x => x.action === step.action), '不能并行操作同一个核验对象');
          last.push(step);
          continue;
        }
        assert.ok(!seen.has(group), '同一并行组的步骤必须相邻');
        seen.add(group);
      }
      stages.push([step]);
    }
    return { ...c, prompts, steps, stages };
  });
  return { name: flow.name, affected, order, scenarios };
}
if (require.main === module) {
  try {
    const plan = compile();
    console.log(plan.name + '（本地预检，不调用 DSH 或 MCP）');
    console.log('影响项目  ' + plan.affected.join(' / '));
    console.log('运行顺序  ' + plan.order.map(g => g.join(' + ')).join(' → '));
    for (const c of plan.scenarios) {
      console.log('\n用例 ' + c.id + ' · 限领 ' + c.limit + ' 张');
      for (const n of c.prompts) {
        console.log('\n[' + n.node + '] ' + n.project + ' | ' + n.skill + ' (' + n.source + ') | ' + n.tools.join(', '));
        console.log(n.prompt);
      }
      const stages = c.stages.map(group => group.map(s => s.action +
        (s.expectedStatus ? '(' + s.expectedStatus + ')' : '')).join(' + '));
      console.log('\nE2E  ' + [workflow.e2e.setup, ...stages, workflow.e2e.finally].join(' → '));
    }
  } catch (e) { console.error('预检失败：' + e.message); process.exitCode = 1; }
}
module.exports = { compile, workflow, resources, render, layers };
