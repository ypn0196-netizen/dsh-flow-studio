import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdir,mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createService} from '../host/service.mjs'
import {installContextHooks} from '../host/context.mjs'
import {CONTEXT_KIND} from '../shared/context.mjs'
import {typedResource} from '../shared/library.mjs'

const prompt=(body,title='发布约定')=>({type:'prompt',id:randomUUID(),title,body})
const ref=({key,rev})=>({key,rev})
const message=(kind='user',principal='owner')=>({role:'user',id:randomUUID(),source:{kind,rpcId:randomUUID(),principal:{kind:principal}},
  content:[{type:'text',text:'本轮任务'}]})
const context=messages=>messages.filter(m=>m.source?.kind===CONTEXT_KIND)
const payload=messages=>context(messages).flatMap(m=>m.content.flatMap(part=>{
  const data=part.text?.match(/<flow-context>\s*([\s\S]*?)\s*<\/flow-context>/)?.[1]
  return data?JSON.parse(data):[]
}))
const bodies=messages=>payload(messages).map(part=>part.原文)
const assertSent=(messages,body)=>assert.ok(bodies(messages).includes(body),'expected the exact prompt in the current turn')
const assertSilent=messages=>assert.deepEqual(context(messages),[])

async function fixture(t){
  const directory=await mkdtemp(path.join(tmpdir(),'dsh-prompt-policy-'))
  const root=path.join(directory,'data')
  const other=path.join(directory,'other')
  await mkdir(other)
  let service
  t.after(async()=>{
    try{await service?.close()}
    finally{await rm(directory,{recursive:true,force:true})}
  })
  const workspaces=[{id:'primary',path:directory,title:'主项目',sessionIds:['chat','peer']},
    {id:'secondary',path:other,title:'另一项目',sessionIds:['other','copy']}]
  function open(){
    const handlers=new Map()
    const agents=new Map()
    const ctx={workspaceRegistry:{list:()=>workspaces},on:(name,fn)=>handlers.set(name,fn),logger:{warn:message=>assert.fail(message)}}
    service=createService({root,ctx})
    installContextHooks(ctx,service.chat)
    function current(sid){
      if(!agents.has(sid)){
        const history=[]
        agents.set(sid,{agent:{id:sid,session:{id:sid,deriveMessages:()=>history}},history})
      }
      return agents.get(sid)
    }
    const rpc=(op,q={},sid='chat')=>service.call('context.'+op,{sid,...q})
    const list=async(sid='chat')=>(await rpc('list',{},sid)).items
    const save=async(spec,q={},sid='chat')=>{
      const preview=await rpc('preview',{spec,scope:q.scope,targetWorkspace:q.targetWorkspace},sid)
      const result=await rpc('save',{spec:preview.spec,digest:preview.digest,rev:preview.previous?.rev,mode:'auto',...q},sid)
      return result.items.find(item=>item.key===preview.key)
    }
    const favorite=async(body,title='收藏的发布约定')=>{
      const item=await service.call('library.save',{item:typedResource('prompt',title,body)})
      return {type:'library',id:item.id}
    }
    const compress=(sid='chat')=>{current(sid).history.length=0}
    const commit=(messages,sid='chat')=>{
      const {agent,history}=current(sid)
      for(const data of messages){
        handlers.get('session/event')(agent.session,{type:'user/message',data})
        history.push(data)
      }
    }
    let turn=0
    const send=async({sid='chat',messages=[message()],kind='enter',signal=new AbortController().signal,commit:durable=true}={})=>{
      const {agent}=current(sid)
      const result=await handlers.get('agent/pre-step')({agent,signal,turn:++turn},async()=>({kind,messages}))
      if(durable&&kind==='enter'&&!signal.aborted)commit(result.messages,sid)
      return result.messages
    }
    return {rpc,list,save,favorite,compress,commit,send,service}
  }
  const restart=async()=>{await service.close();service=undefined;return open()}
  return {...open(),restart}
}

test('new inline and favorite prompts default to once, and only the durable event delivers them',async t=>{
  const {favorite,save,list,send,commit,compress}=await fixture(t)
  const direct='发布前检查接口兼容性。',saved='发布前检查缓存降级路径。'
  await save(prompt(direct))
  await save(await favorite(saved))
  const status=async()=>(await list()).map(row=>[row.policy,row.delivered])
  assert.deepEqual(await status(),[['once',false],['once',false]])

  const uncommitted=await send({commit:false})
  assertSent(uncommitted,direct);assertSent(uncommitted,saved)
  assert.deepEqual(await status(),[['once',false],['once',false]])
  const retry=await send({commit:false})
  assertSent(retry,direct);assertSent(retry,saved)
  commit(retry)
  assert.deepEqual(await status(),[['once',true],['once',true]])
  assertSilent(await send())
  compress()
  assertSilent(await send())
})

