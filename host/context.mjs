import {randomUUID} from 'node:crypto'
import {ContextSources} from './context-sources.mjs'
import {CONTEXT_KIND,CONTEXT_LIMIT,MAX_ACTIVE,MAX_SOURCES,MODES,frameContext} from '../shared/context.mjs'
import {ContextLayers,parseRow,checkTotals,limits,validateScope} from './context-layers.mjs'
import {ContextSets} from './context-sets.mjs'
import {projectCatalog,projectSuggestions} from './context-projects.mjs'
import {skillCatalog} from './context-skill.mjs'
import {ContextDiscovery,describe,splitAuto,idFor} from './context-discovery.mjs'
import {activeRow,deliveryInfo,deliveryKey,framePrompts,isPrompt,validatePolicy,wantsPrompt} from './prompt-policy.mjs'
export {setupContextTables,mergeContextCounts} from './context-layers.mjs'

const stale='关联资料已变化，请刷新后重新确认'
const changed='来源内容已变化或不可用，请重新选取'
const checkMode=mode=>{
  if(typeof mode!=='string'||!Object.hasOwn(MODES,mode))throw Error('未知的注入模式')
  return mode
}
function freeze(value){
  if(value&&typeof value==='object'&&!Object.isFrozen(value)){
    for(const item of Object.values(value))freeze(item)
    Object.freeze(value)
  }
  return value
}
function canArm(item,ack){
  if(item.needsInput)throw Error('有待填的占位符，请先填好提示词中的空项')
  if(item.sensitive&&!ack)throw Error('内容可能包含敏感信息，请预览并确认后再开启注入')
}
function eligible(m){
  return m?.source?.kind==='user'&&typeof m.source.rpcId==='string'&&!!m.source.rpcId&&
    (m.source.principal===undefined||m.source.principal?.kind==='owner')&&m.content?.length>0
}
function asContext(bundle,records,personal=false){
  return freeze({id:randomUUID(),role:'user',source:{kind:CONTEXT_KIND,form:personal?'instructions':'recall',version:1,entries:records},
    content:[{type:'text',text:personal?framePrompts(bundle):frameContext(bundle)}]})
}

function skillMessage(item,entry){
  return freeze({id:randomUUID(),role:'user',source:{kind:'skill-invocation',name:item.spec.id,form:'instructions',flowStudio:entry},
    content:[{type:'text',text:item.body}]})
}
function recorded(m){
  const src=m?.source
  if(src?.kind===CONTEXT_KIND&&Array.isArray(src.entries))return src.entries
  if(src?.kind==='skill-invocation'&&src.flowStudio?.rev)return [src.flowStudio]
  return []
}
// Do not indefinitely hold a chat open for an unavailable history provider.
async function resolveForSend(sources,sid,row,signal){
  let timer,abort
  const controller=new AbortController()
  const stopped=new Promise(resolve=>{
    abort=()=>{controller.abort();resolve(null)}
    timer=setTimeout(abort,5000)
    if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true})
  })
  try{
    return await Promise.race([sources.resolve(sid,JSON.parse(row.spec),controller.signal),stopped])
  }finally{
    clearTimeout(timer)
    signal.removeEventListener('abort',abort)
  }
}

