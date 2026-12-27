import {readdir,mkdir,readFile} from 'node:fs/promises'
import path from 'node:path'
import {safeId} from './store.mjs'
import {blank,agentTemplate,demo,uid} from '../shared/defaults.mjs'
import {MAX_PICKS} from '../shared/library.mjs'
import {ChatContext,setupContextTables,mergeContextCounts} from './context.mjs'

const requiredId=(v,what='会话')=>{
  if(typeof v!=='string'||!v.trim()||v.length>320||/[\x00-\x1f]/.test(v))throw Error(what+'标识无效')
  return v
}
const activeStatuses=new Set(['waiting','running','stopping'])
const unique=entries=>[...new Set(entries)]
const keyOf=(id,section)=>id+':'+(section??-1)
const short=text=>String(text??'').trim().slice(0,100)
function atomic(db,task){
  db.exec('BEGIN IMMEDIATE')
  try{const result=task();db.exec('COMMIT');return result}
  catch(e){db.exec('ROLLBACK');throw e}
}
export class SessionLinks {
  constructor({store,runner,library,ctx}){
    this.store=store;this.runner=runner;this.library=library;this.ctx=ctx
    this.chat=new ChatContext(this)
    this.closed=false
  }
  async ready(){
    if(this.closed)throw Error('会话关联服务已关闭')
    this.opening??=this.init().catch(e=>{this.opening=undefined;throw e})
    return this.opening
  }
  async init(){
    await this.store.ready
    const {DatabaseSync}=await import('node:sqlite')
    await mkdir(this.store.root,{recursive:true})
    if(this.closed)throw Error('会话关联服务已关闭')
    const db=new DatabaseSync(path.join(this.store.root,'session-links.sqlite'))
    try{
      db.exec([
        'PRAGMA busy_timeout=3000','PRAGMA trusted_schema=OFF',
        'CREATE TABLE IF NOT EXISTS chat_flows(sid TEXT NOT NULL, flow TEXT NOT NULL, kind TEXT NOT NULL, changed INTEGER NOT NULL, PRIMARY KEY(sid,flow))',
        'CREATE INDEX IF NOT EXISTS flow_chats ON chat_flows(flow,changed DESC)',
        'CREATE TABLE IF NOT EXISTS chat_runs(sid TEXT NOT NULL, flow TEXT NOT NULL, run TEXT NOT NULL, node TEXT NOT NULL, started INTEGER NOT NULL, PRIMARY KEY(sid,run,node))',
        'CREATE INDEX IF NOT EXISTS session_runs ON chat_runs(sid,flow,started DESC)',
        'CREATE TABLE IF NOT EXISTS resources_used(sid TEXT NOT NULL, resource TEXT NOT NULL, section INTEGER NOT NULL, stamp TEXT NOT NULL, used INTEGER NOT NULL, mode TEXT NOT NULL, PRIMARY KEY(sid,resource,section))',
        'CREATE INDEX IF NOT EXISTS session_resources ON resources_used(sid,used DESC)',
        'CREATE TABLE IF NOT EXISTS links_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)'
      ].join(';'))
      setupContextTables(db,this)
      this.db=db
      await this.backfill()
      return db
    }catch(e){db.close();this.db=null;throw e}
  }
  async close(){this.closed=true;await this.opening?.catch(()=>{});this.db?.close();this.db=null}
  // Only inspect the plugin's own run manifests, never the contents of a user's chat.
  async backfill(){
    if(this.db.prepare("SELECT 1 FROM links_meta WHERE key='imported-v1'").get())return
    const dirs=await readdir(this.store.runs,{withFileTypes:true})
    const data=[]
    for(const entry of dirs){
      if(!entry.isDirectory()||!/^run-[a-zA-Z0-9-]{1,56}$/.test(entry.name))continue
      let r
      try{r=await this.store.getRun(entry.name)}catch{continue}
      if(r.id!==entry.name||!Array.isArray(r.nodes))continue
      for(const n of r.nodes)if(n.sessionId)data.push([n.sessionId,r.flow,r.id,n.id,r.started])
      if(r.originSessionId)data.push([r.originSessionId,r.flow,r.id,'',r.started])
    }
    atomic(this.db,()=>{
      if(this.db.prepare("SELECT 1 FROM links_meta WHERE key='imported-v1'").get())return
      for(const [sid,flow,id,node,started] of data){
        if(typeof sid!=='string'||!sid||typeof flow!=='string'||typeof node!=='string'||!Number.isSafeInteger(started))continue
        this.record(sid,flow,id,node,started)
      }
      this.db.exec("INSERT INTO links_meta VALUES('imported-v1','1')")
    })
  }
  exists(sid){
    if(!this.ctx)return true
    return !!(this.ctx.workspaceRegistry?.list().some(w=>w.sessionIds?.includes(sid))||this.ctx.sessions?.get?.(sid)||this.ctx.agents?.get?.(sid))
  }
  validate(sid){
    requiredId(sid)
    if(!this.exists(sid))throw Error('会话已不可用，请重新打开对话后重试')
    return sid
  }
  link(sid,flow,kind,changed=Date.now()){
    this.db.prepare('INSERT INTO chat_flows(sid,flow,kind,changed) VALUES(?,?,?,?) ON CONFLICT(sid,flow) DO NOTHING').run(sid,flow,kind,changed)
  }
  record(sid,flow,id,node,started){
    const changed=this.db.prepare('INSERT OR IGNORE INTO chat_runs(sid,flow,run,node,started) VALUES(?,?,?,?,?)').run(sid,flow,id,node,started).changes
    if(changed)this.link(sid,flow,node?'node':'launch',started)
  }
  async track(row,node){
    const sid=node?.sessionId||(node?null:row.originSessionId)
    if(!sid)return
    await this.ready()
    atomic(this.db,()=>this.record(requiredId(sid),row.flow,row.id,node?.id||'',row.started))
  }
  async relateResources(sid,items,mode){
    this.validate(sid)
    if(!Array.isArray(items)||!items.length||items.length>MAX_PICKS)throw Error('需要有效的资源列表')
    if(!['quote','insert','new'].includes(mode))throw Error('未知引用方式')
    await this.library.open()
    const resolved=this.library.resolve(items)
    const add=this.db.prepare('INSERT OR REPLACE INTO resources_used VALUES(?,?,?,?,?,?)')
    atomic(this.db,()=>{
      const time=Date.now()
      for(const item of resolved)add.run(sid,item.id,item.section??-1,item.stamp,time,mode)
    })
    return true
  }
  async resources(sid){
    const rows=this.db.prepare('SELECT resource,section,stamp,used,mode FROM resources_used WHERE sid=? ORDER BY used DESC,rowid DESC').all(sid)
    if(!rows.length)return []
    await this.library.open()
    const stmt=this.library.db.prepare('SELECT id,title,kind,stamp,version,archived FROM resources WHERE id=?')
    return rows.map(row=>{
      const item=stmt.get(row.resource),unknown=!item||item.archived
      const section=row.section<0?null:row.section
      return {id:row.resource,key:keyOf(row.resource,section),section,mode:row.mode,used:row.used,
        title:unknown?'原收藏已移除':item.title+(section==null?'':' · 第 '+(section+1)+' 段'),kind:unknown?'missing':item.kind,
        version:item?.version,stamp:row.stamp,stale:!!unknown||item.stamp!==row.stamp}
    })
  }
  async counts(){
    const flows=new Map((await this.store.list()).filter(f=>!f.archived).map(f=>[f.id,f.title]))
    const result=new Map()
    for(const link of this.db.prepare('SELECT sid,flow FROM chat_flows ORDER BY changed DESC').all()){
      if(!flows.has(link.flow))continue
      if(!result.has(link.sid))result.set(link.sid,{id:link.sid,count:0,titles:[],resources:0})
      const info=result.get(link.sid);info.count++
      if(info.titles.length<3)info.titles.push(flows.get(link.flow))
    }
    for(const row of this.db.prepare('SELECT sid,count(*) AS count FROM resources_used GROUP BY sid').all()){
      if(!result.has(row.sid))result.set(row.sid,{id:row.sid,count:0,titles:[],resources:0})
      result.get(row.sid).resources=row.count
    }
    mergeContextCounts(this.db,result,this)
    return [...result.values()]
  }
  async latest(sid,flow){
    const hit=this.db.prepare('SELECT run,node,started FROM chat_runs WHERE sid=? AND flow=? ORDER BY started DESC,rowid DESC LIMIT 1').get(sid,flow)
    if(!hit)return null
    const job=this.runner.jobs.get(hit.run)
    let r=job?.row
    if(!r){
      try{r=JSON.parse(await readFile(path.join(this.store.runDir(hit.run),'summary.json'),'utf8'))}
      catch{return {...hit,status:'missing'}}
    }
    const status=!job&&activeStatuses.has(r.status)?'interrupted':r.status
    return {...hit,status,version:r.version,ended:r.ended,originSessionId:r.originSessionId,waiting:job?.row.waiting?.kind}
  }
  async session(sid){
    const flows=await this.store.list()
    const lookup=new Map(flows.map(f=>[f.id,f]))
    const connections=this.db.prepare('SELECT flow,kind,changed FROM chat_flows WHERE sid=? ORDER BY changed DESC,rowid DESC').all(sid)
    const linked=[]
    for(const edge of connections){
      const flow=lookup.get(edge.flow)
      if(!flow)continue
      const {document:d}=await this.store.get(flow.id)
      const last=await this.latest(sid,flow.id)
      linked.push({...flow,reason:edge.kind,changed:edge.changed,last,nodes:d.nodes.length,
        projectNames:unique(d.projects.filter(p=>d.nodes.some(n=>n.project===p.id)).map(p=>short(p.name||p.id))),
        skillNames:unique(d.nodes.flatMap(n=>[...n.skills,...d.presets.find(p=>p.id===n.preset)?.skills||[]]).map(id=>short(d.skills.find(s=>s.id===id)?.name||id))),
        blockTitles:unique(d.nodes.flatMap(n=>n.blocks).map(id=>short(d.blocks.find(b=>b.id===id)?.title||id)))})
    }
    const workspace=this.library.sessionProject(sid)
    const resources=await this.resources(sid)
    const w=this.library.workspaces().find(x=>x.id===workspace)
    return {sessionId:sid,workspace,workspaceName:w?.name,flows:linked,resources,contexts:this.chat.summary(sid).items.filter(r=>r.scope==='session'),available:flows.filter(f=>!f.archived&&!connections.some(c=>c.flow===f.id))}
  }
  async inherit(q){
    const from=this.validate(q.from),to=this.validate(q.sid)
    if(from===to)throw Error('请选择另一个会话')
    if(!Array.isArray(q.flows)||!Array.isArray(q.resources)||q.flows.length+q.resources.length>400)throw Error('选择的关联过多或格式无效')
    const flows=unique(q.flows),resources=unique(q.resources)
    if(!flows.length&&!resources.length&&!q.contexts?.length)throw Error('请至少选择一个关联')
    const available=new Set((await this.store.list()).filter(f=>!f.archived).map(f=>f.id))
    const fresh=await this.resources(from)
    return atomic(this.db,()=>{
      let flowCount=0,resourceCount=0
      for(const id of flows){
        if(!available.has(id)||!this.db.prepare('SELECT 1 FROM chat_flows WHERE sid=? AND flow=?').get(from,id))throw Error('所选编排已变化，请刷新')
        if(!this.db.prepare('SELECT 1 FROM chat_flows WHERE sid=? AND flow=?').get(to,id)){this.link(to,id,'inherited');flowCount++}
      }
      for(const key of resources){
        const r=fresh.find(a=>a.key===key)
        if(!r||r.stale)throw Error('收藏已更新或已移除，请刷新后重选')
        const insert=this.db.prepare("INSERT OR IGNORE INTO resources_used SELECT ?,resource,section,stamp,?,'inherited' FROM resources_used WHERE sid=? AND resource=? AND section=? AND stamp=?")
        resourceCount+=insert.run(to,Date.now(),from,r.id,r.section??-1,r.stamp).changes
      }
      return {flowCount,resourceCount,...q.contexts?{contextCount:this.chat.inherit(from,to,q.contexts)}:{}}
    })
  }
  async call(method,q,signal){
    await this.ready();signal.throwIfAborted()
    if(method==='counts')return this.counts()
    if(method==='byFlow'){
      const flow=safeId(q.flow)
      await this.store.get(flow)
      const hits=this.db.prepare('SELECT sid,kind,changed FROM chat_flows WHERE flow=? ORDER BY changed DESC').all(flow)
      const out=[]
      for(const row of hits)out.push({...row,available:this.exists(row.sid),last:await this.latest(row.sid,flow)})
      return out
    }
    if(method==='unlink'){
      const sid=requiredId(q.sid),flow=safeId(q.flow)
      this.db.prepare('DELETE FROM chat_flows WHERE sid=? AND flow=?').run(sid,flow)
      return true
    }
    const sid=this.validate(q.sid)
    if(method==='session')return this.session(sid)
    if(method==='bind'){
      const flow=safeId(q.flow)
      const row=(await this.store.list()).find(f=>f.id===flow&&!f.archived)
      if(!row)throw Error('工作流不存在或已归档')
      this.link(sid,flow,'manual');return true
    }
    if(method==='create'){
      const title=short(q.title)
      if(!title)throw Error('请填写工作流名称')
      const d=q.template==='demo'?demo():q.template==='agent'?agentTemplate():blank()
      d.id=uid('flow');d.title=title
      if(q.template!=='demo'){
        const workspace=this.library.sessionProject(sid)
        const w=this.library.workspaces().find(p=>p.id===workspace)
        if(w){d.projects[0].root=w.path;if(q.template!=='agent')d.projects[0].name=w.name}
      }
      const saved=await this.store.save(d,0)
      this.link(sid,d.id,'created')
      return {id:d.id,version:saved.version,title}
    }
    if(method==='used')return this.relateResources(sid,q.items,q.mode)
    if(method==='removeResource'){
      const id=requiredId(q.id,'资源'),section=q.section??-1
      if(!Number.isInteger(section)||section< -1)throw Error('段落编号错误')
      this.db.prepare('DELETE FROM resources_used WHERE sid=? AND resource=? AND section=?').run(sid,id,section)
      return true
    }
    if(method==='inherit')return this.inherit(q)
    throw Error('未识别的会话关联操作')
  }
}
