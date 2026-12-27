import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createService} from '../host/service.mjs'
import {CONTEXT_KIND,CATALOG_KIND} from '../shared/context.mjs'
import {typedResource} from '../shared/library.mjs'

const release=fileURLToPath(new URL('../release/1.3.0/',import.meta.url))
const archive=path.join(release,'dsh-flow-studio-1.3.0.tgz')
const ref=({key,rev})=>({key,rev})
const setRef=({id,rev})=>({id,rev})
const note=(title,body,id=randomUUID())=>({type:'prompt',id,title,body})
const linkedDoc=(id,section)=>({type:'library',id,...section===undefined?{}:{section}})
const user=(text,id=randomUUID())=>({role:'user',id,source:{kind:'user',rpcId:id},content:[{type:'text',text}]})
const attached=(messages,kind=CONTEXT_KIND)=>messages.find(m=>m.source?.kind===kind)?.content[0].text

async function fixture(t){
  const directory=await mkdtemp(path.join(tmpdir(),'dsh-context-compat-'))
  const data=path.join(directory,'data')
  const services=new Set()
  t.after(async()=>{
    try{for(const svc of services)await svc.close()}
    finally{await rm(directory,{recursive:true,force:true})}
  })
  const alpha=path.join(directory,'alpha'),beta=path.join(directory,'beta')
  await Promise.all([mkdir(alpha),mkdir(beta)])
  const workspaces=[{id:'alpha',title:'甲项目',path:alpha,sessionIds:['target','peer','source']},
    {id:'beta',title:'乙项目',path:beta,sessionIds:['other']}]
  const events=[{type:'user/message',data:user('固定的旧摘录内容','excerpt')},
    {type:'user/message',data:user('同聊天未选中的正文','unselected')}]
  const ctx={workspaceRegistry:{list:()=>workspaces},sessionQuery:{async readSession(id){return {session:{id},events}}}}
  const move=(sid,id)=>{
    for(const w of workspaces)w.sessionIds=w.sessionIds.filter(session=>session!==sid)
    workspaces.find(w=>w.id===id).sessionIds.push(sid)
  }
  const open=(create=createService)=>{
    const svc=create({root:data,ctx});services.add(svc)
    const rpc=(op,q={},sid='target')=>svc.call('context.'+op,{sid,...q})
    const save=(preview,mode='linked',q={},sid)=>rpc('save',{
      spec:preview.spec,digest:preview.digest,rev:preview.previous?.rev,mode,...q
    },sid)
    const add=async(spec,mode='linked',q={},sid)=>save(await rpc('preview',{spec,scope:q.scope,targetWorkspace:q.targetWorkspace},sid),mode,q,sid)
    const document=(title,body)=>svc.call('library.save',{item:typedResource('doc',title,body)})
    const history=new Map()
    const step=async(sid='target',text='继续处理')=>{
      const message=user(text)
      const agent={id:sid,session:{id:sid,deriveMessages:()=>history.get(sid)||[]}}
      const result=await svc.chat.preStep({agent,signal:new AbortController().signal},{kind:'enter',messages:[message]})
      return result.messages.slice(1)
    }
    const commit=(messages,sid='target')=>{
      history.set(sid,[...(history.get(sid)||[]),...messages])
      for(const data of messages)svc.chat.committed({id:sid},{type:'user/message',data})
    }
    const close=async()=>{await svc.close();services.delete(svc)}
    return {svc,rpc,save,add,document,step,commit,close}
  }
  return {directory,data,open,move}
}

