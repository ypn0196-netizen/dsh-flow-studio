import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createService} from '../host/service.mjs'
import {installKnowledgeHooks} from '../host/knowledge-chat.mjs'
import {typedResource} from '../shared/library.mjs'

const text=value=>({type:'text',text:value})
const user=(value,source={kind:'user',rpcId:randomUUID()},id=randomUUID())=>({id,role:'user',source,content:[text(value)]})
const assistant=(turn,id,value)=>({type:'assistant/message',surfaceOp:'append',data:{turn,step:0,
  message:{id,role:'assistant',source:{kind:'model'},content:[text(value)]}}})
const completed=turn=>({type:'turn/end',data:{turn,reason:{kind:'completed'}}})
const fields=({id,version})=>({id,version})
const guide=['# 接口产出','','第一部分记录退款状态接口的使用范围，保留重试边界并核对响应字段。',
  '','## 验收方式','','把观察结果和检查记录按顺序整理。'].join('\n')

async function fixture(t){
  const root=await mkdtemp(path.join(tmpdir(),'dsh-knowledge-chat-'))
  const primary=path.join(root,'primary'),secondary=path.join(root,'secondary')
  await Promise.all([mkdir(primary),mkdir(secondary)])
  const data={a:[],b:[]},calls=[],attachmentReads=[],uploads=new Map()
  const sessions=new Map(Object.entries(data).map(([id,events])=>[id,{id,get seq(){return events.length},
    async readEvents(from,to){calls.push({id,from,to});return events.slice(from,to)}}]))
  const agents=new Map([...sessions].map(([id,session])=>[id,{id,session}]))
  const handlers=new Map()
  let tool
  const ctx={sessions,workspaceRegistry:{list:()=>[{id:'primary',path:primary,sessionIds:['a']},
    {id:'secondary',path:secondary,sessionIds:['b']}]},tools:{register:value=>{tool=value}},on:(name,fn)=>handlers.set(name,fn),
    attachments:{async *readFileStream(ref){
      attachmentReads.push(ref.attachmentId)
      if(!uploads.has(ref.attachmentId))throw Error('test attachment missing')
      yield uploads.get(ref.attachmentId)
    }}}
  const service=createService({root:path.join(root,'data'),ctx})
  t.after(async()=>{
    try{await service.close()}
    finally{await rm(root,{recursive:true,force:true,maxRetries:5})}
  })
  await service.store.ready
  installKnowledgeHooks(ctx,service.knowledge)
  assert.equal(tool.name,'flow_knowledge')
  const library=(op,q={})=>service.call('library.'+op,q)
  const doc=(name,body,extra={})=>library('save',{item:typedResource('doc',name,body,extra)})
  const event=(sid,event)=>{
    data[sid].push({...event,seq:data[sid].length})
    handlers.get('session/event')(sessions.get(sid),event)
  }
  const finish=(sid,turn)=>event(sid,completed(turn))
  const sequence=new Map()
  function newTurn(sid){
    const turn=(sequence.get(sid)||0)+1
    sequence.set(sid,turn)
    event(sid,{type:'turn/start',data:{turn}})
    return turn
  }
  function history(sid,...records){
    const turn=newTurn(sid)
    for(const record of records)event(sid,typeof record==='function'?record(turn):record)
    finish(sid,turn)
    return turn
  }
  async function request(value,{sid='a',source,messages,decisionMessages,commit=true,kind='enter'}={}){
    const turn=newTurn(sid)
    const agent=agents.get(sid)
    const question=typeof value==='string'?user(value,source):value
    const inputs=messages||[question]
    const signal=new AbortController().signal
    await handlers.get('agent/pre-step')({agent,turn,messages:inputs,signal},async()=>({kind,messages:decisionMessages||inputs}))
    if(commit)for(const data of inputs)event(sid,{type:'user/message',surfaceOp:'append',data})
    const run=async(args,overrides={})=>JSON.parse(await tool.execute(args,{agent,signal,
      toolStep:{agent},callId:randomUUID(),...overrides}))
    return {agent,question,run,turn,finish:()=>finish(sid,turn)}
  }
  return {primary,library,doc,history,request,event,uploads,attachmentReads,agents}
}