export class ChatContext {
  constructor(links){
    this.links=links
    this.sources=new ContextSources(links)
    this.layers=new ContextLayers(links)
    this.sets=new ContextSets(this)
    this.discovery=new ContextDiscovery(this)
  }
  get db(){return this.links.db}
  canArm(item,ack){canArm(item,ack)}
  paused(sid){return !!this.db.prepare('SELECT 1 FROM context_paused WHERE sid=?').get(sid)}
  rows(sid,scope){return this.layers.rows(sid,scope)}
  summary(sid,scope='session'){
    const rows=this.rows(sid,scope),workspace=this.layers.project(sid)
    const paused=this.paused(sid),overLimit=limits(rows)
    const active=rows.filter(activeRow)
    const workspaceName=this.links.library.workspaces().find(w=>w.id===workspace)?.name||''
    return {paused,scope,workspace,workspaceName,overLimit,items:rows.map(parseRow),active:active.length,
      usage:this.discovery.usage(sid),chars:active.reduce((n,r)=>n+r.chars,0)}
  }
  // Called inside SessionLinks.inherit's transaction. Never carry an armed mode between targets.
  inherit(from,to,items){
    if(!Array.isArray(items)||items.length>MAX_SOURCES)throw Error('请选择有效的关联资料')
    const insert=this.db.prepare("INSERT OR IGNORE INTO context_sources VALUES(?,?,?,?,?,?,?,?,?,?,'',0)")
    const existing=new Set(this.rows(to).map(r=>r.key))
    let count=0
    for(const entry of items){
      const row=this.layers.match(from,entry),spec=JSON.parse(row.spec)
      if(spec.type==='chat'&&spec.id===to)throw Error('不能继承指向当前会话的关联')
      if(spec.type==='flow'&&!this.db.prepare('SELECT 1 FROM chat_flows WHERE sid=? AND flow=?').get(to,spec.flow))throw Error('请同时勾选「'+row.title+'」所属的编排')
      if(row.scope!=='session')throw Error('仅可继承会话自己的来源')
      if(row.status==='skipped')throw Error('来源已失效，请在原会话重新确认')
      if(existing.has(row.key))continue
      const mode=entry.auto===true&&row.mode==='auto'&&!spec._index?.sensitive?'auto':'linked'
      if(isPrompt(row)){
        spec._index={...spec._index,policy:row.policy}
        delete spec._index.delivery
      }
      count+=insert.run(to,row.key,randomUUID(),row.title,row.kind,JSON.stringify(spec),row.digest,row.chars,mode,Date.now()).changes
    }
    checkTotals(this.rows(to))
    return count
  }

  atomic(task){
    this.db.exec('BEGIN IMMEDIATE')
    try{const result=task();this.db.exec('COMMIT');return result}
    catch(e){this.db.exec('ROLLBACK');throw e}
  }

