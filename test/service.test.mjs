import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises'
import {setTimeout as sleep} from 'node:timers/promises'
import {execFileSync} from 'node:child_process'
import path from 'node:path'
import {Store,replaceAtomic} from '../host/store.mjs'
import {createService,ownerRpc} from '../host/service.mjs'
import {nativeRpc} from '../client/api.mjs'
import {Runner} from '../host/runner.mjs'
import {harnessAdapter} from '../host/harness.mjs'
import {inspectProject,readProjectFile,detectLinks} from '../host/projects.mjs'
import {demo,blank,makeNode} from '../shared/defaults.mjs'
import {plan} from '../shared/plan.mjs'
await mkdir('.dev',{recursive:true})
const root=()=>mkdtemp(path.resolve('.dev/unit-'))
test('保存断点清单期间不会暴露尚不可读取的暂停状态',async()=>{
  const service=createService({root:await root()})
  const d=blank();d.nodes[0].kind='gate'
  const put=service.store.putRun.bind(service.store)
  let allow,entered
  const blocked=new Promise(resolve=>{allow=resolve})
  const writing=new Promise(resolve=>{entered=resolve})
  service.store.putRun=async row=>{
    if(row.status==='waiting'){entered();await blocked}
    return put(row)
  }
  try{
    const current=await service.runner.start(d,1)
    await writing
    assert.equal((await service.runner.status(current.id)).status,'running')
    allow()
    await wait(service.runner,current.id,'waiting')
    assert.equal((await service.store.getRun(current.id)).status,'waiting')
    service.runner.control(current.id,'approve','确认')
    await wait(service.runner,current.id,'passed')
  }finally{allow();await service.close()}
})
test('Windows 临时文件占用会重试，其他错误立即报告',async()=>{
  let attempts=0
  await replaceAtomic('a','b',async()=>{if(++attempts<3)throw Object.assign(Error('in use'),{code:'EPERM'})})
  assert.equal(attempts,3)
  await assert.rejects(replaceAtomic('a','b',async()=>{throw Object.assign(Error('full'),{code:'ENOSPC'})}),/full/)
})
async function wait(runner,id,expected){
  for(let i=0;i<150;i++){
    const result=await runner.status(id,true)
    if(result.status===expected)return result
    await sleep(20)
  }
  throw Error('未进入预期状态 '+expected)
}
test('工作流乐观锁、多窗口冲突和历史版本',async()=>{
  const dir=await root(),store=new Store(dir)
  const first=await store.get('coupon-flow')
  const a={...first.document,title:'第一份'},b={...first.document,title:'第二份'}
  const results=await Promise.allSettled([store.save(a,1),new Store(dir).save(b,1)])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.equal((await store.get('coupon-flow',1)).document.title,demo().title)
  assert.equal((await store.get('coupon-flow')).version,2)
  await assert.rejects(store.get('../credentials'),/无效标识/)
  await assert.rejects(store.archive('coupon-flow',true),/至少保留/)
})
test('RPC 仅接受所有者，并分段传输大文档',async()=>{
  const service=createService({root:await root()}),receive=ownerRpc(service),owner={principal:{kind:'owner'}},sig=new AbortController().signal
  const denied=await receive('list',{principal:owner.principal},sig,{principal:{kind:'guest'}})
  assert.equal(denied.ok,false)
  const rpc=nativeRpc({connection:{rpc:{call:(c,m,p,s)=>receive(m,p,s,owner)}}})
  const d=blank()
  d.blocks[0].body='回归'.repeat(90000)
  await rpc('save',{document:d,version:0})
  assert.equal((await rpc('get',{id:d.id})).document.blocks[0].body.length,180000)
  const start=await receive('begin',{method:'save'},sig,owner)
  assert.equal((await receive('append',{ticket:start.value,offset:0,text:'a'},sig,{principal:{kind:'owner'}})).ok,false)
  await service.close()
})
test('只读取已选项目材料，识别包依赖与 OpenAPI 消费，拒绝越界文件',async()=>{
  const dir=await root()
  const a=path.join(dir,'api'),b=path.join(dir,'web')
  await mkdir(a);await mkdir(b)
  await writeFile(path.join(a,'package.json'),'{"name":"@demo/contract"}')
  await writeFile(path.join(b,'package.json'),'{"dependencies":{"@demo/contract":"1.0.0"}}')
  await writeFile(path.join(a,'spec.json'),'{"openapi":"3.1.0","paths":{"/catalog/items":{}}}')
  await writeFile(path.join(b,'http.js'),'fetch("/catalog/items")')
  await writeFile(path.join(a,'.env'),'SECRET=ignore')
  const roots=[{path:a,title:'api'},{path:b,title:'web'}]
  await assert.rejects(readProjectFile(a,'.env'),/不允许/)
  await assert.rejects(readProjectFile(a,'../web/http.js'),/不允许/)
  const d=blank()
  d.projects=[{id:'api',name:'后端',files:['spec.json'],root:a,depends:[]},{id:'web',name:'前端',files:['http.js'],root:b,depends:[]}]
  const links=await detectLinks(d,roots)
  assert.equal(links.suggestions[0].evidence.length,2)
  d.projects[1].depends=['api'];d.nodes[0].project='web'
  d.nodes[0].instruction='{{projects.api.files.0.text}} 和 {{files.0.text}}'
  const s=createService({root:path.join(dir,'state'),roots})
  const preview=await s.call('resolve',{document:d,node:'start'})
  assert.match(preview.text,/openapi/);assert.match(preview.text,/fetch/)
  await s.close()
})
test('人工检查的答复会传入下游，未确认不执行',async()=>{
  const service=createService({root:await root()})
  const d=blank()
  d.nodes[0].kind='gate'
  d.nodes.push({...makeNode('compose','app'),id:'publish',needs:['start'],instruction:'答复 {{steps.start.text}}'})
  const run=await service.runner.start(d,1)
  const paused=await wait(service.runner,run.id,'waiting')
  assert.equal(paused.nodes[1].status,'pending')
  assert.throws(()=>service.runner.control(run.id,'continue'),/确认/)
  service.runner.control(run.id,'approve','先联调')
  const done=await wait(service.runner,run.id,'passed')
  assert.equal(done.nodes[1].text,'答复 先联调')
  await service.close()
})
test('暂停时取消不会执行后续动作，失败只阻断下游',async()=>{
  const service=createService({root:await root()})
  const d=blank()
  d.nodes.push({...makeNode('compose','app'),id:'two',needs:['start']})
  const current=await service.runner.start(d,1,{step:true})
  await wait(service.runner,current.id,'waiting')
  service.runner.control(current.id,'cancel')
  const stopped=await wait(service.runner,current.id,'cancelled')
  assert.equal(stopped.nodes[1].status,'cancelled')
  await service.close()
  d.nodes[0].schema={type:'integer'}
  d.nodes.push({...makeNode('compose','app'),id:'other',instruction:'其他分支'})
  const item=await service.runner.start(d,1)
  const done=await wait(service.runner,item.id,'failed')
  assert.deepEqual(done.nodes.map(n=>n.status),['failed','passed','blocked'])
  await service.close()
})
test('离线样本从不调用真实 MCP，参数结果能传给下游',async()=>{
  const d=blank()
  d.nodes=[{...makeNode('mcp','app'),id:'sample',tool:'mcp__fixture__count',replay:true},
    {...makeNode('compose','app'),id:'view',needs:['sample'],instruction:'数量 {{steps.sample.value.n}}'}]
  d.replays={mcp__fixture__count:{created:1234,result:{value:{n:3},text:'3'}}}
  const runner=new Runner(new Store(await root()),harnessAdapter(null))
  const run=await runner.start(d,1)
  const row=await wait(runner,run.id,'passed')
  assert.equal(row.nodes[1].text,'数量 3');assert.equal(row.nodes[0].replay,true)
  await runner.close()
})
test('确认和只读边界在宿主层强制生效',async()=>{
  const d=blank()
  const dir=await root()
  d.projects[0].root=dir;d.nodes[0].kind='agent'
  const inventory={native:true,roots:[{path:dir}],tools:[],skills:[]}
  const runner=new Runner(new Store(dir),{inventory:async()=>inventory})
  await assert.rejects(runner.start(d,1),/请先确认/)
  d.projects[0].readOnly=true;d.nodes[0].mode='write'
  assert.match(plan(d,inventory).errors[0].message,/只读参考/)
  await runner.close()
})
