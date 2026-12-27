import {test} from 'node:test'
import assert from 'node:assert/strict'
import {evaluatePrompts,makeRepair} from '../shared/assist.mjs'
import {plan} from '../shared/plan.mjs'
import {demo,makeNode} from '../shared/defaults.mjs'
test('同一批样本对比提示词版本，输出缺失项、禁词和估算值',()=>{
  const d=demo(),latest=structuredClone(d)
  latest.blocks[0].body='已修改，数量 {{input.limit}}'
  const [a,b]=evaluatePrompts(latest,d,'goal','shop-web',[
    {inputs:{limit:4},contains:['4 张'],excludes:['已修改']},
    {inputs:{limit:8},contains:['数量 8']}
  ])
  assert(a.before.passed&&!a.after.passed&&a.after.errors.length===2)
  assert(!b.before.passed&&b.after.passed&&b.after.tokens>0)
})
test('生成修复草稿保留断言，只跑原失败项，写入前需人工确认',()=>{
  const d=demo()
  for(const p of d.projects)p.root='/sample'
  d.suites[0].baseURL='https://example.test'
  const before=structuredClone(d)
  const repair=makeRepair(d,{id:'verify',report:{cases:[{status:'failed',id:'configured',steps:[],network:[]}]}},{id:'run-1'},'shop-web')
  assert.deepEqual(d,before)
  assert.deepEqual(repair.nodes.map(n=>n.kind),['agent','gate','agent','e2e'])
  assert.deepEqual(repair.suites[0].steps,before.suites[0].steps)
  assert.deepEqual(repair.suites[0].cases.map(c=>c.id),['configured'])
  assert.equal(repair.nodes[0].mode,'read')
  assert.equal(repair.nodes[2].mode,'write')
  assert.deepEqual(plan(repair,{native:true,roots:[{path:'/sample'}]}).errors,[])
})
test('已确认的跨项目引用和按条件应用的片段不误报',()=>{
  const d=demo()
  d.blocks[0].body='{{projects.coupon-api.rule}}'
  d.blocks[0].when='project.id == "shop-web"'
  assert.deepEqual(plan(d).errors,[])
})
