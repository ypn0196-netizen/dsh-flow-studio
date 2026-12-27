import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createService,ownerRpc} from '../host/service.mjs'

const text=value=>({type:'text',text:value})
const open=turn=>({type:'turn/start',data:{turn}})
const end=(turn,kind='completed')=>({type:'turn/end',data:{turn,reason:{kind}}})
const ask=(id,content,principal)=>({type:'user/message',surfaceOp:'append',data:{id,role:'user',
  source:{kind:'user',rpcId:'request-'+id,...principal?{principal:{kind:principal}}:{}},content}})
const answer=(turn,id,content,more={})=>({type:'assistant/message',surfaceOp:'append',data:{turn,step:0,
  message:{id,role:'assistant',source:{kind:'model'},content},...more}})
const file=(attachmentId,name,body)=>({type:'file',attachment:{attachmentId,name,bytes:Buffer.byteLength(body)}})
const completed=(turn,...events)=>[open(turn),...events,end(turn)]
const template=title=>['# '+title,'','第一部分记录接口调用边界和测试约定，检查异常分支是否有稳定的返回。',
  '','## 验收清单','','逐条核对支付和退款链路，并登记复核证据。'].join('\n')
const version=({id,version})=>({id,version})

async function fixture(t,{live=false}={}){
  const root=await mkdtemp(path.join(tmpdir(),'dsh-knowledge-'))
  const primary=path.join(root,'primary'),secondary=path.join(root,'secondary')
  await Promise.all([mkdir(primary),mkdir(secondary)])
  const workspaces=[{id:'primary',path:primary,title:'第一项目',sessionIds:['a']},
    {id:'secondary',path:secondary,title:'第二项目',sessionIds:['b']}]
  const logs={a:[],b:[]}
  const calls=[],attachmentReads=[],uploads=new Map()
  const inherited={a:0,b:0}
  let responseId
  function add(sid,...records){
    const target=logs[sid]
    for(const event of records)target.push({...event,seq:target.length})
  }
  const sessions=new Map(Object.entries(logs).map(([id,events])=>[id,{id,get seq(){return events.length},
    get inheritedEventCount(){return inherited[id]},async readEvents(from,to){
      calls.push({sid:id,from,to})
      return events.slice(from,to)
    }}]))
  const ctx={workspaceRegistry:{list:()=>workspaces},...live?{sessions}:null,
    sessionQuery:{async readSession(sid){
      calls.push({sid})
      return {session:{id:responseId??sid},events:[...logs[sid]],inheritedEventCount:inherited[sid]}
    }},
    attachments:{async *readFileStream(ref,signal){
      signal.throwIfAborted()
      attachmentReads.push(ref.attachmentId)
      if(!uploads.has(ref.attachmentId))throw Error('fixture missing attachment')
      const body=uploads.get(ref.attachmentId)
      yield body.subarray(0,4)
      yield body.subarray(4)
    }}}
  const service=createService({root:path.join(root,'data'),ctx})
  t.after(async()=>{
    try{await service.close()}
    finally{await rm(root,{recursive:true,force:true,maxRetries:5})}
  })
  await service.store.ready
  const rpc=(op,q={},sid='a')=>service.call('knowledge.'+op,{...q,sid})
  const turns=async(list,sid='a')=>(await rpc('turns',{turns:list},sid)).turns
  const library=(op,q={})=>service.call('library.'+op,q)
  const preview=async(item,sid='a')=>rpc('preview',{id:item.id},sid)
  const collect=async(item,q={},sid='a')=>rpc('collect',{id:item.id,stamp:item.stamp,...q},sid)
  const move=(sid,id)=>{
    for(const w of workspaces)w.sessionIds=w.sessionIds.filter(value=>value!==sid)
    workspaces.find(w=>w.id===id).sessionIds.push(sid)
  }
  return {service,primary,secondary,add,rpc,turns,library,preview,collect,uploads,attachmentReads,calls,move,inherited,
    wrongSession:id=>{responseId=id}}
}