test('recent reveals metadata only before saving the exact last reply, Markdown and links by current-session IDs',async t=>{
  const {history,request,library}=await fixture(t)
  const prior='这是上一个普通回答。保留换行和原文。\n第二行也应原样收藏。'
  const turn=history('a',n=>assistant(n,'answer-markdown',guide+'\n\n[接口参考](https://example.test/guide)'))
  history('a',n=>assistant(n,'answer-latest',prior))
  const {run}=await request('把上一个回答、接口产出文档和接口参考链接分别加入知识库。')
  const recent=await run({action:'recent'})
  assert.doesNotMatch(JSON.stringify(recent),/第二行也应原样收藏|第一部分记录退款状态接口/)
  assert.ok(recent.items.every(item=>!Object.hasOwn(item,'body')&&!Object.hasOwn(item,'path')&&!Object.hasOwn(item,'attachment')))
  const reply=recent.items.find(item=>item.type==='reply')
  const document=recent.items.find(item=>item.type==='document'&&item.turn===turn)
  const link=recent.items.find(item=>item.type==='link')
  assert.ok(reply&&document&&link)
  const filtered=await run({action:'recent',query:'接口参考'})
  assert.deepEqual(filtered.items.map(item=>item.id),[link.id])
  const exact=await run({action:'save',id:reply.id,title:'上一个回答'})
  const written=await run({action:'save',id:document.id,title:'接口文档',category:'接口/验收',tags:['退款','状态']})
  const callId=randomUUID()
  const linked=await run({action:'save',id:link.id},{callId})
  const savedReply=await library('read',{id:exact.item.id})
  const savedDocument=await library('read',{id:written.item.id})
  const savedLink=await library('read',{id:linked.item.id})
  assert.equal(savedReply.body,prior)
  assert.equal(savedReply.source.messageId,'answer-latest')
  assert.equal(savedDocument.body,guide+'\n\n[接口参考](https://example.test/guide)')
  assert.equal(savedDocument.category,'接口/验收')
  assert.deepEqual(savedDocument.tags,['退款','状态'])
  assert.equal(savedLink.body,'https://example.test/guide')
  assert.equal(savedLink.source.messageId,'answer-markdown')
  const duplicate=await run({action:'save',id:link.id},{callId})
  assert.equal(duplicate.item.duplicate,true)
  assert.equal(duplicate.item.id,linked.item.id)
})

test('saves user-authorized original text and input URLs without adding model-authored text or unknown links',async t=>{
  const {request,library}=await fixture(t)
  const url='https://example.test/manual?q=refund'
  const {run}=await request('把链接 '+url+' 加入知识库，标题叫付款接口。')
  await assert.rejects(run({action:'save',url:'https://example.test/never-mentioned'}),/当前聊天/)
  await assert.rejects(run({action:'save',url:'https://example.test/?token=synthetic'}),/不安全|敏感/)
  const saved=await run({action:'save',url,title:'付款接口'})
  assert.equal((await library('read',{id:saved.item.id})).body,url)
  await assert.rejects(run({action:'save',url}),/已完成/)

  const content='审批结果注明日期，并记录负责人。'
  const note=await request('请把这段原文加入知识库：“'+content+'”')
  await assert.rejects(note.run({action:'save',text:'模型额外生成的说明。'}),/本轮指定的原文/)
  const recorded=await note.run({action:'save',text:content,title:'审批记录'})
  const item=await library('read',{id:recorded.item.id})
  assert.equal(item.body,content)
  assert.equal(item.source.messageId,note.question.id)
  assert.equal(item.source.role,'user')
})