  async save(sid,q,signal,scope){
    const mode=checkMode(q.mode)
    const owner=this.layers.owner(sid,scope)
    const item=await this.sources.resolve(sid,q.spec,signal)
    signal.throwIfAborted()
    if(q.digest!==item.digest)throw Error(changed)
    if(mode!=='linked')canArm(item,q.ack===true)
    return this.atomic(()=>{
      if(owner!==this.layers.owner(sid,scope))throw Error(stale)
      const old=this.rows(sid,scope),prev=old.find(r=>r.key===item.key)
      if((prev?.rev??null)!==(q.rev??null))throw Error(stale)
      if(q.replace&&q.replace.key!==item.key){
        const oldSource=this.layers.match(sid,q.replace,scope)
        if(oldSource.scope!==scope||oldSource.kind!==item.kind||prev)throw Error('目标来源已存在或不可替换，请单独编辑')
        this.layers.remove(sid,scope,oldSource)
      }
      const value=mode==='auto'?describe(item,q,prev):item
      if(q.rearm!==undefined&&typeof q.rearm!=='boolean')throw Error('请确认重新发送设置')
      if(q.rearm&&(scope!=='session'||mode!=='auto'||!prev||!isPrompt(prev)||prev.policy!=='once'||
        !deliveryInfo(prev).delivered||value.spec._index?.policy!=='once'||prev.digest!==item.digest))throw Error('只能在本会话重新发送已确认的单次提示词')
      this.layers.put(sid,scope,value,mode,prev,q.rearm===true)
      const fresh=this.rows(sid,scope)
      if(!prev||mode!=='linked')checkTotals(fresh)
      return this.summary(sid,scope)
    })
  }
  async setMode(sid,q,signal,scope){
    const mode=checkMode(q.mode)
    if(!Array.isArray(q.items)||!q.items.length||q.items.length>MAX_SOURCES)throw Error('请选择关联内容')
    const selection=new Map(q.items.map(it=>[it.key,this.layers.match(sid,it,scope)]))
    if(mode!=='linked'){
      if(mode!=='auto'&&selection.size>MAX_ACTIVE)throw Error('每次最多注入 '+MAX_ACTIVE+' 项')
      await Promise.all([...selection.values()].map(async row=>{
        const item=await this.sources.resolve(sid,JSON.parse(row.spec),signal)
        if(item.digest!==row.digest)throw Error(changed)
        canArm(item,false)
        if(mode==='auto')row.spec=JSON.stringify(describe(item,{},row).spec)
      }))
    }
    signal.throwIfAborted()
    return this.atomic(()=>{
      for(const row of selection.values()){
        this.layers.match(sid,row,scope)
        this.layers.put(sid,scope,{...row,spec:JSON.parse(row.spec)},mode,row)
      }
      if(mode!=='linked')checkTotals(this.rows(sid,scope))
      return this.summary(sid,scope)
    })
  }
  async skillBatch(sid,q,signal,scope,preview){
    const owner=this.layers.owner(sid,scope)
    const picks=preview&&Array.isArray(q.ids)?q.ids.map(id=>({id})):q.items
    if(!Array.isArray(picks)||!picks.length||picks.length>80||picks.some(p=>typeof p?.id!=='string')||
      new Set(picks.map(p=>p.id)).size!==picks.length)throw Error('一次请选择 1 至 80 个不同的技能')
    const rows=[]
    let total=0
    for(let i=0;i<picks.length;i+=5){
      const group=await Promise.all(picks.slice(i,i+5).map(async pick=>{
        const spec={type:'skill',workspace:q.workspace,id:pick.id}
        try{
          const item=await this.sources.resolve(sid,spec,signal)
          if(!preview){
            if(pick.digest!==item.digest)throw Error(changed)
            canArm(item,q.ack===true)
            return describe(item)
          }
          if(item.sensitive){
            total+=item.body.length
            if(total>1500000)throw Error('请单独查看并添加这个长技能')
          }
          return {...item,body:item.sensitive?item.body:'',unavailable:''}
        }catch(error){
          if(!preview)throw error
          return {spec,title:pick.id,unavailable:error.message,body:'',sensitive:false,chars:0}
        }
      }))
      signal.throwIfAborted()
      rows.push(...group)
    }
    if(preview)return rows
    return this.atomic(()=>{
      if(owner!==this.layers.owner(sid,scope))throw Error(stale)
      const keys=new Set(this.rows(sid,scope).map(row=>row.key))
      if(rows.some(item=>keys.has(item.key)))throw Error('部分技能已加入，请刷新后重选')
      for(const item of rows)this.layers.put(sid,scope,item,'auto')
      checkTotals(this.rows(sid,scope))
      return this.summary(sid,scope)
    })
  }
  async call(op,q,signal){
    await this.links.ready()
    signal.throwIfAborted()
    const sid=this.links.validate(q.sid),scope=validateScope(q.scope)
    if(scope==='project'&&q.targetWorkspace!==undefined&&q.targetWorkspace!==this.layers.project(sid))throw Error('会话工作区已变化，请重新打开项目默认配置')
    if(op==='list')return this.summary(sid,scope)
    if(op==='usage')return this.discovery.usage(sid)
    if(op==='reference'){
      if(scope!=='session'||this.paused(sid))throw Error('请先恢复会话上下文')
      const row=this.layers.match(sid,q)
      if(row.mode!=='auto')throw Error('请先把这项资料加入会话')
      const direct=splitAuto(this.rows(sid)).direct.some(item=>item.rev===row.rev)
      const title='「'+row.title.replace(/[\r\n]/g,' ').slice(0,90)+'」'
      return {title:row.title,text:direct?'本次请特别遵循'+title+'。':'本次请先用 flow_context 读取'+title+'（id '+idFor(sid,row.rev)+'），再结合我的问题处理。'}
    }
    if(op==='projectSuggestions')return projectSuggestions(this.links,sid,q,signal)
    if(op==='catalog')return projectCatalog(this.links,sid)
    if(op==='skills')return skillCatalog(this.links,q.workspace,signal,sid)
    if(op==='skillBatchPreview'||op==='skillBatchAdd')return this.skillBatch(sid,q,signal,scope,op==='skillBatchPreview')
    if(op.startsWith('set')){
      if(scope!=='session')throw Error('请在本会话中管理组合')
      return this.sets.call(op,sid,q,signal)
    }
    if(op==='projects'){
      const workspaces=new Map(this.links.library.workspaces().map(w=>[w.id,w.name]))
      return (this.links.ctx?.workspaceRegistry?.list?.()||[]).map(w=>({
        id:String(w.id),name:workspaces.get(String(w.id))||w.title||String(w.id),ids:[...w.sessionIds||[]]
      }))
    }
    if(op==='messages')return this.sources.messages(sid,q)
    if(op==='original')return this.sources.original(sid,q)
    if(op==='flowParts')return (await this.sources.flowParts(sid,q.flow)).map(({body,...row})=>({...row,chars:body.length}))
    if(op==='preview'){
      const item=await this.sources.resolve(sid,q.spec,signal)
      const old=this.rows(sid,scope).find(row=>row.key===item.key)
      const policy=item.kind==='prompt'?{policy:item.chars>CONTEXT_LIMIT?'lazy':validatePolicy(old?.policy,item.chars),
        delivered:!!(old?.digest===item.digest&&deliveryInfo(old).delivered)}:{}
      return {...item,...policy,previous:old?parseRow(old):null,changed:!!old&&old.digest!==item.digest}
    }
    if(op==='save')return this.save(sid,q,signal,scope)
    if(op==='mode')return this.setMode(sid,q,signal,scope)
    if(op==='drop'){
      const row=this.layers.match(sid,q,scope)
      return this.atomic(()=>{
        this.layers.remove(sid,scope,row)
        if(scope==='session'&&!this.rows(sid).length)this.db.prepare('DELETE FROM context_paused WHERE sid=?').run(sid)
        return this.summary(sid,scope)
      })
    }
    if(op==='pause'){
      if(scope!=='session'||typeof q.paused!=='boolean')throw Error('请在本会话中指定暂停状态')
      this.db.prepare(q.paused?'INSERT OR IGNORE INTO context_paused VALUES(?)':'DELETE FROM context_paused WHERE sid=?').run(sid)
      return this.summary(sid)
    }
    throw Error('未知的会话注入操作')
  }
  // Only DSH's durable event consumes a one-shot. A late event may not
  // change settings edited while the corresponding step was in flight.
  committed(session,event){
    if(this.db)this.discovery.event(session,event,eligible)
    if(event.type!=='user/message'||!this.db)return
    const entries=recorded(event.data)
    if(!entries.length||entries.length>MAX_ACTIVE+12)return
    this.atomic(()=>{
      const current=this.rows(session.id)
      const rows=new Map(current.map(r=>[r.rev,r]))
      const deliveries=new Map(current.filter(isPrompt).map(r=>[deliveryKey(r),r]))
      for(const entry of entries){
        const row=rows.get(entry?.rev)||deliveries.get(entry?.delivery)
        if(row&&row.mode!=='linked'&&(entry.digest===row.digest||
          isPrompt(row)&&entry.promptStamp&&entry.promptStamp===JSON.parse(row.spec)._index?.promptStamp)){
          this.layers.mark(session.id,row,entry.full?'sent':'reused')
          this.discovery.log(session.id,row,row.mode==='auto'?'prompt':'legacy',entry.full?'已随消息提供':'沿用前文')
        }
      }
    })
  }
  async preStep({agent,signal,turn},decision){
    if(decision.messages?.some(m=>m.source?.kind==='user'))this.discovery.revoke(agent.session)
    if(decision.kind!=='enter'||signal.aborted||!decision.messages?.some(eligible))return decision
    if(decision.messages.some(m=>recorded(m).length||m.source?.kind==='user'&&!eligible(m)))return decision
    const sid=agent.session.id
    if(!sid||agent.id!==sid)return decision
    await this.links.ready()
    if(this.paused(sid))return decision
    const configured=this.rows(sid)
    if(!configured.length&&!this.discovery.usage(sid).at)return decision
    const {direct,refs}=splitAuto(configured)
    const visible=new Set()
    const history=agent.session.deriveMessages?.()||[]
    for(const m of history){
      for(const e of recorded(m))if(e?.full)visible.add(e.delivery||e.digest)
    }
    const pending=limits(configured)?[]:[...direct.filter(r=>wantsPrompt(r,visible)),
      ...configured.filter(r=>r.mode==='once'||r.mode==='always')]
    const results=await Promise.all(pending.map(async row=>{
      try{
        const item=await resolveForSend(this.sources,sid,row,signal)
        if(!item)return {row,retry:true}
        if(item?.digest===row.digest&&item.chars===row.chars)return {row,item}
      }catch(e){if(e.transient)return {row,retry:true}}
      return {row}
    }))
    if(signal.aborted||this.links.closed||this.paused(sid))return decision
    const now=this.rows(sid)
    const fresh=new Set(now.filter(activeRow).map(r=>r.rev))
    const payload=[],entries=[],skills=[],instructions=[],prompts=[]
    const invoked=new Set(decision.messages.filter(m=>m.source?.kind==='skill-invocation').map(m=>m.source.name))
    for(const {row,item,retry} of results){
      if(!fresh.has(row.rev))continue
      if(!item){this.layers.mark(sid,row,retry?'retry':'skipped');continue}
      const full=isPrompt(row)||row.mode==='once'||!visible.has(item.digest)
      const entry={rev:row.rev,digest:item.digest,full}
      if(isPrompt(row)){
        instructions.push({body:item.body,policy:row.policy})
        prompts.push({...entry,policy:row.policy,delivery:deliveryKey(row),promptStamp:JSON.parse(row.spec)._index?.promptStamp||row.digest})
        continue
      }
      if(item.spec.type==='skill'){
        // An explicit /skill gesture wins, including if the target has a
        // different skill with that name. Never double-invoke by accident.
        if(invoked.has(item.spec.id))continue
        invoked.add(item.spec.id)
        if(full){skills.push(skillMessage(item,entry));continue}
      }
      const category=item.category==='个人提示词'?'提示词参考':item.category
      const part={编号:item.digest.slice(0,12),类型:category,名称:item.title,...full?{原文:item.body}:{沿用:true}}
      payload.push(part);entries.push(entry)
    }
    const catalog=this.discovery.prepare(agent,turn,decision.messages,refs.filter(r=>fresh.has(r.rev)),history)
    if(!entries.length&&!prompts.length&&!skills.length&&!catalog)return decision
    return {...decision,messages:[...decision.messages,...prompts.length?[asContext(instructions,prompts,true)]:[],
      ...entries.length?[asContext(payload,entries)]:[],...skills,...catalog?[freeze(catalog)]:[]]}
  }
}
export function installContextHooks(ctx,chat){
  ctx.tools?.register?.(chat.discovery.tool())
  ctx.on('agent/pre-step',async(payload,next)=>{
    const decision=await next()
    try{return await chat.preStep(payload,decision)}
    catch{ctx.logger?.warn?.('会话助手未能读取关联配置，本轮已跳过注入');return decision}
  },{prepend:true})
  ctx.on('session/event',(session,event)=>chat.committed(session,event))
}