test('lists links, embedded Markdown and file references for multiple completed turns without reading document bodies',async t=>{
  const {add,turns,preview,primary,calls,uploads,attachmentReads}=await fixture(t,{live:true})
  const markdown=template('接口验收记录')
  const onDisk='接口产出正文只在预览时可读。'
  const uploaded='这是上传附件的正文。'
  add('a',...completed(1,ask('u1',[text('请核对接口'),file('upload','之前上传.md',uploaded)]),
    answer(1,'a1',[text('[接入文档](https://example.test/guide?q=refund)\n[本地稿件](尚未写入.md)')])))
  add('a',...completed(2,ask('u2',[text('还有其他产出吗')]),answer(2,'a2',[text(markdown)])))
  add('a',...Array.from({length:220},()=>({type:'tool/result',data:{message:{id:'unused'}}})))
  add('a',...completed(3,answer(3,'a3',[text('查阅 https://example.test/result')])))
  const recent=await turns([3])
  assert.deepEqual(recent[0].items.map(item=>item.type),['link'])
  assert.equal(calls.length,1)
  assert.equal(calls[0].sid,'a')
  assert.equal(calls[0].to-calls[0].from,192)
  const rows=await turns([2,1,2,3])
  assert.deepEqual(rows.map(row=>row.turn),[2,1,3])
  assert.deepEqual(rows[0].items.map(item=>[item.type,item.title]),[['document','接口验收记录']])
  assert.deepEqual(rows[1].items.map(item=>item.type),['attachment','link','file'])
  assert.ok(rows.flatMap(row=>row.items).every(item=>typeof item.id==='string'&&!item.saved&&!Object.hasOwn(item,'body')))
  assert.deepEqual(attachmentReads,[])
  assert.doesNotMatch(JSON.stringify(rows),/第一部分记录接口|上传附件的正文|只在预览时可读/)

  const [attachment,link,local]=rows[1].items
  await writeFile(path.join(primary,'尚未写入.md'),onDisk)
  uploads.set('upload',Buffer.from(uploaded))
  assert.equal((await preview(local)).body,onDisk)
  assert.equal((await preview(link)).body,'https://example.test/guide?q=refund')
  assert.equal((await preview(rows[0].items[0])).body,markdown)
  assert.equal((await preview(attachment)).body,uploaded)
  assert.deepEqual(attachmentReads,['upload'])
})

test('collected resources are shared across projects and preserve the exact source chat, message and artifact',async t=>{
  const {add,turns,preview,collect,library}=await fixture(t)
  const markdown=template('回归核对')
  add('a',...completed(7,ask('question-7',[text('检查')]),answer(7,'reply-7',[text(markdown)])))
  const [{items:[candidate]}]=await turns([7])
  const item=await preview(candidate)
  const saved=await collect(item,{title:'回归核对清单',category:'项目成果/回归',tags:['退款'],pin:true,
    body:'请求参数不能覆盖源正文',source:{sessionId:'b',messageId:'forged'}})
  assert.equal(saved.duplicate,false)
  assert.equal(saved.kind,'doc')
  const rows=await library('query',{sessionId:'b',kind:'doc',q:'核对清单'})
  assert.deepEqual(rows.items.map(row=>row.id),[saved.id])
  assert.equal(rows.items[0].pinned,false)
  const record=await library('read',{id:saved.id})
  assert.equal(record.body,markdown)
  assert.deepEqual(record.tags,['退款'])
  assert.deepEqual(record.pins,['primary'])
  assert.deepEqual(record.source,{type:'message',sessionId:'a',messageId:'reply-7',role:'assistant',workspace:'primary',
    artifact:candidate.id,format:'document',turn:'7',name:'第 7 轮'})
  assert.equal((await turns([7]))[0].items[0].saved,true)
})