test('search and read require a same-turn search ID, paginate and isolate relevant text',async t=>{
  const {doc,request}=await fixture(t)
  for(let i=0;i<13;i++)await doc('账务材料 '+i,'说明文档 '+i,{category:'账务/日常'})
  const long='# 登录\n只记录登录设备。\n# 退款\n退款渠道使用银行卡。\n'+('追加记录。'.repeat(700))
  const original=await doc('专项流程',long,{category:'支付/退款',tags:['银行卡','复核']})
  const {run}=await request('请查阅快捷收藏知识库的分类并搜索账务材料，再读退款正文。')
  assert.deepEqual((await run({action:'categories'})).folders.filter(name=>name.includes('/')).sort(),['支付/退款','账务/日常'])
  await assert.rejects(run({action:'read',id:original.id}),/本轮 search/)
  const first=await run({action:'search',query:'账务材料'})
  const second=await run({action:'search',query:'账务材料',offset:first.next})
  assert.equal(first.total,13)
  assert.equal(first.items.length,12)
  assert.equal(first.next,12)
  assert.equal(second.items.length,1)
  assert.equal(second.next,null)
  assert.ok(!first.items.some(row=>row.id===second.items[0].id))
  const hit=await run({action:'search',query:'银行卡',category:'支付/退款'})
  assert.deepEqual(hit.items.map(row=>row.id),[original.id])
  assert.ok(hit.items.every(row=>!Object.hasOwn(row,'body')))
  const matched=await run({action:'read',id:original.id,query:'退款'})
  assert.equal(matched.referenceOnly,true)
  assert.match(matched.text,/退款渠道使用银行卡/)
  assert.doesNotMatch(matched.text,/登录设备/)
  assert.equal((await run({action:'read',id:original.id,query:'无法命中'})).matched,false)
  const page=await run({action:'read',id:original.id})
  const rest=await run({action:'read',id:original.id,offset:page.next})
  assert.equal(page.text.length,2800)
  assert.equal(page.next,rest.offset)
  assert.equal(page.text+rest.text,long)
})

test('read-only prompts and titles containing verbs do not confer write access',async t=>{
  const {doc,request,library}=await fixture(t)
  const record=await doc('删除流程','说明')
  const q=await request('请查阅快捷收藏中的《删除流程》。')
  const [row]=(await q.run({action:'search',query:'删除流程'})).items
  await assert.rejects(q.run({action:'archive',...fields(row)}),/本轮未请求/)
  const other=await request('这次测试失败是什么原因')
  await assert.rejects(other.run({action:'recent'}),/过期|请在当前/)
  const change=await request('把知识库的《删除流程》改名为《回收操作》。')
  const [found]=(await change.run({action:'search',query:'删除流程'})).items
  await assert.rejects(change.run({action:'update',...fields(found),title:'回收操作',category:'归档'}),/分类/)
  await assert.rejects(change.run({action:'update',...fields(found),title:'回收操作',tags:['新标签']}),/标签/)
  assert.equal((await library('read',{id:record.id})).version,record.version)
})

test('the specified URL and ordinal match exactly, and ambiguous choices are left untouched',async t=>{
  const {history,request,library}=await fixture(t)
  history('a',n=>assistant(n,'multiple','[文档入口](https://example.test/first) 与 [验收模板](https://example.test/second)'))
  const one=await request('帮我收藏刚才那个链接到知识库。')
  const rows=(await one.run({action:'recent'})).items.filter(i=>i.type==='link')
  assert.equal(rows.length,2)
  await assert.rejects(one.run({action:'save',id:rows[0].id}),/有多项/)
  const next=await request('把第二个链接加入知识库')
  await next.run({action:'recent'})
  await assert.rejects(next.run({action:'save',id:rows[0].id}),/有多项/)
  const saved=await next.run({action:'save',id:rows[1].id})
  assert.equal((await library('read',{id:saved.item.id})).body,'https://example.test/second')
  const explicit=await request('请把 https://example.test/first 加入知识库')
  await assert.rejects(explicit.run({action:'save',url:'https://example.test/second'}),/本轮指定/)
  const missing=await request('把第三个链接加入知识库')
  const candidate=(await missing.run({action:'recent'})).items.find(r=>r.type==='link')
  await assert.rejects(missing.run({action:'save',id:candidate.id}),/说明标题|更早/)
  assert.equal((await library('query',{})).total,1)
})

test('one document that is also the entire reply has just one candidate, regardless of requested wording',async t=>{
  const {history,request,library}=await fixture(t)
  history('a',n=>assistant(n,'first-md',guide+'\n\n参考 [验收说明](https://example.test/spec)'))
  const {run}=await request('把刚才那份接口产出原文存进快捷收藏知识库，分类为“测试资料/验收”。')
  const recent=await run({action:'recent'})
  assert.equal(recent.items.length,2)
  const [doc]=recent.items.filter(r=>r.type==='document')
  assert(doc.fullReply&&!recent.items.some(r=>r.type==='reply'))
  const saved=await run({action:'save',id:doc.id,category:'测试资料/验收'})
  assert.equal((await library('read',{id:saved.item.id})).body,guide+'\n\n参考 [验收说明](https://example.test/spec)')
  const useReply=await request('把上一条回复加入知识库。')
  const result=await useReply.run({action:'recent'})
  const item=result.items.find(r=>r.type==='document')
  assert(item)
  assert.equal((await useReply.run({action:'save',id:item.id})).item.duplicate,true)
})

