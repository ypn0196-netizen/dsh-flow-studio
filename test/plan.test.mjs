import {test} from 'node:test'
import assert from 'node:assert/strict'
import {demo,blank,makeNode} from '../shared/defaults.mjs'
import {checkDocument,plan,checkSuite,parallelStages,expandSteps,layers,origins} from '../shared/plan.mjs'
import {compose,render,matches,requirements,cleanText,scrub,lookup} from '../shared/template.mjs'
import {parseResult} from '../host/runner.mjs'
import {junit,reportHtml} from '../host/report.mjs'
test('数据类型保留，未绑定变量与原型链不可读取，外部文本只替换一轮',()=>{
  const data={input:{n:2,hidden:'{{input.n}}'}}
  assert.deepEqual(render({a:'{{input.n}}',b:['{{input.hidden}}']},data),{a:2,b:['{{input.n}}']})
  assert.throws(()=>render('{{input.missing}}',data),/未绑定变量/)
  assert.equal(lookup({},'toString'),undefined);assert.equal(lookup({},'__proto__'),undefined)
  assert.equal(matches('input.n >= 2',data),true)
  assert.equal(matches('!input.n',data),false)
  assert.throws(()=>matches('process.exit()',data),/条件格式/)
})
test('项目专用片段覆盖、条件、嵌套与循环检测',()=>{
  const d=demo(),n=d.nodes[0]
  d.blocks[0].overrides={'coupon-api':'限制 {{input.limit}}'}
  d.blocks[1].body='{{>goal}} 渲染'
  d.blocks[2].when='input.limit < 2'
  const p=compose(d,n)
  assert.match(p.text,/限制 2 渲染/);assert.doesNotMatch(p.text,/修改位置/)
  d.blocks[1].body='{{>rules}}';assert.match(plan(d).errors[0].message,/循环/)
})
test('项目依赖筛选、运行至节点及循环拦截',()=>{
  const d=demo()
  assert.deepEqual(plan(d).rows,[['contract'],['shop','admin'],['verify']])
  assert.deepEqual(plan(d,{}, {target:'admin'}).rows,[['contract'],['admin']])
  assert.deepEqual(plan(d,{}, {impact:'coupon-e2e'}).rows.at(-1),['verify'])
  d.nodes[0].needs=['shop'];assert.throws(()=>layers(d.nodes),/循环/)
  d.nodes[0].needs=['missing'];assert.match(plan(d).errors[0].message,/不存在的依赖/)
})
test('自动选中与排除、组合环境和工具依赖',()=>{
  const d=demo(),n=d.nodes[1]
  d.skills[0].autoMatch='shop-web,不存在的关键词'
  assert.deepEqual(requirements(d,n).automatic,['contract-review'])
  n.excludeSkills=['contract-review']
  assert.deepEqual(requirements(d,n).skills,['ui-integration'])
  d.skills[1].requires=['mcp__catalog__read']
  assert.match(plan(d).errors[0].message,/未授权/)
  d.presets[0].tools=d.skills[1].requires
  assert.match(plan(d).errors[0].message,/未发现可用/)
  assert.equal(plan(d,{tools:[{name:d.skills[1].requires[0]}]}).errors.length,0)
  d.environment='production';assert.match(plan(d).errors[0].message,/环境/)
})
test('拒绝误接下游结果和未登记的项目材料',()=>{
  const d=demo()
  d.nodes[0].instruction='{{steps.shop.text}}';assert.match(plan(d).errors[0].message,/上游/)
  d.nodes[0].instruction='{{projects.admin-web.rule}}';assert.match(plan(d).errors[0].message,/依赖/)
  d.nodes[0].instruction='{{git.diff}}';assert.match(plan(d).errors[0].message,/目录/)
})
test('信息完整性及标识符限制',()=>{
  const d=demo()
  assert.doesNotThrow(()=>checkDocument(d))
  d.nodes[0].id='../shell';assert.throws(()=>checkDocument(d),/标识/)
  const e=demo();delete e.projects[0].files;assert.throws(()=>checkDocument(e),/缺少列表/)
  const f=demo();f.suites[0].steps[1].op='executeJavaScript';assert.throws(()=>checkDocument(f),/无效的测试/)
  const g=demo();g.nodes[1].needs.push('absent');assert.ok(plan(g).errors.length)
})
test('场景预检阻止跨站误操作、冲突写入和子流程递归',()=>{
  const d=demo(),s=d.suites[0]
  checkSuite(d,s)
  assert.throws(()=>parallelStages([{op:'request',method:'POST',parallel:'A'}]),/只读/)
  assert.throws(()=>parallelStages([{op:'extract',parallel:'A',save:'x'},{op:'extract',parallel:'A',save:'x'}]),/相同变量/)
  s.origins=['https://example.org'];assert.throws(()=>origins(s),/不能连接/)
  s.origins=[];s.steps[0].path='http://127.0.0.1:4321';assert.throws(()=>checkSuite(d,s),/先登记/)
  d.subflows[0].steps=[{op:'include',flow:d.subflows[0].id}]
  assert.throws(()=>expandSteps(d,s.steps),/循环/)
})
test('JSON Schema 输出和失败报告转义',()=>{
  const schema={type:'object',required:['n'],properties:{n:{type:'integer'}}}
  assert.equal(parseResult('{"n":4}',schema).n,4)
  assert.throws(()=>parseResult('{"n":"4"}',schema),/结构校验/)
  assert.throws(()=>parseResult('no',schema),/有效的 JSON/)
  const r={title:'<script>payload</script>',status:'failed',nodes:[{title:'A',status:'failed',error:'"bad" & x'}],started:0,ended:20}
  assert.doesNotMatch(reportHtml(r),/<script>/);assert.match(junit(r),/&quot;bad&quot; &amp; x/)
  assert.equal(scrub({password:'abc'}).password,'[隐藏]')
  const syntheticKey='sk-'+'sample'.repeat(4)
  assert(!cleanText('Authorization: Bearer '+syntheticKey).includes(syntheticKey))
})