test('rejects stale stamps, changed workspace registration, unknown sessions and cross-session artifact IDs',async t=>{
  const {add,turns,preview,collect,rpc,library,primary,secondary,move,wrongSession}=await fixture(t)
  const initial='文档初始版本。',edited='文档被改动的新版本。'
  await writeFile(path.join(primary,'检查.md'),initial)
  await writeFile(path.join(secondary,'检查.md'),edited)
  for(const sid of ['a','b'])add(sid,...completed(6,answer(6,'same-id',[text('[检查](检查.md)')])))
  const [{items:[a]}]=await turns([6])
  const [{items:[b]}]=await turns([6],'b')
  assert.notEqual(a.id,b.id)
  await assert.rejects(preview(a,'b'),/不在当前聊天/)
  await assert.rejects(preview(a,'deleted'),/会话已不可用/)
  await assert.rejects(rpc('preview',{id:'k6-'+'f'.repeat(18)}),/不在当前聊天/)
  await assert.rejects(rpc('preview',{id:'检查.md'}),/不在当前聊天/)
  wrongSession('b')
  await assert.rejects(preview(a),/无法读取当前会话/)
  wrongSession(undefined)

  const prior=await preview(a)
  await writeFile(path.join(primary,'检查.md'),edited)
  await assert.rejects(collect(prior),/已变化/)
  const fresh=await preview(a)
  assert.equal(fresh.body,edited)
  await assert.rejects(collect({...fresh,stamp:'fake'}),/已变化/)
  move('a','secondary')
  await assert.rejects(collect(fresh),/已变化|工作区/)
  assert.deepEqual((await library('query',{kind:'doc'})).items,[])
  await assert.rejects(preview(a),/已变化|工作区/)
  const authorized=await preview((await turns([6]))[0].items[0])
  assert.equal(authorized.source.workspace,'secondary')
  assert.equal((await collect(authorized)).duplicate,false)
})

test('deduplicates canonical link bodies across sessions and respects recycle-bin versions',async t=>{
  const {add,turns,preview,collect,library}=await fixture(t)
  add('a',...completed(1,answer(1,'a1',[text('打开 HTTPS://EXAMPLE.TEST/guide。')])))
  add('b',...completed(1,answer(1,'b1',[text('[项目手册](https://example.test/guide)')])))
  const [{items:[a]}]=await turns([1])
  const [{items:[b]}]=await turns([1],'b')
  const original=await preview(a)
  const repeat=await preview(b,'b')
  assert.equal(original.body,repeat.body)
  const saved=await collect(original,{title:'全局参考链接'})
  assert.equal((await turns([1],'b'))[0].items[0].saved,true)
  const retained=await collect(repeat,{title:'重复项不改标题'},'b')
  assert.equal(retained.id,saved.id)
  assert.equal(retained.duplicate,true)
  assert.equal((await library('read',{id:saved.id})).title,'全局参考链接')

  await library('archive',version(saved))
  assert.deepEqual((await library('query',{sessionId:'b',kind:'doc'})).items,[])
  const {items:[trash]}=await library('query',{sessionId:'b',kind:'doc',filter:'trash'})
  assert.equal(trash.id,saved.id)
  assert.equal((await turns([1]))[0].items[0].saved,false)
  assert.equal((await preview(b,'b')).saved,false)
  await assert.rejects(library('read',{id:saved.id}),/回收站/)
  const archivedDuplicate=await collect(repeat,{},'b')
  assert.equal(archivedDuplicate.id,trash.id)
  assert.equal(archivedDuplicate.archived,true)
  assert.equal(archivedDuplicate.duplicate,true)
  await assert.rejects(library('restore',version(saved)),/已变化/)
  await library('restore',version(trash))
  const restored=await library('read',{id:saved.id})
  assert.equal(restored.archived,false)
  assert.equal(restored.source.sessionId,'a')
  assert.equal((await turns([1]))[0].items[0].saved,true)
  assert.equal((await preview(b,'b')).saved,true)
})
test('moving a session never resolves the old document under a different workspace with the same filename',async t=>{
  const {service,add,turns,preview,primary,secondary,move}=await fixture(t,{live:true})
  service.links.ctx.sessions.get('a').header={cwd:primary}
  await writeFile(path.join(secondary,'note.md'),'New project file')
  add('a',...completed(8,answer(8,'prior',[text('[旧稿](note.md)')])))
  move('a','secondary')
  const item=(await turns([8]))[0].items[0]
  await assert.rejects(preview(item),/原始工作区/)
})

