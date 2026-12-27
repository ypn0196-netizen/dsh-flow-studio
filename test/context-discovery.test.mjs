import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {mkdir,mkdtemp} from 'node:fs/promises'
import {createService} from '../host/service.mjs'
import {installContextHooks} from '../host/context.mjs'
import {CATALOG_KIND,CONTEXT_KIND} from '../shared/context.mjs'
import {typedResource} from '../shared/library.mjs'

const skill=n=>({type:'skill',workspace:'origin',id:'resource-'+n})
const prompt=(body,title='约定')=>({type:'prompt',id:randomUUID(),title,body})
const user=(value,kind='owner')=>({role:'user',id:randomUUID(),content:[{type:'text',text:value}],
  source:{kind:'user',rpcId:randomUUID(),principal:{kind}}})
const callSignal=()=>new AbortController().signal
const ref=({key,rev})=>({key,rev})
const data=arr=>arr.find(m=>m.source.kind===CATALOG_KIND)?.content[0].text||''
async function make(t){
  await mkdir('.dev',{recursive:true})
  const root=await mkdtemp(path.resolve('.dev/resources-'))
  const other=path.join(root,'other')
  await mkdir(other)
  const history=[],hooks={},loaded=[],events=[]
  const names=Array.from({length:55},(_,i)=>'resource-'+i)
  let tool,reads=0
  const agent={id:'chat',session:{id:'chat',deriveMessages:()=>history}}
  const ctx={agents:{get:id=>id==='chat'?agent:undefined},workspaceRegistry:{list:()=>[
    {id:'origin',title:'回调服务',path:root,sessionIds:['archive']},
    {id:'destination',title:'当前应用',path:other,sessionIds:['chat','elsewhere']}]},
    tools:{register:value=>tool=value},
    skills:{
      async list(){return names.map(name=>({name,description:'定义 '+name,invocation:{modelInvocable:true,userInvocable:true}}))},
      async get(name,{cwd,scope}){
        loaded.push({name,cwd,scope})
        return {name,content:'BODY_ONLY_'+name+' '+(cwd===root?'RIGHT':'OTHER'),description:'用途 '+name,
          invocation:{modelInvocable:true,userInvocable:true},source:'project-dsh',provider:'filesystem',resourceBase:{kind:'directory',path:cwd}}
      }},
    sessionQuery:{async readSession(id){reads++;return {session:{id},events}}},
    on:(k,v)=>hooks[k]=v,logger:{warn:msg=>assert.fail(msg)}}
  const service=createService({root,ctx})
  t.after(()=>service.close())
  installContextHooks(ctx,service.chat)
  const rpc=(op,q={},sid='chat')=>service.call('context.'+op,{sid,...q})
  const lib=async(body,kind='doc',name='说明')=>({type:'library',id:(await service.call('library.save',{item:typedResource(kind,name,body)})).id})
  const add=async(spec,q={})=>{
    const p=await rpc('preview',{spec})
    return (await rpc('save',{spec:p.spec,digest:p.digest,rev:p.previous?.rev,mode:'auto',...q})).items.find(i=>i.key===p.key)
  }
  const emit=(message,a=agent)=>hooks['session/event'](a.session,{type:'user/message',data:message})
  const start=async(text='检查订单',options={})=>{
    const a=options.agent||agent,question=user(text,options.kind)
    const result=await hooks['agent/pre-step']({agent:a,turn:1,signal:callSignal()},async()=>({kind:'enter',messages:[question]}))
    if(options.commit!==false)for(const m of result.messages){emit(m,a);if(a===agent)history.push(m)}
    return result.messages
  }
  const run=(args,a=agent,signal=callSignal())=>tool.execute(args,{agent:a,signal,toolStep:{agent:a},callId:randomUUID()})
  const search=async(query='',options={},a)=>(JSON.parse(await run({action:'search',query,...options},a))).matches
  const read=(id,q={},a)=>run({action:'read',id,...q},a)
  return {add,lib,emit,run,service,rpc,start,read,search,agent,ctx,hooks,loaded,history,events,root,reads:()=>reads}
}

