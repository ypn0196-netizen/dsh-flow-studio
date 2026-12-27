import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import {Store} from './store.mjs'
import {Runner} from './runner.mjs'
import {Recorder} from './recorder.mjs'
import {Connections} from './connections.mjs'
import {Library} from './library.mjs'
import {Knowledge} from './knowledge.mjs'
import {SessionLinks} from './links.mjs'
import {harnessAdapter} from './harness.mjs'
import {inspectProject,projectInputs,detectLinks} from './projects.mjs'
import {checkDocument,checkSuite} from '../shared/plan.mjs'
import {plain,compose,scrub,requirements,cleanText} from '../shared/template.mjs'
import {ops,uid} from '../shared/defaults.mjs'
export function createService({root,ctx,roots,adapter,localOnly=false}={}){
  const store=new Store(root||path.join(process.env.DSH_HOME||path.join(os.homedir(),'.dsh'),'data','dsh-flow-studio'))
  adapter=adapter||harnessAdapter(ctx,{roots})
  const runner=new Runner(store,adapter,{localOnly,onError:e=>ctx?.logger?.error(e)})
  const recorder=new Recorder()
  const connections=new Connections(store,ctx)
  const library=new Library(store,adapter,ctx)
  const links=new SessionLinks({store,runner,library,ctx})
  const chat=links.chat
  const knowledge=new Knowledge(links)
  runner.options.trackSession=(row,node)=>links.track(row,node)
  async function call(method,q={},signal=new AbortController().signal){
    signal.throwIfAborted()
    if(!plain(q))throw Error('请求格式无效')
    if(method.startsWith('library.'))return library.call(method.slice(8),q,signal)
    if(method.startsWith('knowledge.'))return knowledge.call(method.slice(10),q,signal)
    if(method.startsWith('context.'))return chat.call(method.slice(8),q,signal)
    if(method.startsWith('links.'))return links.call(method.slice(6),q,signal)
    switch(method){
      case 'list':return store.list()
      case 'get':return store.get(q.id,q.version)
      case 'save':return store.save(q.document,q.version)
      case 'archive':return store.archive(q.id,q.archived)
      case 'inventory':return adapter.inventory(q.document?checkDocument(q.document):undefined)
      case 'connections':return connections.list()
      case 'connectionSave':case 'connectionOn':case 'connectionOff':case 'connectionRemove':
        return connections.update(method,q)
      case 'inspect':return runner.inspect(checkDocument(q.document),q.options)
      case 'project':return inspectProject(q.project,adapter.rootsNow(),{material:!!q.material})
      case 'detect':return detectLinks(checkDocument(q.document),adapter.rootsNow())
      case 'skill':return adapter.skill(q.id,q.project,signal)
      case 'resolve':{
        const doc=checkDocument(q.document)
        const n=doc.nodes.find(n=>n.id===q.node)
        if(!n)throw Error('未找到节点')
        const p=doc.projects.find(p=>p.id===n.project)
        const {summary}=await runner.inspect(doc)
        const issue=summary.errors.find(e=>!e.node||e.node===n.id)
        if(issue)throw Error(issue.message)
        const material=await projectInputs(doc,n,summary.previews[n.id]?.nodeRefs,adapter.rootsNow())
        const bodies=Object.create(null)
        for(const id of requirements(doc,n).skills)if(id.startsWith('dsh:'))bodies[id]=(await adapter.skill(id,p,signal)).content
        const steps=Object.fromEntries(doc.nodes.filter(x=>x.kind==='compose'&&summary.previews[x.id]?.text).map(x=>[x.id,{text:summary.previews[x.id].text}]))
        return scrub(compose(doc,n,{...material,steps},{skillBodies:bodies,preview:true}),120000)
      }
      case 'probe':case 'restart':{
        if(!q.confirmed)throw Error('此操作需要明确确认')
        return adapter.manager(method,q.name,signal)
      }
      case 'start':{
        const {document,version}=await store.get(q.id)
        if(version!==q.version)throw Error('工作流已改变，请重新预检')
        if(q.options?.originSessionId!=null)links.validate(q.options.originSessionId)
        return runner.start(document,version,q.options||{})
      }
      case 'status':return runner.status(q.id,!!q.full)
      case 'control':return runner.control(q.id,q.action,q.answer)
      case 'history':return store.history(q.flow)
      case 'artifact':return store.artifact(q.id,q.node,q.file,q.offset)
      case 'recordStart':{
        if(!q.confirmed)throw Error('启动独立测试浏览器前请明确确认')
        return recorder.start(q.url,q.role)
      }
      case 'recordState':return recorder.state()
      case 'recordStop':return recorder.stop()
      case 'debugTool':{
        if(!q.confirmed||!plain(q.args))throw Error('请确认工具与 JSON 参数')
        const inv=await adapter.inventory()
        if(!inv.tools.some(t=>t.name===q.tool))throw Error('未在宿主中找到该工具')
        const result=await adapter.callTool({node:{kind:'mcp',tool:q.tool},tools:[q.tool],project:{root:q.root},
          signal:AbortSignal.any([signal,AbortSignal.timeout(60000)])},q.args)
        return scrub(result,9000)
      }
      case 'aiDraft':{
        if(!q.confirmed||!q.description?.trim())throw Error('请填写生成要求并确认')
        const e2e=q.type==='e2e'
        const prompt=e2e?
          '给当前应用草拟一段 Playwright 操作序列。只返回 JSON 数组，不运行操作。允许动作 '+JSON.stringify(ops)+'。对象字段 op、role（固定 '+(q.role||'buyer')+'）、selector（CSS 或 role=button|按钮名）、path（站内相对路径）、value、method、status、body、save。请求必须含 status。禁止带凭据，测试必须含断言。不生成 include、mock、外部脚本。':
          '分析以下测试记录或任务描述并给出可执行的修复建议。优先找业务原因，保持既有断言，不修改文件，不发起外部请求。'
        const result=await adapter.ask({node:{kind:'agent',mode:'read'},tools:[],project:{root:q.root},
          signal:AbortSignal.any([signal,AbortSignal.timeout(180000)])},prompt+'\n\n以下是输入材料\n'+cleanText(q.description,10000))
        if(!e2e)return {text:cleanText(result.text)}
        const steps=JSON.parse(result.text.replace(/^\s*\x60{3}(?:json)?\s*|\x60{3}\s*$/ig,''))
        if(!Array.isArray(steps)||!steps.length||steps.length>80||steps.some(s=>!plain(s)||!Object.hasOwn(ops,s.op)||['include','mock'].includes(s.op)))throw Error('生成的动作不合法，未修改场景')
        if(!steps.some(s=>['assert','expectCount','expectText','expectVisible','expectURL'].includes(s.op)))throw Error('生成结果缺少断言，未修改场景')
        return steps.map(s=>({...s,id:uid('step'),role:q.role||'buyer'}))
      }
      default:throw Error('未知的编排操作 '+method)
    }
  }
  return {store,runner,recorder,library,links,chat,knowledge,call,async close(){await Promise.all([runner.close(),recorder.stop()]);await links.close();await library.close();connections.close()}}
}
export function ownerRpc(service){
  const chunks=new Map()
  function ticket(peer,kind,item){
    if(chunks.size>=12)throw Error('传输过多，请稍后重试')
    const id=randomUUID();chunks.set(id,{peer,kind,expires:Date.now()+120000,...item});return id
  }
  return async(method,q,signal,peer)=>{
    const fail=(message,code='flow/invalid')=>({ok:false,error:{code,message:cleanText(message,1800),details:{}}})
    if(peer?.principal?.kind!=='owner')return fail('仅 DSH 所有者可以访问开发编排','flow/forbidden')
    try{
      signal.throwIfAborted()
      for(const [key,v] of chunks)if(v.expires<Date.now())chunks.delete(key)
      if(method==='begin'){
        if(!['save','inspect','resolve','inventory','detect','library.save','library.decode'].includes(q.method))throw Error('不支持此类分段传输')
        return {ok:true,value:ticket(peer,'upload',{method:q.method,data:''})}
      }
      if(['part','append','finish'].includes(method)){
        const entry=chunks.get(q.ticket)
        if(!entry||entry.peer!==peer)throw Error('传输已过期')
        if(method==='part'&&entry.kind==='download'){
          if(q.offset!==entry.offset)throw Error('下载位置不匹配')
          const value=entry.data.slice(entry.offset,entry.offset+100000);entry.offset+=value.length
          if(entry.offset===entry.data.length)chunks.delete(q.ticket)
          return {ok:true,value}
        }
        if(entry.kind!=='upload')throw Error('传输类型不匹配')
        if(method==='append'){
          const max=entry.method==='library.decode'?8600000:entry.method==='library.save'?2450000:900000
          if(typeof q.text!=='string'||q.offset!==entry.data.length||q.text.length>100000||entry.data.length+q.text.length>max)throw Error('上传内容或长度无效')
          entry.data+=q.text;return {ok:true,value:true}
        }
        if(method!=='finish')throw Error('传输动作无效')
        chunks.delete(q.ticket);method=entry.method;q=JSON.parse(entry.data)
      }
      const body=JSON.stringify((await service.call(method,q,signal))??null)
      if(body.length>140000){
        if(body.length>12000000)throw Error('结果过大，请减少步骤或用例数量')
        return {ok:true,value:{_transfer:ticket(peer,'download',{data:body,offset:0}),length:body.length}}
      }
      return {ok:true,value:JSON.parse(body)}
    }catch(e){return fail(e?.message||e)}
  }
}