test('omits secret links, credentials in candidate labels, tool output and nonfinal or blank replies',async t=>{
  const {add,turns,library,collect,preview}=await fixture(t)
  const sensitive=template('受限参数')+'\n\n密码：SYNTHETIC_INLINE_SECRET'
  add('a',...completed(1,
    ask('guest',[text('https://example.test/guest')],'guest'),
    answer(1,'reply',[text('用 https://sample-user:sample-password@example.test/login\n'+
      'https://example.test/?access_token=SYNTHETIC_QUERY_SECRET\n'+
      '[secret=SYNTHETIC_LABEL_SECRET](https://example.test/public)\n'+
      '```text\nhttps://example.test/fence\n```'),{type:'reasoning',text:'https://example.test/reasoning'}]),
    {type:'tool/result',data:{turn:1,step:0,message:{id:'tool-text',content:[text('https://example.test/tool\n工具说暴露密码')]}}}),
  ...completed(2,answer(2,'blank',[text('  \n  ')])),
  ...completed(3,answer(3,'interrupted',[text('https://example.test/interrupted')],{interrupted:true})),
  open(4),answer(4,'failed',[text('https://example.test/failed')]),end(4,'cancelled'),
  ...completed(5,answer(5,'sensitive',[text(sensitive)])),
  open(6),answer(6,'open',[text('https://example.test/uncommitted-turn')]))
  const rows=await turns([1,2,3,4,5,6])
  assert.deepEqual(rows.map(row=>row.items.length),[1,0,0,0,1,0])
  assert.doesNotMatch(JSON.stringify(rows),/SYNTHETIC_|sample-user|sample-password|example\.test\/(?:guest|fence|reasoning|tool|interrupted|failed|uncommitted-turn)/)
  assert.equal((await preview(rows[0].items[0])).body,'https://example.test/public')
  const prepared=await preview(rows[4].items[0])
  assert.equal(prepared.sensitive,true)
  await assert.rejects(collect(prepared),/敏感/)
  assert.deepEqual((await library('query',{kind:'doc'})).items,[])
  const approved=await collect(prepared,{ack:true})
  assert.equal((await library('read',{id:approved.id})).body,sensitive)
  const normal=await preview(rows[0].items[0])
  await assert.rejects(collect(normal,{title:'password=SYNTHETIC_TITLE_SECRET'}),/敏感/)
})

test('owner-only RPC denies visitors and rejects inherited events as candidates',async t=>{
  const {service,add,inherited,turns,calls}=await fixture(t,{live:true})
  add('a',...completed(1,answer(1,'inherited',[text('https://example.test/inherited')])))
  inherited.a=3
  add('a',...completed(2,answer(2,'owned',[text('https://example.test/owned')])))
  const owner={principal:{kind:'owner'}},guest={principal:{kind:'guest'}}
  const signal=new AbortController().signal
  const remote=ownerRpc(service)
  const q={sid:'a',turns:[1,2]}
  for(const method of ['knowledge.turns','knowledge.preview','knowledge.collect','library.query','library.read','library.archive','library.restore']){
    const denied=await remote(method,q,signal,guest)
    assert.equal(denied.ok,false)
    assert.equal(denied.error.code,'flow/forbidden')
  }
  assert.deepEqual(calls,[])
  const accepted=await remote('knowledge.turns',q,signal,owner)
  assert.equal(accepted.ok,true)
  assert.deepEqual(accepted.value.turns.map(row=>row.items.length),[0,1])
  assert.deepEqual(accepted.value.turns,await turns([1,2]))
  assert.ok(calls.every(call=>call.from>=inherited.a))
  const {id}=accepted.value.turns[1].items[0]
  const prepared=await remote('knowledge.preview',{sid:'a',id},signal,owner)
  assert.equal(prepared.ok,true)
  assert.equal(prepared.value.body,'https://example.test/owned')
  const collected=await remote('knowledge.collect',{sid:'a',id,stamp:prepared.value.stamp},signal,owner)
  assert.equal(collected.ok,true)
  assert.equal(collected.value.duplicate,false)
})
