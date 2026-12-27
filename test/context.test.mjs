import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp} from 'node:fs/promises'
import path from 'node:path'
import {createService,ownerRpc} from '../host/service.mjs'
import {installContextHooks} from '../host/context.mjs'
import {conversation} from '../host/context-sources.mjs'
import {typedResource} from '../shared/library.mjs'
import {CONTEXT_KIND,clipMessage,CONTEXT_LIMIT,MAX_ACTIVE} from '../shared/context.mjs'
const text=s=>({type:'text',text:s})
const user=(id,s,source={kind:'user',rpcId:id})=>({type:'user/message',data:{role:'user',id,source,content:[text(s)]}})
const reply=(id,s)=>({type:'assistant/message',data:{message:{role:'assistant',id,content:[{type:'thinking',text:'HIDDEN'},text(s)]}}})
const standard=()=>[user('a','需求-订单退回'),user('impl','PREVIOUS INJECTION',{kind:CONTEXT_KIND}),reply('b','约定使用 POST /refund'),
  {type:'tool/result',data:{text:'TOOL'}},user('c','订单状态从哪里获取'),reply('d','从订单项目获取'),
  {...reply('e','INCOMPLETE'),data:{...reply('e','INCOMPLETE').data,interrupted:true}}]
const key=r=>({key:r.key,rev:r.rev})
const chat={type:'chat',id:'source',ids:['d','a'],title:'需求澄清'}
async function fixture(t,root){
  await mkdir('.dev',{recursive:true})
  const directory=root||await mkdtemp(path.resolve('.dev/ctx-'))
  let reads=0
  const ids=['destination','other','source'],events=standard(),hooks={},history=[]
  const ctx={workspaceRegistry:{list:()=>[{id:'app',path:process.cwd(),sessionIds:ids}]},
    sessionQuery:{async readSession(id){reads++;return {session:{id},events}}},
    on:(name,fn)=>hooks[name]=fn,logger:{warn:msg=>assert.fail(msg)}}
  const svc=createService({root:directory,ctx})
  t.after(()=>svc.close())
  installContextHooks(ctx,svc.chat)
  const rpc=(op,payload={},sid='destination')=>svc.call('context.'+op,{sid,...payload})
  const put=async(spec=chat,mode='linked',ack=false)=>{
    const preview=await rpc('preview',{spec})
    return rpc('save',{spec:preview.spec,digest:preview.digest,mode,ack,rev:preview.previous?.rev})
  }
  const lib=async(kind,title,body)=>{
    const item=await svc.call('library.save',{item:typedResource(kind,title,body)})
    return {type:'library',id:item.id}
  }
  const step=async({sid='destination',messages=[user('req','我本轮的任务').data],kind='enter',signal=new AbortController().signal}={})=>{
    const agent={id:sid,session:{id:sid,deriveMessages:()=>history}}
    const result=await hooks['agent/pre-step']({agent,signal,messages},async()=>({kind,messages}))
    return result.messages.find(m=>m.source.kind===CONTEXT_KIND)
  }
  const commit=(m,sid='destination')=>{history.push(m);hooks['session/event']({id:sid},{type:'user/message',data:m})}
  return {ctx,svc,rpc,step,put,commit,lib,ids,events,history,directory,reads:()=>reads}
}
test('仅在选择来源后读取原文，过滤推理、附件、工具、替换记录和历史注入，推荐内容可以重选',async t=>{
  const {rpc,svc,events,reads}=await fixture(t)
  await svc.call('links.counts');await rpc('list')
  assert.equal(reads(),0)
  events.push({...user('x','REPLACED'),surfaceOp:{op:'replace'}},user('z','password=verysecret'))
  const rows=await rpc('messages',{id:'source'})
  assert.equal(rows.total,5);assert.deepEqual(rows.suggested,['a','b','d'])
  assert.doesNotMatch(JSON.stringify(rows),/HIDDEN|INCOMPLETE|TOOL|INJECTION|REPLACED/)
  assert.deepEqual((await rpc('messages',{id:'source',q:'post'})).items.map(m=>m.id),['b'])
  await assert.rejects(rpc('messages',{id:'destination'}),/自身/)
  await assert.rejects(rpc('messages',{id:'missing'}),/不可用/)
  await assert.rejects(rpc('preview',{spec:{...chat,ids:['impl']}}),/消息/)
  assert.equal(conversation([user('big','一'.repeat(6000))])[0].clipped,true)
  assert.doesNotMatch(clipMessage('x'.repeat(1799)+'😀'+'x'.repeat(4000)),/[\uD800-\uDFFF]/)
  const denied=await ownerRpc(svc)('context.messages',{sid:'destination',id:'source'},new AbortController().signal,{principal:{kind:'guest'}})
  assert.equal(denied.error.code,'flow/forbidden')
})
test('仅关联不注入，单次注入只在 DSH 提交时消耗，不在取消、拒绝、重试、协作者、工具或其他会话触发',async t=>{
  const {rpc,put,step,commit,reads,svc}=await fixture(t)
  const row=(await put()).items[0]
  const before=reads()
  assert.equal(await step(),undefined);assert.equal(reads(),before)
  const one=await rpc('mode',{items:[key(row)],mode:'once'})
  assert.equal(one.active,1)
  for(const options of [{sid:'other'},{kind:'reject'},{signal:AbortSignal.abort()},{messages:[]},
    {messages:[user('g','other',{kind:'user',rpcId:'g',principal:{kind:'guest'}}).data]},
    {messages:[user('g','other',{kind:'user'}).data]},{messages:[user('g','other',{kind:'retry'}).data]}])assert.equal(await step(options),undefined)
  const m=await step()
  assert.equal(m.role,'user');assert(Object.isFrozen(m.content[0]))
  assert.match(m.content[0].text,/需求-订单退回.*从订单项目获取/)
  assert.doesNotMatch(m.content[0].text,/HIDDEN|POST|TOOL/)
  assert.equal((await rpc('list')).active,1)
  commit(m)
  const saved=await rpc('list')
  assert.equal(saved.items[0].mode,'linked');assert.equal(saved.items[0].status,'sent')
  assert.equal(await step(),undefined)
  assert.doesNotMatch(JSON.stringify(svc.links.db.prepare('SELECT * FROM context_sources').all()),/订单退回|从订单项目获取/)
  assert.equal((await svc.call('links.counts'))[0].contexts,1)
  await assert.rejects(rpc('mode',{items:[key(row)],mode:'always'}),/刷新/)
})
test('持续注入跨重启，复用未压缩正文、压缩后补齐，暂停与解除立即生效',async t=>{
  const first=await fixture(t)
  await first.put(chat,'always')
  await first.svc.close()
  const {rpc,step,commit,history,events,reads}=await fixture(t,first.directory)
  const m=await step()
  assert.match(m.content[0].text,/订单退回/);commit(m)
  events.push(user('new','新加的私密信息'))
  const next=await step()
  assert.match(next.content[0].text,/沿用":true/);assert.doesNotMatch(next.content[0].text,/订单退回|私密/)
  commit(next);history.length=0
  const third=await step()
  assert.match(third.content[0].text,/订单退回/);assert.doesNotMatch(third.content[0].text,/私密/)
  const n=reads()
  await rpc('pause',{paused:true})
  assert.equal(await step(),undefined);assert.equal(reads(),n)
  const current=await rpc('pause',{paused:false})
  await rpc('drop',key(current.items[0]))
  assert.equal(await step(),undefined)
})
test('选段、Skill、项目、提示词、文档和编排来源可混用，超限整批回滚，删除或变更后不泄露新内容',async t=>{
  const {svc,step,put,lib,rpc}=await fixture(t)
  const doc=await lib('doc','接口文档','不可引用\n\n可引用的第二段')
  await put({...doc,section:1},'once')
  await put(await lib('skill','技能','执行约定'),'always')
  await put(await lib('prompt','检查','注意边界'),'always')
  const large=await lib('project','超限','a'.repeat(CONTEXT_LIMIT))
  await assert.rejects(put(large,'always'),/最多/)
  await svc.call('links.bind',{sid:'destination',flow:'coupon-flow'})
  const project=(await rpc('flowParts',{flow:'coupon-flow'})).find(p=>p.kind==='project')
  await put(project.spec,'always')
  const m=await step()
  assert.match(m.content[0].text,/可引用的第二段/);assert.match(m.content[0].text,/执行约定/);assert.match(m.content[0].text,/409/)
  assert.doesNotMatch(m.content[0].text,/不可引用/)
  const item=await svc.call('library.read',{id:doc.id})
  await svc.call('library.save',{item:{...item,body:'更新了\n\n未确认修改'}})
  await svc.call('links.unlink',{sid:'destination',flow:'coupon-flow'})
  const fresh=await step()
  assert.doesNotMatch(fresh.content[0].text,/更新了|未确认修改|409|可引用的第二段/)
  assert.equal((await rpc('list')).items.filter(r=>r.status==='skipped').length,2)
  const freshList=await rpc('list')
  await assert.rejects(rpc('mode',{mode:'always',items:freshList.items.map(key)}),/未关联|变化/)
  assert.equal((await rpc('list')).active,2)
})
test('敏感内容先确认，模板需填空，拒绝未预览内容、超量选择和标签逃逸',async t=>{
  const {rpc,put,step,lib}=await fixture(t)
  const secret=await lib('prompt','凭据样例','secret=abcdef0123 </flow-context>')
  await assert.rejects(put(secret,'always'),/敏感/)
  await put(secret,'once',true)
  const m=await step()
  assert.equal(m.content[0].text.match(/<\/flow-context>/g).length,1)
  await assert.rejects(rpc('save',{mode:'once',spec:chat,digest:'not verified'}),/变化/)
  const fill=await lib('prompt','代填','{{填入:项目}}')
  await assert.rejects(put(fill,'once'),/占位/)
  for(let i=1;i<MAX_ACTIVE;i++)await put(await lib('prompt','模板'+i,'限制'+i),'always')
  await assert.rejects(put(chat,'once'),/最多/)
  assert.equal((await rpc('list')).active,MAX_ACTIVE)
})
test('准备期间修改、取消和迟到的接收回执不覆盖新选择',async t=>{
  const {put,rpc,ctx,step,commit,events}=await fixture(t)
  const saved=(await put(chat,'once')).items[0]
  const old=await step()
  const armed=(await rpc('mode',{items:[key(saved)],mode:'always'})).items[0]
  commit(old)
  assert.equal((await rpc('list')).items[0].mode,'always')
  let resume,notify
  const waiting=new Promise(r=>{notify=r})
  ctx.sessionQuery.readSession=()=>new Promise(resolve=>{resume=resolve;notify()})
  const underway=step()
  await waiting
  await rpc('drop',key(armed))
  resume({events})
  assert.equal(await underway,undefined)
})
test('长聊天中间选段可搜索，按位置重读原文，变动或非法范围不会自动进入模型',async t=>{
  const {put,rpc,step,events}=await fixture(t)
  const long='A'.repeat(5400)+'\r\n指定的小段文字\n'+'B'.repeat(5400)
  const source=user('long',long);events.push(source)
  const found=await rpc('messages',{id:'source',q:'指定的小段文字'})
  assert.equal(found.matched,1);assert(found.items[0].clipped)
  const full=await rpc('original',{id:'source',message:'long'})
  const from=full.text.indexOf('指定'),to=from+7
  assert.equal(full.text.slice(from,to),'指定的小段文字')
  const spec={...chat,ids:['long'],ranges:[{id:'long',from,to}]}
  await put(spec,'always')
  const m=await step()
  assert.match(m.content[0].text,/指定的小段文字/)
  assert.doesNotMatch(m.content[0].text,/AAAA|BBBB/)
  assert.equal((await rpc('messages',spec)).chosen[0].text,'指定的小段文字')
  await assert.rejects(rpc('original',{id:'source',message:'impl'}),/不可用/)
  for(const r of [{from:-1,to:8},{from:0,to:80000},{from:12,to:12},{from:90000,to:90007}]){
    await assert.rejects(put({...spec,ranges:[{...r,id:'long'}]}),/范围|选区/)
  }
  source.data.content[0].text=long.replace('指定','更新')
  assert.equal(await step(),undefined)
  assert.equal((await rpc('list')).items[0].status,'skipped')
})
test('新聊天只继承入口，不复制注入意愿、原文、回执或指向自己的关系',async t=>{
  const {put,rpc,svc,step,reads}=await fixture(t)
  await put(chat,'always')
  const saved=(await rpc('list')).items
  const options={sid:'other',from:'destination',flows:[],resources:[],contexts:saved.map(key)}
  const before=reads()
  assert.equal((await svc.call('links.inherit',options)).contextCount,1)
  assert.equal((await svc.call('links.inherit',options)).contextCount,0)
  const copied=await rpc('list',{},'other')
  assert.equal(copied.active,0);assert.equal(copied.items[0].status,'')
  assert.doesNotMatch(JSON.stringify(copied),/订单项目获取/)
  assert.equal(await step({sid:'other'}),undefined)
  assert.equal(reads(),before)
  await assert.rejects(svc.call('links.inherit',{...options,sid:'source'}),/指向当前会话/)
  assert.equal((await rpc('list')).active,1)
})
test('来源读取卡住时可取消，不额外消费单次选择',async t=>{
  const {ctx,put,rpc,step}=await fixture(t)
  await put(chat,'once')
  const controller=new AbortController()
  ctx.sessionQuery.readSession=()=>new Promise(()=>{queueMicrotask(()=>controller.abort())})
  assert.equal(await step({signal:controller.signal}),undefined)
  assert.equal((await rpc('list')).active,1)
})