test('55 个 Skill 只发布有界目录，搜索别名不读正文，单个请求只读命中的来源',async t=>{
  const {add,start,loaded,root,search,read,agent,rpc,history}=await make(t)
  for(let i=0;i<55;i++)await add(skill(i),i===54?{aliases:['支付回调'],scene:'检查回调地址'}:{})
  loaded.length=0
  const first=await start('支付回调')
  assert.equal(loaded.length,0)
  assert.match(data(first),/resource-54/)
  assert.doesNotMatch(data(first),/BODY_ONLY/)
  assert(data(first).length<3000)
  const hit=await search('支付回调')
  assert.equal(hit.length,1);assert.equal(hit[0].title,'resource-54')
  assert.equal(loaded.length,0)
  assert.equal((await search('',{offset:48})).length,7)
  const body=await read(hit[0].id)
  assert.match(body,/BODY_ONLY_resource-54 RIGHT/)
  assert.equal(loaded.length,1);assert.equal(loaded[0].scope,agent);assert.equal(loaded[0].cwd,root)
  assert.deepEqual((await rpc('usage')).items.map(x=>x.action),['lookup','skill'])
  assert(!data(await start('支付回调')))
  assert.equal((await rpc('usage')).items.length,0)
  history.length=0
  assert(data(await start('支付回调')))
  assert.equal(loaded.length,1)
})
test('批量加入只向界面返回摘要，来源变动导致全批回滚，支持用短引用指定条目',async t=>{
  const {rpc,loaded,start,run,read}=await make(t)
  const workspace='origin',ids=['resource-1','resource-3','resource-12']
  const preview=await rpc('skillBatchPreview',{workspace,ids})
  assert.equal(preview.length,3)
  assert(!JSON.stringify(preview).includes('BODY_ONLY'))
  const items=preview.map(r=>({id:r.spec.id,digest:r.digest}))
  await assert.rejects(rpc('skillBatchAdd',{workspace,items:[items[0],{...items[1],digest:'stale'}]}),/变化/)
  assert.equal((await rpc('list')).items.length,0)
  const added=await rpc('skillBatchAdd',{workspace,items})
  assert.equal(added.active,3)
  await assert.rejects(rpc('skillBatchAdd',{workspace,items}),/已加入/)
  await assert.rejects(rpc('skillBatchPreview',{workspace,ids:[ids[0],ids[0]]}),/不同/)
  loaded.length=0
  const result=await rpc('reference',ref(added.items[2]))
  assert(!result.text.includes('BODY_ONLY'))
  const id=result.text.match(/id (r[a-f0-9]{12})/)[1]
  await start(result.text)
  assert.equal(loaded.length,0)
  assert.match(await read(id),/BODY_ONLY_resource-12/)
  assert.equal(loaded.length,1)
  await assert.rejects(run({action:'read',id,offset:-1}),/参数/)
})
test('用户规则与旧文档引用分开发送，保留各自的消息语义',async t=>{
  const {add,start,lib}=await make(t)
  await add(prompt('我要求的约定'))
  await add(await lib('旧版文档正文'),{mode:'always'})
  const messages=(await start()).filter(m=>m.source.kind===CONTEXT_KIND)
  assert.equal(messages.length,2)
  assert.match(messages.find(m=>m.source.form==='instructions').content[0].text,/我要求的约定/)
  assert.doesNotMatch(messages.find(m=>m.source.form==='instructions').content[0].text,/旧版文档正文/)
  assert.match(messages.find(m=>m.source.form==='recall').content[0].text,/旧版文档正文/)
})
test('按名称区分不同来源工作区，预览不会把同名 Skill 换成目标项目实现',async t=>{
  const {add,start,search,read,rpc}=await make(t)
  await add(skill(0));await add({...skill(0),workspace:'destination'})
  await start()
  const matches=await search('resource-0')
  assert.equal(matches.length,2)
  assert.match(await read(matches.find(r=>r.source==='回调服务').id),/ RIGHT/)
  assert.match(await read(matches.find(r=>r.source==='当前应用').id),/ OTHER/)
  assert.equal((await rpc('usage')).items.filter(i=>i.action==='skill').length,2)
})
test('短提示词直接生效、长提示词延迟读取，长文关联不受常驻预算影响',async t=>{
  const {add,start,lib,search,read}=await make(t)
  await add(prompt('先分析调用链再动手'))
  await add(await lib('LONG_ONLY '.repeat(1720),'prompt','长规范'))
  await add(await lib('# 退款\n退款渠道是银行卡。\n\n# 脱离主题\nOTHER_SENTENCE'+('x'.repeat(60000))))
  const messages=await start()
  assert.match(messages.find(m=>m.source.kind===CONTEXT_KIND).content[0].text,/先分析调用链/)
  assert.doesNotMatch(JSON.stringify(messages),/LONG_ONLY|OTHER_SENTENCE|银行卡/)
  const document=(await search('',{kind:'doc'}))[0]
  assert.doesNotMatch(JSON.stringify(document),/OTHER_SENTENCE|银行卡/)
  const part=JSON.parse(await read(document.id,{query:'退款渠道'}))
  assert.match(part.text,/银行卡/);assert.doesNotMatch(part.text,/OTHER_SENTENCE/)
  assert.equal(JSON.parse(await read(document.id,{query:'筛选失败测试'})).matched,false)
  const long=(await search('长规范'))[0]
  const page=JSON.parse(await read(long.id))
  assert(page.text.length<=2800&&page.next>0)
  assert(JSON.parse(await read(long.id,{offset:page.next})).text.includes('LONG_ONLY'))
})
test('目录之外的文档正文仍可定位，段落外内容和未重新确认的变化不可检索',async t=>{
  const {service,add,start,lib,search,read}=await make(t)
  const a=await lib('## 说明\n基本规则\n\n## 另一个标题\n\n需要走二阶段校验时使用专项凭证。','doc','收单补充')
  const b=await lib('可用的第一段\n\n通过私有结算协议给出结果。','doc','局部说明')
  await add(a);await add({...b,section:0})
  await start('请检查结算')
  const hits=await search('二阶段校验')
  assert.equal(hits.length,1)
  assert.doesNotMatch(JSON.stringify(hits),/专项凭证/)
  assert.match(await read(hits[0].id,{query:'二阶段校验'}),/专项凭证/)
  assert.equal((await search('私有结算协议')).length,0)
  const row=await service.call('library.read',{id:a.id})
  await service.call('library.save',{item:{...row,body:row.body+'\n新签约的厂商'}})
  assert.equal((await search('新签约的厂商')).length,0)
  await assert.rejects(read(hits[0].id),/变化/)
})
test('关联历史翻页只解析一次，下一轮重新验证，附加消息不会混入',async t=>{
  const {events,reads,add,start,search,read}=await make(t)
  events.push({type:'user/message',data:user('甲'.repeat(5800))})
  await add({type:'chat',id:'archive',whole:true,title:'会议'})
  await start()
  const id=(await search('会议'))[0].id
  const n=reads()
  const first=JSON.parse(await read(id))
  const second=JSON.parse(await read(id,{offset:first.next}))
  assert(first.next&&second.next)
  assert.equal(reads(),n+1)
  await start('继续')
  await read(id,{offset:second.next})
  assert.equal(reads(),n+2)
})
test('按本轮会话和用户授权读取，取消、移除、暂停、未提交、访客和越界请求不能读取',async t=>{
  const {agent,add,start,read,search,run,rpc,hooks,emit,service}=await make(t)
  const row=await add(skill(1))
  const [question]=await start('核对',{commit:false})
  await assert.rejects(search(),/本轮/)
  emit(question)
  const id=(await search())[0].id
  await assert.rejects(service.chat.discovery.tool().execute({action:'read',id},{agent,signal:callSignal()}),/本轮/)
  await assert.rejects(run({action:'read',id,sid:'elsewhere'}),/禁止/)
  await assert.rejects(run({action:'search',query:'q'.repeat(500)}),/参数/)
  await assert.rejects(run({action:'read',id},agent,AbortSignal.abort()),{name:'AbortError'})
  const other={id:'elsewhere',session:{id:'elsewhere'}}
  await assert.rejects(read(id,{},other),/本轮/)
  await start('访客问题',{kind:'guest'})
  await assert.rejects(read(id),/本轮/)
  await start()
  hooks['session/event'](agent.session,{type:'turn/end'})
  await assert.rejects(read(id),/本轮/)
  await start()
  await rpc('pause',{paused:true})
  await assert.rejects(read(id),/本轮/)
  await rpc('pause',{paused:false})
  await start()
  await rpc('drop',ref(row))
  await assert.rejects(read(id),/未加入/)
})
test('读取中途移除、来源变更、临时异常恢复时不混入未核对的内容',async t=>{
  const {add,start,search,read,rpc,ctx}=await make(t)
  const row=await add(skill(0)),old=ctx.skills.get
  await start()
  const id=(await search())[0].id
  let release,started
  const pending=new Promise(r=>started=r)
  ctx.skills.get=async(...args)=>{started();await new Promise(r=>release=r);return old(...args)}
  const request=read(id)
  await pending
  await rpc('drop',ref(row));release()
  await assert.rejects(request,/本轮/)
  ctx.skills.get=old
  await add(skill(2));await start()
  const next=(await search())[0].id
  ctx.skills.get=async()=>{throw Error('provider down')}
  await assert.rejects(read(next),/暂时/)
  assert.equal((await rpc('list')).items[0].mode,'auto')
  ctx.skills.get=old
  assert.match(await read(next),/RIGHT/)
  ctx.skills.get=async(...args)=>({...await old(...args),content:'NEW_UNAPPROVED'})
  await assert.rejects(read(next),/变化/)
  assert.equal((await rpc('list')).items[0].status,'skipped')
  await assert.rejects(read(next),/未加入/)
})
test('整段会话固定在加入当时，过滤工具、思考和后续消息，只有请求才重读',async t=>{
  const {events,reads,add,start,search,read}=await make(t)
  events.push({type:'user/message',data:user('核对上次的具体要求')},{type:'assistant/message',data:{message:{id:'first',content:[{type:'text',text:'已确认退款结论。'},{type:'thinking',text:'HIDDEN'}]}}})
  const chat=await add({type:'chat',id:'archive',title:'历史约定',whole:true})
  assert.equal(chat.spec.count,2)
  events.push({type:'user/message',data:user('LATER_SECRET')})
  const before=reads()
  const messages=await start()
  const hits=await search('历史约定')
  assert.equal(reads(),before)
  assert.doesNotMatch(JSON.stringify(messages),/核对上次|退款结论|HIDDEN/)
  const value=await read(hits[0].id)
  assert.equal(reads(),before+1)
  assert.match(value,/退款结论/);assert.doesNotMatch(value,/HIDDEN|LATER_SECRET/)
})