test('1.4.0 keeps consumed prompts quiet and never promotes overflow after removal or restart',async t=>{
  const {save,service,restart}=await fixture(t)
  const one=await save(prompt('甲'.repeat(2000),'先做一次'))
  await save(prompt('乙'.repeat(2000),'第二项'))
  await save(prompt('丙'.repeat(2000),'旧版溢出项'))
  const db=service.links.db
  db.exec("UPDATE context_sources SET spec=json_remove(spec,'$._index.policy','$._index.promptStamp') WHERE sid='chat'")
  db.prepare("UPDATE context_sources SET status='reused',used=1 WHERE rev=?").run(one.rev)
  const upgraded=await restart()
  const rows=await upgraded.list()
  assert.deepEqual(rows.map(r=>[r.policy,r.delivered]),[['once',true],['once',false],['lazy',false]])
  assert.deepEqual(bodies(await upgraded.send()),['乙'.repeat(2000)])
  await upgraded.rpc('drop',ref(rows[0]))
  assert.equal((await upgraded.list()).at(-1).policy,'lazy')
  assertSilent(await upgraded.send())
  assertSilent(await (await restart()).send())
})

test('metadata edits in flight retain the old receipt; new text and manual resends reject stale receipts',async t=>{
  const {save,send,list,commit}=await fixture(t)
  const spec=prompt('开场说明本轮目标。')
  await save(spec)
  const pending=await send({commit:false})
  const renamed={...spec,title:'修改标题'}
  await save(renamed,{aliases:['导览']})
  commit(pending)
  assert.equal((await list())[0].delivered,true)
  assertSilent(await send())
  await save(renamed,{rearm:true})
  commit(pending)
  assert.equal((await list())[0].delivered,false)
  const changed={...renamed,body:'新的正文'}
  await save(changed)
  commit(pending)
  assert.deepEqual(bodies(await send()),[changed.body])
  await assert.rejects(save(changed,{policy:'invalid'}),/发送方式/)
})

test('mixed legacy and new full prompts share the per-message budget',async t=>{
  const {save,list}=await fixture(t)
  await save(prompt('甲'.repeat(15000)),{policy:'every'})
  await assert.rejects(save(prompt('乙'.repeat(1100)),{mode:'always'}),/16,000/)
  assert.equal((await list()).length,1)
})

test('a completed prompt never returns as a title or catalog hint in the following turn',async t=>{
  const {save,send,rpc,service}=await fixture(t)
  const phrase='请先介绍你使用的模型'
  await save(prompt(phrase,phrase))
  assert.equal(JSON.stringify(await send()).split(phrase).length-1,1)
  assert(!JSON.stringify(await send()).includes(phrase))
  const counts=(await service.call('links.counts')).find(r=>r.id==='chat')
  assert.equal(counts.auto,0);assert.equal(counts.promptPending,0)
  assert.equal((await rpc('list')).active,0)
  assert.deepEqual((await rpc('usage')).items,[])
})

test('retain sends no reminder while its body is visible and every sends the full body each turn',async t=>{
  const {save,send,compress}=await fixture(t)
  const retain='变更支付接口前先核对重试边界。'
  const every='每次响应都写出证据摘要。'
  await save(prompt(retain),{policy:'retain'})
  assertSent(await send(),retain)
  assertSilent(await send())
  compress()
  assertSent(await send(),retain)
  assertSilent(await send())

  await save(prompt(every),{policy:'every'})
  for(let i=0;i<3;i++){
    const messages=await send()
    assertSent(messages,every)
    assert.deepEqual(bodies(messages),[every])
  }
  compress()
  const compressed=await send()
  assertSent(compressed,retain);assertSent(compressed,every)
})

test('metadata keeps once and retain delivery, while revised bodies and explicit rearming can be delivered',async t=>{
  const {save,list,send,compress}=await fixture(t)
  const once=prompt('首先检查失败日志。','日志准则')
  const retain=prompt('保留根因分析。','复盘准则')
  await save(once,{policy:'once'})
  await save(retain,{policy:'retain'})
  await send()

  await save(once,{aliases:['排障'],scene:'回归失败',policy:'once'})
  await save(retain,{aliases:['排障复盘'],scene:'恢复后复盘',policy:'retain'})
  assert.equal((await list()).find(row=>row.title===once.title).delivered,true)
  assertSilent(await send())

  const updated={...once,body:'首先检查失败日志和采样范围。'}
  await save(updated,{aliases:['排障'],scene:'回归失败',policy:'once'})
  assert.equal((await list()).find(row=>row.title===once.title).delivered,false)
  assert.deepEqual(bodies(await send()),[updated.body])
  assertSilent(await send())

  const revisedRetain={...retain,body:'保留根因分析和证据来源。'}
  await save(revisedRetain,{policy:'retain'})
  assert.deepEqual(bodies(await send()),[revisedRetain.body])
  assertSilent(await send())

  await save(updated,{policy:'once',rearm:true})
  assert.equal((await list()).find(row=>row.title===once.title).delivered,false)
  assert.deepEqual(bodies(await send()),[updated.body])
  compress()
  assert.deepEqual(bodies(await send()),[revisedRetain.body])
})

