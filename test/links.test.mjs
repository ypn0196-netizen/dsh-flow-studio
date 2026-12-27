import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,readFile} from 'node:fs/promises'
import path from 'node:path'
import {createService,ownerRpc} from '../host/service.mjs'
import {typedResource} from '../shared/library.mjs'
import {blank,makeNode} from '../shared/defaults.mjs'
import {Store} from '../host/store.mjs'
await mkdir('.dev',{recursive:true})
const tmp=()=>mkdtemp(path.resolve('.dev/links-'))
function open(root,extra={}){
  const sidSet=['chatA','chatB','chatC','child-1']
  const ctx={workspaceRegistry:{list:()=>[{id:'shop',path:process.cwd(),title:'商城',sessionIds:sidSet.slice(0,2)},{id:'other',title:'其他工作区',path:path.resolve('client'),sessionIds:sidSet.slice(2)}]},sessionQuery:{readSession(){throw Error('不可读取对话正文')}}}
  const svc=createService({root,ctx,...extra})
  const call=(op,q={})=>svc.call('links.'+op,q)
  return {svc,call}
}
const docRef=item=>({id:item.id,version:item.version,stamp:item.stamp})
test('多对多绑定幂等、重启保留、解除和归档不互相影响',async t=>{
  const folder=await tmp()
  const {svc,call}=open(folder)
  t.after(()=>svc.close())
  const f=await call('create',{sid:'chatA',template:'blank',title:'会话专用工作流'})
  assert.equal((await svc.store.get(f.id)).document.projects[0].root,process.cwd())
  for(const sid of ['chatA','chatA','chatB'])await call('bind',{sid,flow:'coupon-flow'})
  assert.equal((await call('session',{sid:'chatA'})).flows.length,2)
  assert.equal((await call('byFlow',{flow:'coupon-flow'})).length,2)
  await svc.close()
  const next=open(folder)
  t.after(()=>next.svc.close())
  assert.equal((await next.call('counts')).find(i=>i.id==='chatA').count,2)
  await next.call('unlink',{sid:'chatB',flow:'coupon-flow'})
  assert.equal((await next.call('session',{sid:'chatB'})).flows.length,0)
  assert.equal((await next.call('byFlow',{flow:'coupon-flow'})).length,1)
  assert.equal((await next.svc.store.get('coupon-flow')).version,1)
  await next.svc.store.archive('coupon-flow',true)
  assert.equal((await next.call('counts')).find(i=>i.id==='chatA').count,1)
  await assert.rejects(next.call('bind',{sid:'chatC',flow:'coupon-flow'}),/归档/)
  await next.svc.store.archive('coupon-flow',false)
  assert.equal((await next.call('counts')).find(i=>i.id==='chatA').count,2)
})
test('1.1 历史智能体关联只补一次，用户解除后不被恢复',async t=>{
  const folder=await tmp(),store=new Store(folder)
  await store.ready
  const before={id:'run-123456-abc',flow:'coupon-flow',title:'旧版',started:100,ended:200,status:'passed',version:1,nodes:[{id:'agent',status:'passed',sessionId:'chatA'}]}
  await store.putRun(before)
  const old=await readFile(path.join(store.runDir(before.id),'run.json'),'utf8')
  const {svc,call}=open(folder)
  const data=await call('session',{sid:'chatA'})
  assert.equal(data.flows[0].reason,'node')
  assert.equal(data.flows[0].last.run,before.id)
  await call('unlink',{sid:'chatA',flow:'coupon-flow'});await svc.close()
  const next=open(folder)
  t.after(()=>next.svc.close())
  assert.deepEqual(await next.call('counts'),[])
  assert.equal(await readFile(path.join(store.runDir(before.id),'run.json'),'utf8'),old)
})
test('会话只保留引用关系，继承不复制正文、不会把过时资源传给新聊天',async t=>{
  const {svc,call}=open(await tmp())
  t.after(()=>svc.close())
  const item=await svc.call('library.save',{item:typedResource('doc','接口说明','不能显示原文标记\n\n只选第二段')})
  await call('used',{sid:'chatA',items:[{...docRef(item),section:1}],mode:'quote'})
  const data=await call('session',{sid:'chatA'})
  assert.equal(data.resources[0].section,1)
  assert.doesNotMatch(JSON.stringify(data),/不能显示原文标记|只选第二段/)
  await call('bind',{sid:'chatA',flow:'coupon-flow'})
  const opts={from:'chatA',sid:'chatC',flows:['coupon-flow'],resources:[data.resources[0].key]}
  assert.deepEqual(await call('inherit',opts),{flowCount:1,resourceCount:1})
  assert.deepEqual(await call('inherit',opts),{flowCount:0,resourceCount:0})
  const target=await call('session',{sid:'chatC'})
  assert.equal(target.flows[0].last,null);assert.equal(target.workspace,'other')
  assert.equal(target.resources[0].mode,'inherited')
  await call('removeResource',{sid:'chatC',id:item.id,section:1})
  assert.equal((await call('session',{sid:'chatC'})).resources.length,0)
  assert.equal((await call('session',{sid:'chatA'})).resources.length,1)
  const changed=await svc.call('library.save',{item:{...item,body:'新版内容'}})
  assert.equal((await call('session',{sid:'chatA'})).resources[0].stale,true)
  await assert.rejects(call('inherit',{...opts,sid:'chatB'}),/更新/)
  assert.equal((await call('session',{sid:'chatB'})).flows.length,0)
  await svc.call('library.archive',{id:item.id,version:changed.version})
  assert.doesNotMatch(JSON.stringify(await call('session',{sid:'chatA'})),/接口说明|新版内容/)
})
test('从聊天发起与智能体子会话自动关联，两个聊天的运行状态独立',async t=>{
  const adapter={
    rootsNow:()=>[{id:'shop',path:process.cwd(),title:'商城'}],
    inventory:async()=>({native:true,roots:[{id:'shop',path:process.cwd()}],tools:[],skills:[]}),
    ask:async({onSession})=>{await onSession('child-1');return {text:'OK'}}
  }
  const {svc,call}=open(await tmp(),{adapter})
  t.after(()=>svc.close())
  const doc=blank('代码检查')
  doc.projects[0].root=process.cwd()
  doc.nodes=[{...makeNode('agent','app'),title:'检查',blocks:['goal']}]
  await svc.store.save(doc,0)
  await call('bind',{sid:'chatB',flow:doc.id})
  const run=await svc.call('start',{id:doc.id,version:1,options:{confirmed:true,originSessionId:'chatA'}})
  await svc.runner.jobs.get(run.id)?.done
  const row=await svc.runner.status(run.id,true)
  assert.equal(row.status,'passed',row.error);assert.equal(row.originSessionId,'chatA')
  const rows=await call('byFlow',{flow:doc.id})
  assert.equal(rows.length,3)
  assert.equal(rows.find(l=>l.sid==='child-1').last.node,doc.nodes[0].id)
  assert.equal(rows.find(l=>l.sid==='chatA').last.run,run.id)
  assert.equal(rows.find(l=>l.sid==='chatB').last,null)
  await call('unlink',{sid:'chatA',flow:doc.id})
  assert.equal((await svc.runner.status(run.id,true)).originSessionId,'chatA')
})
test('拒绝越权、无效标识、未知会话与伪造继承来源',async t=>{
  const {svc,call}=open(await tmp())
  t.after(()=>svc.close())
  const rpc=ownerRpc(svc)
  for(const method of ['links.counts','links.bind','links.inherit','links.session','links.byFlow']){
    const result=await rpc(method,{sid:'chatA',flow:'coupon-flow'},new AbortController().signal,{principal:{kind:'guest'}})
    assert.equal(result.ok,false)
  }
  await assert.rejects(call('bind',{sid:'missing',flow:'coupon-flow'}),/会话已不可用/)
  await assert.rejects(call('bind',{sid:'chatA',flow:'../../secrets'}),/标识/)
  await assert.rejects(call('inherit',{sid:'chatB',from:'chatA',flows:['coupon-flow'],resources:[]}),/已变化/)
  await assert.rejects(svc.call('start',{id:'coupon-flow',version:1,options:{originSessionId:'missing'}}),/会话已不可用/)
  assert.deepEqual(await call('counts'),[])
})