test('upgrades a 1.3.0 SQLite fixture without depending on a release archive',async t=>{
  const {data,open}=await fixture(t)
  await mkdir(data)
  const filename=path.join(data,'session-links.sqlite')
  const spec={type:'chat',id:'source',ids:['excerpt'],title:'已选旧聊天'}
  // Keep the 1.3 key and digest independent of the current implementation.
  const key='["chat","source"]'
  const body='用户 · 第 1 条\n固定的旧摘录内容'
  const digest=createHash('sha256').update(JSON.stringify([key,'chat',spec.title,body])).digest('hex')
  const legacy=[['target','always'],['peer','linked'],['other','once']]
  const original=new DatabaseSync(filename)
  try{
    original.exec(`
      CREATE TABLE context_sources(
        sid TEXT NOT NULL, key TEXT NOT NULL, rev TEXT NOT NULL, title TEXT NOT NULL,
        kind TEXT NOT NULL, spec TEXT NOT NULL, digest TEXT NOT NULL, chars INTEGER NOT NULL,
        mode TEXT NOT NULL, changed INTEGER NOT NULL, status TEXT NOT NULL, used INTEGER NOT NULL,
        PRIMARY KEY(sid,key)
      );
      CREATE INDEX input_context ON context_sources(sid,mode);
      CREATE TABLE context_paused(sid TEXT PRIMARY KEY);
      INSERT INTO context_paused VALUES ('target');
    `)
    const insert=original.prepare('INSERT INTO context_sources VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    for(const [sid,mode] of legacy)insert.run(sid,key,'legacy-'+sid,spec.title,'chat',JSON.stringify(spec),digest,body.length,mode,100,'',0)
  }finally{original.close()}

  const {rpc,step,commit}=open()
  for(const [sid,mode] of legacy){
    const {paused,items}=await rpc('list',{},sid)
    assert.equal(paused,sid==='target')
    assert.equal(items.length,1)
    const [row]=items
    assert.deepEqual({key:row.key,rev:row.rev,spec:row.spec,mode:row.mode,scope:row.scope,aliases:row.aliases,scene:row.scene},
      {key,rev:'legacy-'+sid,spec,mode,scope:'session',aliases:[],scene:''})
  }

  const upgraded=new DatabaseSync(filename,{readOnly:true})
  try{
    const tables=new Set(upgraded.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row=>row.name))
    for(const table of ['context_defaults','context_receipts','context_sets','context_usage']){
      assert.ok(tables.has(table),'missing migration table '+table)
      assert.equal(upgraded.prepare('SELECT COUNT(*) AS count FROM '+table).get().count,0)
    }
  }finally{upgraded.close()}

  assert.deepEqual(await step('target'),[])
  assert.deepEqual(await step('peer'),[])
  await rpc('pause',{paused:false})
  const persistent=await step('target')
  assert.match(attached(persistent),/固定的旧摘录内容/)
  assert.equal(attached(persistent,CATALOG_KIND),undefined)
  const once=await step('other')
  assert.match(attached(once),/固定的旧摘录内容/)
  assert.equal(attached(once,CATALOG_KIND),undefined)
  commit(once,'other')
  assert.equal((await rpc('list',{},'other')).items[0].mode,'linked')
  assert.deepEqual(await step('other'),[])
})