test('moves, renames, tags and appends only the user’s words, then pins, unpins, archives and restores',async t=>{
  const {doc,request,library}=await fixture(t)
  const original=await doc('退款流程','原有内容。',{category:'原分类',tags:['初稿']})
  const append='复核人应保存失败截图。'
  const update=await request('把知识库里的《退款流程》改名为《退款验收》，移到支付/验收，标签改为复核，并追加原文：'+append)
  const [found]=(await update.run({action:'search',query:'退款流程'})).items
  await assert.rejects(update.run({action:'update',...fields(found),text:'不在用户文字里的追加'}),/用户明确提供/)
  const updated=await update.run({action:'update',...fields(found),title:'退款验收',category:'支付/验收',tags:['复核'],text:append})
  const checked=await library('read',{id:original.id})
  assert.equal(checked.title,'退款验收')
  assert.equal(checked.category,'支付/验收')
  assert.deepEqual(checked.tags,['复核'])
  assert.equal(checked.body,'原有内容。\n\n'+append)
  assert.equal(updated.item.version,original.version+1)

  for(const [command,action,trash,pinned,archived] of [
    ['请把知识库的《退款验收》固定到本项目。','pin',false,true,false],
    ['请取消固定知识库的《退款验收》。','unpin',false,false,false],
    ['请删除快捷收藏的《退款验收》，移入回收站。','archive',false,false,true],
    ['请从回收站恢复知识库的《退款验收》。','restore',true,false,false]
  ]){
    const {run}=await request(command)
    const items=(await run({action:'search',query:'退款验收',trash})).items
    assert.equal(items.length,1)
    const result=await run({action,...fields(items[0])})
    assert.equal(result.item.archived,archived)
    assert.equal(result.item.pinned,pinned)
  }
  assert.equal((await library('read',{id:original.id})).archived,false)
})

test('rejects guest, hidden input, uncommitted and foreign messages, forged tools and ended grants',async t=>{
  const {doc,request,event,agents}=await fixture(t)
  await doc('留档','正常资料')
  const command='查询知识库并读一下留档。'
  const query={action:'search',query:'留档'}
  const guest=await request(command,{source:{kind:'user',rpcId:'guest-rpc',principal:{kind:'guest'}}})
  await assert.rejects(guest.run(query),/过期/)
  const hidden=await request(command,{source:{kind:'dsh-flow-studio-context',rpcId:'fake'}})
  await assert.rejects(hidden.run(query),/过期/)
  const notAccepted=await request(command,{commit:false})
  await assert.rejects(notAccepted.run(query),/过期/)
  event('a',{type:'user/message',data:user(command,notAccepted.question.source,randomUUID())})
  event('a',{type:'user/message',data:notAccepted.question})
  await assert.rejects(notAccepted.run(query),/过期/)
  const wrongText=await request(command,{commit:false})
  event('a',{type:'user/message',data:{...wrongText.question,content:[text('不匹配实际输入')]}})
  await assert.rejects(wrongText.run(query),/过期/)
  const rejected=await request(command,{kind:'reject'})
  await assert.rejects(rejected.run(query),/过期/)

  const accepted=await request(command)
  assert.equal((await accepted.run(query)).items.length,1)
  const foreign=agents.get('b')
  await assert.rejects(accepted.run(query,{agent:foreign,toolStep:{agent:foreign}}),/过期/)
  await assert.rejects(accepted.run(query,{toolStep:{agent:foreign}}),/过期/)
  await assert.rejects(accepted.run(query,{toolStep:undefined}),/过期/)
  await assert.rejects(accepted.run(query,{parent:{token:Symbol('program')}}),/过期/)
  await assert.rejects(accepted.run(query,{signal:AbortSignal.abort()}),{name:'AbortError'})
  accepted.finish()
  await assert.rejects(accepted.run(query),/过期/)
})