test('pause, guest, tool and rejected turns cannot deliver a prompt',async t=>{
  const {rpc,list,save,send}=await fixture(t)
  const body='提交前检查变更清单。'
  await save(prompt(body))
  await rpc('pause',{paused:true})
  assertSilent(await send())
  await rpc('pause',{paused:false})
  for(const options of [{messages:[message('user','guest')]},{messages:[message('tool')]},
    {messages:[]},{kind:'reject'},{signal:AbortSignal.abort()}]){
    assertSilent(await send(options))
    assert.equal((await list())[0].delivered,false)
  }
  assertSent(await send(),body)
  assert.equal((await list())[0].delivered,true)
})

test('changed or archived favorite sources stay out of the model until the owner verifies them',async t=>{
  const {service,favorite,save,send,list,compress}=await fixture(t)
  const changed=await favorite('已经预览的历史约定。','修订规则')
  const archived=await favorite('即将移至回收站的历史约定。','归档规则')
  await save(changed,{policy:'retain'})
  await save(archived,{policy:'once'})
  const record=await service.call('library.read',{id:changed.id})
  const replaced='未由所有者核对的新规则。'
  await service.call('library.save',{item:{...record,body:replaced}})
  const current=await service.call('library.read',{id:archived.id})
  await service.call('library.archive',{id:archived.id,version:current.version})
  assertSilent(await send())
  assert.ok((await list()).every(row=>!row.delivered))
  await save(changed,{policy:'retain'})
  assert.deepEqual(bodies(await send()),[replaced])
  compress()
  assert.deepEqual(bodies(await send()),[replaced])
})

test('inherited defaults and copied sets retain their policy and track once per destination through restart',async t=>{
  const {rpc,save,list,send,restart}=await fixture(t)
  const global='所有工作区先检查服务状态。'
  const project='本项目还需核对集成测试。'
  const copyOnce='部署脚本执行前检查权限。'
  const copyRetain='始终考虑灰度发布。'
  const copyEvery='每轮注明影响范围。'
  await save(prompt(global,'全局检查'),{scope:'global',policy:'once'})
  await save(prompt(project,'项目专用检查'),{scope:'project',targetWorkspace:'primary',policy:'once'})
  const rows=[await save(prompt(copyOnce,'组合单次'),{policy:'once'}),
    await save(prompt(copyRetain,'组合保留'),{policy:'retain'}),await save(prompt(copyEvery,'组合每轮'),{policy:'every'})]
  const first=await send()
  for(const body of [global,project,copyOnce,copyRetain,copyEvery])assertSent(first,body)
  const onceState=async(read,sid)=>(await read(sid)).filter(row=>row.policy==='once').map(row=>[row.title,row.delivered])
  assert.deepEqual(await onceState(list,'chat'),[['全局检查',true],['项目专用检查',true],['组合单次',true]])
  assert.deepEqual(await onceState(list,'peer'),[['全局检查',false],['项目专用检查',false]])

  const {id,rev}=await rpc('setSave',{name:'发布检查',items:rows.map(ref)})
  const preview=await rpc('setPreview',{id,rev},'copy')
  await rpc('setApply',{id,rev,linkedOnly:false,items:preview.items.map(item=>({key:item.key,previous:item.existing?.rev??null}))},'copy')
  const copied=(await list('copy')).filter(row=>row.scope==='session')
  assert.deepEqual(copied.map(row=>row.policy),['once','retain','every'])
  assert.equal(copied[0].delivered,false)
  const firstCopy=await send({sid:'copy'})
  for(const body of [global,copyOnce,copyRetain,copyEvery])assertSent(firstCopy,body)
  assert.ok(!bodies(firstCopy).includes(project))
  assert.deepEqual(bodies(await send({sid:'copy'})),[copyEvery])

  const reopened=await restart()
  assert.deepEqual(await onceState(reopened.list,'chat'),[['全局检查',true],['项目专用检查',true],['组合单次',true]])
  assert.deepEqual(await onceState(reopened.list,'copy'),[['全局检查',true],['组合单次',true]])
  const afterRestart=await reopened.send({sid:'copy'})
  assert.deepEqual(new Set(bodies(afterRestart)),new Set([copyRetain,copyEvery]))
  const fresh=await reopened.send({sid:'peer'})
  assert.deepEqual(new Set(bodies(fresh)),new Set([global,project]))
})

test('inline prompts of 2,201 and 16,000 characters obey the same delivery policies',async t=>{
  const {save,send,compress}=await fixture(t)
  for(const [length,policy,sid] of [[2201,'once','chat'],[16000,'retain','peer'],[16000,'every','other']]){
    const start='遵循发布校验流程。\n'
    const end='最后核对记录。'
    const body=start+'规'.repeat(length-start.length-end.length)+end
    await save(prompt(body),{policy},sid)
    assertSent(await send({sid}),body)
    if(policy==='every')assertSent(await send({sid}),body)
    else assertSilent(await send({sid}))
    compress(sid)
    if(policy==='once')assertSilent(await send({sid}))
    else assertSent(await send({sid}),body)
  }
})