test('upgrades real 1.3.0 data without opting existing resources into automatic discovery',{
  skip:existsSync(archive)?false:'缺少历史安装包 release/1.3.0/dsh-flow-studio-1.3.0.tgz'
},async t=>{
  const {directory,open}=await fixture(t)
  const checksum=createHash('sha256').update(await readFile(archive)).digest('hex')
  assert.equal((await readFile(path.join(release,'SHA256SUMS.txt'),'utf8')).trim().split(/\s+/)[0],checksum)
  const unpack=spawnSync('tar',['-xzf',archive,'-C',directory],{encoding:'utf8',windowsHide:true})
  assert.equal(unpack.status,0,unpack.error?.message||unpack.stderr)
  const packageDir=path.join(directory,'package')
  assert.equal(JSON.parse(await readFile(path.join(packageDir,'package.json'),'utf8')).version,'1.3.0')
  const previous=await import(pathToFileURL(path.join(packageDir,'host/service.mjs')))
  const old=open(previous.createService)
  const doc=await old.document('验收文档','仅保存的首段\n\n应只发送一次的第二段\n\n这是未选中的第三段')
  const linked=linkedDoc(doc.id,0),once=linkedDoc(doc.id,1)
  const chat={type:'chat',id:'source',ids:['excerpt'],title:'旧会话摘录'}
  await old.add(linked,'linked')
  await old.add(once,'once')
  await old.add(chat,'always')
  await old.add(once,'once',{},'peer')
  await old.add(chat,'always',{},'peer')
  await old.rpc('pause',{paused:true})
  const before=await old.rpc('list')
  const originalDoc=await old.svc.call('library.read',{id:doc.id})
  assert.deepEqual(before.items.map(row=>row.mode),['linked','once','always'])
  await old.close()

  const now=open()
  const upgraded=await now.rpc('list')
  assert.equal(upgraded.paused,true)
  assert.deepEqual(upgraded.items.map(row=>[row.key,row.rev,row.mode]),before.items.map(row=>[row.key,row.rev,row.mode]))
  assert.ok(upgraded.items.every(row=>row.mode!=='auto'&&!row.aliases.length&&!row.scene))
  assert.deepEqual(await now.svc.call('library.read',{id:doc.id}),originalDoc)
  assert.deepEqual(await now.step(),[])
  await now.rpc('pause',{paused:false})
  const first=await now.step()
  assert.match(attached(first),/应只发送一次的第二段.*固定的旧摘录内容/)
  assert.doesNotMatch(attached(first),/仅保存的首段|未选中的第三段|同聊天未选中的正文/)
  assert.equal(attached(first,CATALOG_KIND),undefined)
  assert.equal((await now.rpc('list')).active,2)
  now.commit(first)
  const after=await now.rpc('list')
  assert.deepEqual(after.items.map(row=>row.mode),['linked','linked','always'])
  assert.equal(after.items[1].status,'sent')
  const second=attached(await now.step())
  assert.match(second,/沿用":true/)
  assert.doesNotMatch(second,/应只发送一次|固定的旧摘录内容/)

  await now.rpc('mode',{items:[ref(after.items[0])],mode:'auto'})
  const changed=await now.rpc('list')
  assert.deepEqual(changed.items.map(row=>row.mode),['auto','linked','always'])
  const messages=await now.step()
  assert.match(attached(messages,CATALOG_KIND),/验收文档/)
  assert.doesNotMatch(attached(messages,CATALOG_KIND),/仅保存的首段|应只发送一次|固定的旧摘录内容/)
  assert.doesNotMatch(attached(messages),/仅保存的首段|应只发送一次/)
  const peer=await now.rpc('list',{},'peer')
  assert.deepEqual(peer.items.map(row=>row.mode),['once','always'])
  const optedIn=await now.rpc('mode',{items:peer.items.map(ref),mode:'auto'},'peer')
  assert.deepEqual(optedIn.items.map(row=>row.mode),['auto','auto'])
  const peerMessages=await now.step('peer')
  assert.equal(attached(peerMessages),undefined)
  assert.match(attached(peerMessages,CATALOG_KIND),/验收文档.*旧会话摘录/s)
})

test('project and session settings override global values, hiding and pausing only the target',async t=>{
  const {open}=await fixture(t)
  const {rpc,add,step}=open()
  const global=note('全局约定','全局的检查步骤')
  const project=note('项目约定','甲项目的检查步骤',global.id)
  const local=note('本会话约定','当前会话的检查步骤',global.id)
  await add(global,'auto',{scope:'global'})
  await add(project,'auto',{scope:'project',targetWorkspace:'alpha'})
  await add(local,'auto')
  assert.equal((await rpc('list')).items[0].overrides,'project')
  assert.match(attached(await step()),/当前会话的检查步骤/)
  assert.match(attached(await step('peer')),/甲项目的检查步骤/)
  assert.match(attached(await step('other')),/全局的检查步骤/)

  const localRow=(await rpc('list')).items[0]
  let state=await rpc('mode',{mode:'linked',items:[ref(localRow)]})
  assert.equal(state.items[0].scope,'session')
  assert.equal(state.items[0].mode,'linked')
  assert.deepEqual(await step(),[])
  assert.match(attached(await step('peer')),/甲项目的检查步骤/)
  state=await rpc('drop',ref(state.items[0]))
  assert.equal(state.items[0].scope,'project')
  assert.equal(state.items[0].overrides,'global')
  assert.match(attached(await step()),/甲项目的检查步骤/)
  await assert.rejects(rpc('drop',ref(state.items[0])),/继承项/)
  const hidden=await rpc('mode',{mode:'linked',items:[ref(state.items[0])]})
  assert.equal(hidden.items[0].scope,'session')
  assert.equal(hidden.items[0].overrides,'project')
  assert.deepEqual(await step(),[])
  assert.equal((await rpc('drop',ref(hidden.items[0]))).items[0].scope,'project')

  await rpc('pause',{paused:true})
  assert.equal((await rpc('list')).paused,true)
  assert.equal((await rpc('list',{},'peer')).paused,false)
  assert.deepEqual(await step(),[])
  assert.match(attached(await step('peer')),/甲项目的检查步骤/)
  await rpc('pause',{paused:false})
  assert.match(attached(await step()),/甲项目的检查步骤/)
  const {items:[projectRow]}=await rpc('list',{scope:'project'})
  await rpc('drop',{scope:'project',targetWorkspace:'alpha',...ref(projectRow)})
  assert.equal((await rpc('list')).items[0].scope,'global')
  assert.match(attached(await step()),/全局的检查步骤/)
})

test('saved combinations preserve discovery annotations and roll back stale cross-session application',async t=>{
  const {open}=await fixture(t)
  const {svc,rpc,add,document}=open()
  const annotations={aliases:['refund-review','费审'],scene:'退款审批和复核'}
  const imported=note('退款操作','验证付款状态后再退款。')
  const local=note('退款操作','原有的本会话说明。')
  const doc=await document('退款约定','约定正文。')
  const sensitive=await document('敏感示例','password=example-secret')
  await add(imported,'auto',annotations,'peer')
  await add(linkedDoc(doc.id),'auto',{},'peer')
  await add(linkedDoc(sensitive.id),'linked',{},'peer')
  await add(local,'auto')
  await add(linkedDoc(doc.id),'linked')
  const origin=(await rpc('list',{},'peer')).items
  const saved=await rpc('setSave',{name:'Refund Plan',items:origin.map(ref)},'peer')
  assert.deepEqual(saved.titles,['退款操作','退款约定','敏感示例'])
  await assert.rejects(rpc('setSave',{name:' Ｒｅｆｕｎｄ　Ｐｌａｎ ',items:origin.map(ref)},'peer'),/组合已存在/)

  const preview=await rpc('setPreview',setRef(saved))
  const [incoming,existing,secret]=preview.items
  assert.equal(incoming.existing,null)
  assert.equal(existing.existing.mode,'linked')
  assert.equal(secret.sensitive,true)
  const pick=item=>({key:item.key,previous:item.existing?.rev??null})
  const targetBefore=await add(linkedDoc(doc.id),'auto',{},'target')
  await assert.rejects(rpc('setApply',{...setRef(saved),linkedOnly:false,items:[pick(incoming),pick(existing)]}),/目标会话已变更/)
  const rowsAfterFailure=(await rpc('list')).items
  assert.deepEqual(rowsAfterFailure.map(ref),targetBefore.items.map(ref))
  assert.ok(rowsAfterFailure.every(row=>row.key!==incoming.key))

  const fresh=await rpc('setPreview',setRef(saved))
  await assert.rejects(rpc('setApply',{...setRef(saved),linkedOnly:false,items:fresh.items.map(pick)}),/敏感/)
  assert.deepEqual((await rpc('list')).items.map(ref),targetBefore.items.map(ref))
  const applied=await rpc('setApply',{...setRef(saved),linkedOnly:false,items:fresh.items.map(pick),ack:true})
  assert.equal(applied.items.filter(row=>row.title==='退款操作').length,2)
  const added=applied.items.find(row=>row.key===incoming.key)
  assert.equal(added.mode,'auto')
  assert.deepEqual(added.aliases,annotations.aliases)
  assert.equal(added.scene,annotations.scene)
  assert.equal(applied.items.find(row=>row.key===secret.key).sensitive,true)

  const storedDoc=await svc.call('library.read',{id:doc.id})
  await svc.call('library.save',{item:{...storedDoc,body:'来源发生修改。'}})
  const unavailable=await rpc('setPreview',setRef(saved),'other')
  assert.match(unavailable.items[1].unavailable,/来源已变化/)
  assert.equal(unavailable.items[1].body,'')
  await assert.rejects(rpc('setApply',{...setRef(saved),linkedOnly:false,items:unavailable.items.slice(0,2).map(pick)},'other'),/来源已变化/)
  assert.deepEqual((await rpc('list',{},'other')).items,[])
  await rpc('setDelete',setRef(saved))
  await assert.rejects(rpc('setApply',{...setRef(saved),linkedOnly:false,items:[pick(incoming)]},'other'),/组合已变更/)
})

test('moving a session changes the inherited project and rejects stale project writes',async t=>{
  const {open,move}=await fixture(t)
  const {svc,rpc,save,add,step}=open()
  const alpha=note('甲配置','来自甲项目')
  const beta=note('乙配置','来自乙项目')
  const pending=note('尚未保存','需要等待来源解析')
  await add(alpha,'auto',{scope:'project',targetWorkspace:'alpha'})
  await add(beta,'auto',{scope:'project',targetWorkspace:'beta'},'other')
  await add(note('会话自身','会话仍保留'),'auto')
  const q={scope:'project',targetWorkspace:'alpha'}
  const preview=await rpc('preview',{...q,spec:pending})
  const resolve=svc.chat.sources.resolve.bind(svc.chat.sources)
  const {promise:started,resolve:notify}=Promise.withResolvers()
  const {promise:gate,resolve:releaseSource}=Promise.withResolvers()
  svc.chat.sources.resolve=async(...args)=>{
    if(args[1].id===pending.id){notify();await gate}
    return resolve(...args)
  }
  const failing=assert.rejects(save(preview,'auto',q),/刷新后重新确认/)
  await started
  move('target','beta')
  releaseSource()
  await failing
  await assert.rejects(rpc('list',q),/工作区已变化/)
  const current=await rpc('list')
  assert.equal(current.workspace,'beta')
  assert.deepEqual(current.items.map(row=>row.title),['乙配置','会话自身'])
  assert.match(attached(await step()),/来自乙项目/)
  assert.doesNotMatch(attached(await step()),/来自甲项目|需要等待来源解析/)
  assert.deepEqual((await rpc('list',{scope:'project',targetWorkspace:'alpha'},'peer')).items.map(row=>row.title),['甲配置'])
  assert.deepEqual((await rpc('list',{scope:'project',targetWorkspace:'beta'},'other')).items.map(row=>row.title),['乙配置'])
})