test('refuses negative or unrelated authorizations, ambiguous titles, and old item versions',async t=>{
  const {doc,request,library}=await fixture(t)
  const left=await doc('重名规范','第一条正文。')
  const right=await doc('重名规范','第二条正文。')
  const versioned=await doc('会变更的规范','初始正文。')
  const negative=await request('不要删除知识库中的《重名规范》，仅查询。')
  const choices=(await negative.run({action:'search',query:'重名规范'})).items
  assert.equal(choices.length,2)
  await assert.rejects(negative.run({action:'archive',...fields(choices[0])}),/没有明确授权/)
  const unrelated=await request('查看快捷收藏知识库中的《重名规范》。')
  const hit=(await unrelated.run({action:'search',query:'重名规范'})).items[0]
  await assert.rejects(unrelated.run({action:'archive',...fields(hit)}),/本轮未请求/)

  const ambiguous=await request('请删除知识库里的《重名规范》。')
  const found=(await ambiguous.run({action:'search',query:'重名规范'})).items
  await assert.rejects(ambiguous.run({action:'archive',...fields(found[0])}),/同名/)
  const identified=await request('请删除知识库里的《重名规范》，收藏 ID 为 '+left.id+'。')
  const identifiedItems=(await identified.run({action:'search',query:'重名规范'})).items
  await assert.rejects(identified.run({action:'archive',...fields(identifiedItems.find(row=>row.id===right.id))}),/同名/)
  assert.equal((await identified.run({action:'archive',...fields(identifiedItems.find(row=>row.id===left.id))})).item.archived,true)
  assert.equal((await library('read',{id:right.id})).archived,false)

  const change=await request('请把知识库的《会变更的规范》改名为《新规范》。')
  const old=(await change.run({action:'search',query:'会变更的规范'})).items[0]
  await library('save',{item:{...await library('read',{id:versioned.id}),body:'外部更新。'}})
  await assert.rejects(change.run({action:'update',...fields(old),title:'新规范'}),/收藏已更新/)
  await change.run({action:'search',query:'会变更的规范'})
  await assert.rejects(change.run({action:'update',...fields(old),title:'新规范'}),/收藏已更新/)
})

test('rejects forged artifact, attachment and filesystem references and keeps sensitive content out of automatic saves',async t=>{
  const {history,request,primary,uploads,attachmentReads,library}=await fixture(t)
  await writeFile(path.join(primary,'已有文档.md'),'本地正文。')
  const uploaded='会话附件里的正文。'
  uploads.set('own-upload',Buffer.from(uploaded))
  history('a',{type:'user/message',surfaceOp:'append',data:{...user('上传文件'),content:[{type:'file',attachment:{
    attachmentId:'own-upload',name:'已上传.md',bytes:Buffer.byteLength(uploaded)}}]}},
  turn=>assistant(turn,'local-files','打开 [已有文档](已有文档.md)。'))
  history('b',turn=>assistant(turn,'elsewhere','请查看 https://example.test/workspace-b'))
  const fromB=await request('列出上一轮产出。',{sid:'b'})
  const {items:[foreignLink]}=await fromB.run({action:'recent',query:'workspace-b'})
  const {run}=await request('把这几份产出和附件全部加入知识库。')
  await assert.rejects(run({action:'save',path:'已有文档.md'}),/参数不正确/)
  await assert.rejects(run({action:'save',attachmentId:'own-upload'}),/参数不正确/)
  await assert.rejects(run({action:'save',id:'own-upload'}),/先用 recent/)
  await assert.rejects(run({action:'save',id:foreignLink.id}),/先用 recent/)
  const recent=await run({action:'recent'})
  assert.deepEqual(attachmentReads,[])
  const listedFile=recent.items.find(item=>item.type==='file')
  const listedAttachment=recent.items.find(item=>item.type==='attachment')
  assert.ok(listedFile&&listedAttachment)
  await assert.rejects(run({action:'save',id:listedFile.id}),/明确写出文件名/)
  const uploadedDoc=await run({action:'save',id:listedAttachment.id})
  assert.equal((await library('read',{id:uploadedDoc.item.id})).body,uploaded)
  assert.deepEqual(attachmentReads,['own-upload'])

  const named=await request('把已有文档.md文件加入知识库。')
  const [candidate]=(await named.run({action:'recent',query:'已有文档'})).items.filter(item=>item.type==='file')
  const stored=await named.run({action:'save',id:candidate.id})
  assert.equal((await library('read',{id:stored.item.id})).body,'本地正文。')
  const sensitiveText='密码：SYNTHETIC_TEST_VALUE'
  const sensitive=await request('请把这段原文加入知识库：'+sensitiveText)
  await assert.rejects(sensitive.run({action:'save',text:sensitiveText}),/手动核对敏感内容/)
  assert.equal((await library('query',{kind:'doc'})).items.length,2)
})
