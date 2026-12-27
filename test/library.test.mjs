import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir} from 'node:fs/promises'
import path from 'node:path'
import {createService,ownerRpc} from '../host/service.mjs'
import {nativeRpc} from '../client/api.mjs'
import {createLibraryBridge} from '../client/library-bridge.mjs'
import {cleanCategory,combineContent,paragraphs,fieldsOf,fillFields,typedResource,normalized,LIB_KINDS} from '../shared/library.mjs'
import {nativeRoots} from '../host/projects.mjs'
import {docxSample,pdfSample} from './library-helpers.mjs'
await mkdir('.dev',{recursive:true})
const roots=[{id:'shop',title:'商城前台',path:process.cwd()},{id:'admin',title:'管理端',path:path.resolve('client')}]
const setup=async(t,ctx,dir)=>{
  const root=dir||await mkdtemp(path.resolve('.dev/favorites-test-'))
  const service=createService({root,ctx,roots})
  t.after(()=>service.close())
  const call=(name,input={})=>service.call('library.'+name,input)
  const save=item=>call('save',{item})
  return {root,service,call,save}
}
const pick=({id,stamp,version},section)=>({id,stamp,version,section})
test('消息和目标组合原子保存，过期组合不会产生孤立副本',async t=>{
  const {call,save}=await setup(t)
  const a=await save(typedResource('prompt','标题','第一段'))
  const b=await save({title:'已存组合',kind:'bundle',picks:[pick(a)]})
  const result=await call('save',{item:typedResource('clip','回复','正文'),bundle:{id:b.id,version:b.version}})
  assert.equal((await call('read',{id:b.id})).members[1].id,result.id)
  await assert.rejects(call('save',{item:typedResource('clip','旧','内容'),bundle:{id:b.id,version:b.version}}),/目标组合已更新/)
  assert.equal((await call('query')).total,3)
})
test('用户主动保存的资料跨启动可查，中文、别名、分类、正文与最近使用',async t=>{
  const {root,service,call,save}=await setup(t)
  const base=typedResource('doc','订单接口','提交规则\n\n'+('字'.repeat(300))+'联合查询请检查网关。',{category:'接口文档/商城/下单',pins:['shop'],tags:'订单，PAY'})
  const saved=await save(base)
  await save(typedResource('prompt','管理端要求','操作员登录',{pins:['admin']}))
  await save(typedResource('clip','未固定','临时信息'))
  assert.equal((await call('query',{workspace:'admin',filter:'pinned'})).total,1)
  assert.equal((await call('query',{workspace:'shop',filter:'pinned'})).items[0].title,'订单接口')
  assert.equal((await call('query',{workspace:'admin',q:'PAY 网关'})).items[0].id,saved.id)
  assert.match((await call('query',{q:'联合查询'})).items[0].preview,/联合查询/)
  assert.equal((await call('query',{category:'接口文档/商城'})).total,1)
  assert.equal((await call('query',{filter:'recent'})).total,0)
  await call('used',{ids:[saved.id,saved.id]})
  assert.equal((await call('query',{filter:'recent'})).items[0].uses,1)
  await service.close()
  const other=await setup(t,null,root)
  assert.equal((await other.call('read',{id:saved.id})).body,base.body)
  assert.equal((await other.call('query')).total,3)
})
test('组合保留选段与顺序、可显式替换旧快照、不会跟随删除',async t=>{
  const {call,save}=await setup(t)
  const doc=await save(typedResource('doc','说明','段落 1\n\n段落 2'))
  const prompt=await save(typedResource('prompt','短语','先复现'))
  let group=await save({kind:'bundle',title:'联调',picks:[pick(doc,1),pick(prompt)]})
  let r=await call('read',{id:group.id});assert.deepEqual(r.members.map(m=>m.body),['段落 2','先复现'])
  group=await save({...r,order:[1,0]})
  const updated=await save({...prompt,body:'只定位'})
  await assert.rejects(call('prepare',{picks:[pick(prompt)]}),/已经更新/)
  await assert.rejects(save({...group,appendPicks:[pick(updated)]}),/旧版/)
  assert.match((await call('read',{id:group.id})).body,/先复现/)
  group=await save({...group,appendPicks:[pick(updated)],updateSnapshot:true})
  await assert.rejects(save({...group,appendPicks:[pick(updated)]}),/无需重复/)
  await call('archive',{id:doc.id,version:doc.version})
  await assert.rejects(call('prepare',{picks:[pick(doc)]}),/回收站/)
  const archived=await call('read',{id:doc.id,archived:true})
  await assert.rejects(call('purge',{id:doc.id,version:archived.version,confirmTitle:'other'}),/确认/)
  await call('purge',{id:doc.id,version:archived.version,confirmTitle:'说明'})
  r=await call('read',{id:group.id})
  assert.match(r.body,/只定位/);assert.match(r.body,/段落 2/);assert.doesNotMatch(r.body,/段落 1/)
  await assert.rejects(save({kind:'bundle',title:'嵌套',picks:[pick(group)]}),/嵌套/)
})
test('修改分类和项目固定不会使段落失效；过时编辑无法覆盖已保存版本',async t=>{
  const {call,save}=await setup(t)
  const note=await save(typedResource('doc','文档','a\n\nb',{category:'移动前/子分类'}))
  const p=pick(note,1)
  await call('pin',{id:note.id,version:note.version,workspace:'admin',on:true})
  const {rev}=await call('query')
  await call('category',{revision:rev,path:'移动前',to:'技术方案/移动后',op:'rename'})
  assert.equal((await call('read',{id:note.id})).category,'技术方案/移动后/子分类')
  assert.match((await call('prepare',{picks:[p]})).text,/段.*\nb$/s)
  await assert.rejects(save({...note,body:'changed'}),/已在其他窗口更新/)
  await assert.rejects(call('category',{revision:rev,path:'新',op:'create'}),/刷新/)
  await assert.rejects(call('category',{revision:(await call('query')).rev,path:'技术方案',op:'remove'}),/子分类/)
  assert.throws(()=>cleanCategory('@none'),/保留/)
  assert.throws(()=>cleanCategory('a/../../b'),/分类/)
  assert.throws(()=>cleanCategory('a//b'),/分类/)
  await assert.rejects(save(typedResource('doc','a','b',{pins:['not-a-workspace']})),/失效/)
})
test('插入原文保留缩进与换行，普通模板和显式填空不混淆',async t=>{
  const {call,save}=await setup(t)
  const text='    foo()\n\tbar()\n'
  const r=await save(typedResource('clip','代码',text))
  assert.equal((await call('prepare',{picks:[pick(r)],raw:true})).text,text)
  const template='{{填入：模块}} / {{填入:模块}} / {{input.id}}'
  assert.deepEqual(fieldsOf(template),['模块'])
  assert.equal(fillFields(template,{模块:'订单'}),'订单 / 订单 / {{input.id}}')
  assert.throws(()=>fillFields(template,{}),/请填写/)
  assert.throws(()=>combineContent([{kind:'prompt',body:'a'.repeat(64001)}]),/64,000/)
  assert.deepEqual(paragraphs('# 开头\n\n示例\n\n第二段'),['# 开头\n示例','第二段'])
})
test('0.4 多目录与 0.3 工作区能识别，未选中的消息与隐藏内容不可误收录',async t=>{
  const ctx={workspaceRegistry:{list:()=>[{id:'w',title:'目录',defaultEnvironmentId:'e',sessionIds:['session-x']}],
    environments:{mainDirectory:id=>roots[0].path,get:id=>({resources:roots.map(x=>({kind:'dir',path:x.path}))})}},
    sessionQuery:{readSession:async()=>({events:[
      {type:'user/message',data:{id:'u',source:{kind:'user'},content:[{type:'text',text:'问题'}]}},
      {type:'assistant/message',data:{message:{id:'a',content:[{type:'reasoning',text:'不可显示'},{type:'text',text:'回复'}]}}},
      {type:'user/message',data:{id:'h',source:{kind:'plugin'},content:[{type:'text',text:'附加内容'}]}}
    ]})}}
  assert.equal(nativeRoots(ctx).length,2)
  assert.equal(nativeRoots({workspaceRegistry:{list:()=>roots}}).length,2)
  const {call}=await setup(t,ctx)
  assert.equal((await call('query',{sessionId:'session-x'})).workspace,'w')
  assert.equal((await call('message',{sessionId:'session-x',role:'assistant',messageId:'a'})).text,'回复')
  assert.equal((await call('message',{sessionId:'session-x',role:'user',messageId:'u'})).text,'问题')
  for(const id of ['h','missing','a'])await assert.rejects(call('message',{sessionId:'session-x',role:'user',messageId:id}),/找不到/)
})
test('仅允许所有者访问，真实分段 RPC 可传较长文档、DOCX 和多页 PDF',async t=>{
  const {service}=await setup(t)
  const receive=ownerRpc(service),peer={principal:{kind:'owner'}},signal=new AbortController().signal
  assert.equal((await receive('library.query',{},signal,{principal:{kind:'guest'}})).ok,false)
  const rpc=nativeRpc({connection:{rpc:{call:(c,m,q,s)=>receive(m,q,s,peer)}}})
  const docx=await rpc('library.decode',{format:'docx',data:docxSample().toString('base64')})
  assert.match(docx,/网关 & 订单/);assert.doesNotMatch(docx,/unrelated/)
  const pdf=await rpc('library.decode',{format:'pdf',data:pdfSample().toString('base64')})
  assert.match(pdf,/Sample 1\b/);assert.match(pdf,/Sample 11\b/)
  const body='中文正文'.repeat(66000)
  const doc=await rpc('library.save',{item:typedResource('doc','长文档',body)})
  assert.equal((await rpc('library.read',{id:doc.id})).body,body)
  await assert.rejects(rpc('library.prepare',{picks:[pick(doc)]}),/64,000/)
  await assert.rejects(rpc('library.decode',{format:'docx',data:'unrecognized!'}),/支持/)
})
test('快捷入口与侧栏按会话共享多选；草稿变化则拒绝晚到的插入',async()=>{
  let rev=0,sid='A',inserted=0
  const api={captureInsertion:()=>({start:0,end:0,draftRev:rev}),insertText:()=>{inserted++;return true},insertQuote:()=>true}
  const bridge=createLibraryBridge(null,async()=>true,{preview:{current:()=>sid,input:()=>({actions:api,state:{getSnapshot:()=>({draft:'',draftRev:rev,phase:'plain'})}})}})
  bridge.toggle(sid,{id:'one',version:1})
  assert(bridge.isMulti('A'));assert(!bridge.isMulti('B'))
  const captured=bridge.capture(sid);rev++
  await assert.rejects(bridge.put({sid,captured,mode:'insert',prepared:{text:'late',items:[]}}),/草稿/)
  assert.equal(inserted,0)
  await bridge.put({sid,captured:bridge.capture(sid),mode:'quote',prepared:{text:'other',items:[{id:'two'}]}})
  assert.equal(bridge.picks(sid).length,1)
  bridge.updated({id:'two',version:2})
  assert.equal(bridge.recentSelection(sid)[0].version,undefined)
  bridge.destroy()
})
