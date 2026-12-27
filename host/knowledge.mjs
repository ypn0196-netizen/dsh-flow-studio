import {fingerprint} from './context-sources.mjs'
import path from 'node:path'
import {extractTurnArtifacts,normalizeWebLink,sensitiveKnowledge as touched} from './turn-artifacts.mjs'
import {readKnowledgeDocument} from './knowledge-document.mjs'
import {shortened,autoTitle,MAX_BODY,TITLE_LIMIT,cleanCategory,cleanTags} from '../shared/library.mjs'

const artifactId=(sid,item,workspace)=>'k'+item.turn+'-'+fingerprint([sid,item.type==='file'?workspace:null,item.turn,item.seq,item.messageId,item.type,
  item.index,item.url??item.path??item.attachment?.attachmentId??item.body]).slice(0,18)
const number=value=>Number.isSafeInteger(value)&&value>=0
const textOf=m=>(m.content||[]).filter(b=>b?.type==='text'&&typeof b.text==='string').map(b=>b.text).join('\n').trim()
const valueOf=(item)=>item.type==='link'?item.url:item.type==='document'?item.body:undefined
const defaultGroup=type=>type==='link'?'参考链接':'聊天文档'
const stale='这项产出已变化或不在当前聊天中，请重新选择'
export const sensitiveKnowledge=touched
const display=x=>({id:x.id,title:x.title,category:x.category,kind:x.kind,version:x.version,archived:!!x.archived})
export class Knowledge {
  constructor(links){
    this.links=links
    this.library=links.library
    this.readers=new WeakMap()
    this.eventRoots=new WeakMap()
  }
  session(sid){return this.links.ctx?.sessions?.get?.(sid)??this.links.ctx?.agents?.get?.(sid)?.session}
  // Read only this session's own committed events. A normal new turn needs
  // just a short tail. Expand backwards only for past turns actually displayed.
  async events(sid,oldest,signal,session=this.session(sid)){
    this.links.validate(sid)
    signal.throwIfAborted()
    if(session?.id===sid&&session.readEvents&&number(session.seq)){
      const end=session.seq,min=session.inheritedEventCount||0
      let span=192,from=Math.max(min,end-span)
      const batch=async(from,to)=>{
        let record=this.readers.get(session)
        if(!record||record.from!==from||record.to!==to){
          record={from,to,value:session.readEvents(from,to)}
          this.readers.set(session,record)
          try{return await record.value}finally{if(this.readers.get(session)===record)this.readers.delete(session)}
        }
        return record.value
      }
      let events=await batch(from,end)
      while(from>min&&!events.some(e=>e.type==='turn/start'&&e.data.turn<=oldest)){
        signal.throwIfAborted()
        span=Math.min(4096,span*2)
        const start=Math.max(min,from-span)
        events=[...await batch(start,from),...events]
        from=start
      }
      signal.throwIfAborted()
      if(session.header?.cwd)this.eventRoots.set(events,session.header.cwd)
      return events
    }
    const result=await this.links.ctx?.sessionQuery?.readSession(sid)
    signal.throwIfAborted()
    if(!Array.isArray(result?.events)||result.session?.id!==sid)throw Error('无法读取当前会话')
    const records=result.events.slice(result.inheritedEventCount||0)
    if(result.session.cwd)this.eventRoots.set(records,result.session.cwd)
    return records
  }
  candidates(sid,events,options){
    const items=extractTurnArtifacts(events,options)
    if(!items.length)return []
    const cwd=this.eventRoots.get(events),project=this.library.sessionProject(sid)
    const root=this.library.workspaces().find(w=>w.id===project)?.path
    return items.map(item=>({...item,title:shortened(item.title,TITLE_LIMIT),
      ...item.type==='file'?{cwd}: {},id:artifactId(sid,item,[project,root,cwd])}))
  }
  // On an explicit chat request only, include the last full answer as a
  // candidate even if it was plain text instead of a generated document.
  async recent(session,turn,signal){
    const sid=session.id
    const events=await this.events(sid,Math.max(0,turn-12),signal,session)
    const turns=events.filter(e=>e.type==='turn/start'&&e.data.turn<=turn).slice(-13).map(e=>e.data.turn)
    const items=this.candidates(sid,events,{turns,includeUser:true,allowOpen:true}).filter(x=>x.turn!==turn||x.role==='user')
    const lastComplete=events.findLast(e=>e.type==='turn/end'&&e.data.reason?.kind==='completed'&&e.data.turn<turn)
    if(lastComplete){
      const from=events.findLastIndex(e=>e.type==='turn/start'&&e.data.turn===lastComplete.data.turn)
      const answer=from<0?null:events.slice(from,events.indexOf(lastComplete)).findLast(e=>e.type==='assistant/message'&&
        (!e.surfaceOp||e.surfaceOp==='append')&&!e.data.interrupted&&e.data.message?.id&&
        (!e.data.message.source||e.data.message.source.kind==='model')&&textOf(e.data.message))
      if(answer){
        const body=textOf(answer.data.message)
        const document=items.find(item=>item.messageId===answer.data.message.id&&item.type==='document'&&item.body?.trim()===body)
        if(document)document.fullReply=true
        else if(body.length<=MAX_BODY){
          const reply={turn:lastComplete.data.turn,seq:answer.seq,role:'assistant',messageId:answer.data.message.id,index:-1,
            type:'document',body,title:autoTitle(body,'上一条回复'),detail:'上一条完整回复',reply:true}
          items.push({...reply,id:artifactId(sid,reply)})
        }
      }
    }
    return items.sort((a,b)=>b.turn-a.turn||a.seq-b.seq||Number(!!a.reply)-Number(!!b.reply)||a.index-b.index)
  }
  async find(sid,id,signal){
    const m=typeof id==='string'&&/^k(\d{1,14})-[a-f0-9]{18}$/.exec(id)
    if(!m)throw Error(stale)
    const turn=Number(m[1])
    const events=await this.events(sid,turn,signal)
    const item=this.candidates(sid,events,{turns:[turn],includeUser:true}).find(i=>i.id===id)
    if(!item)throw Error(stale)
    return item
  }
  async material(sid,item,signal){
    const workspace=this.library.sessionProject(sid)
    if(item.type==='file'&&item.cwd){
      const root=this.library.workspaces().find(w=>w.id===workspace)?.path
      const relative=root?path.relative(root,item.cwd):'..'
      if(path.isAbsolute(relative)||relative==='..'||relative.startsWith('..'+path.sep))throw Error('此文档的原始工作区已变化，请重新选择')
      if(!path.isAbsolute(item.path))item={...item,path:path.join(item.cwd,item.path)}
    }
    const body=valueOf(item)??await readKnowledgeDocument(this.links,sid,item,signal)
    signal.throwIfAborted()
    if(!body?.trim()||body.length>MAX_BODY)throw Error('请选择 36 万字符以内的文档或链接')
    if(item.type==='link'&&normalizeWebLink(body)!==body)throw Error('无法收藏这个链接，请核对地址和敏感参数')
    const source={type:'message',sessionId:sid,messageId:item.messageId,role:item.role,workspace,
      artifact:item.id,format:item.type,turn:String(item.turn),name:item.type==='link'?new URL(body).hostname:'第 '+item.turn+' 轮'}
    return {id:item.id,type:item.type,title:item.title,detail:item.detail,body,category:defaultGroup(item.type),source,
      stamp:fingerprint([item.id,workspace,body]),sensitive:touched(body+'\n'+item.title)}
  }
  match(body){
    const row=this.library.db.prepare("SELECT id FROM resources WHERE kind='doc' AND chars=? AND json_extract(content,'$.body')=? ORDER BY archived,updated DESC LIMIT 1").get(body.length,body)
    return row?this.library.read(row.id,true):null
  }
  savedStatus(items,sid){
    if(!items.length)return new Set()
    const db=this.library.db
    const saved=new Set(db.prepare("SELECT json_extract(source,'$.artifact') AS id FROM resources WHERE kind='doc' AND archived=0 AND source IS NOT NULL AND json_extract(source,'$.sessionId')=?").all(sid).map(r=>r.id))
    const match=db.prepare("SELECT 1 FROM resources WHERE kind='doc' AND archived=0 AND chars=? AND json_extract(content,'$.body')=? LIMIT 1")
    for(const item of items){
      const body=valueOf(item)
      if(body&&!saved.has(item.id)&&match.get(body.length,body))saved.add(item.id)
    }
    return saved
  }
  save(sid,prepared,options,signal,guard=()=>{}){
    signal.throwIfAborted()
    guard()
    this.links.validate(sid)
    if(prepared.source.workspace!==this.library.sessionProject(sid))throw Error('工作区已经改变，请重新确认')
    if(prepared.stamp!==options.stamp)throw Error(stale)
    const title=options.title??prepared.title,category=cleanCategory(options.category??prepared.category)
    const tags=cleanTags(options.tags??[])
    if((prepared.sensitive||touched([title,category,...tags].join('\n')))&&options.ack!==true)
      throw Error('内容可能含敏感信息，请在聊天的产出列表中预览并人工核对后再保存')
    const item={kind:'doc',title,category,tags,body:prepared.body,source:prepared.source,
      pins:options.pin&&prepared.source.workspace?[prepared.source.workspace]:[]}
    return this.library.change(()=>{
      const existing=this.match(prepared.body)
      if(existing)return {...display(existing),duplicate:true}
      const saved=this.library.save(item)
      return {...display(saved),duplicate:false}
    })
  }
  async call(op,q,signal){
    const sid=this.links.validate(q.sid)
    if(!['turns','preview','collect'].includes(op))throw Error('不支持的会话产出操作')
    await this.library.open();signal.throwIfAborted()
    if(op==='turns'){
      if(!Array.isArray(q.turns)||!q.turns.length||q.turns.length>60||!q.turns.every(number))throw Error('请选择有效的会话轮次')
      const turns=[...new Set(q.turns)]
      const events=await this.events(sid,Math.min(...turns),signal)
      const rows=this.candidates(sid,events,{turns,includeUser:true})
      const saved=this.savedStatus(rows,sid)
      return {revision:this.library.state().rev,turns:turns.map(turn=>{
        const matches=rows.filter(r=>r.turn===turn)
        return {turn,items:matches.slice(0,128).map(({id,title,type,detail})=>({id,title,type,detail:shortened(detail,230),saved:saved.has(id)})),
          more:Math.max(0,matches.length-128)}
      })}
    }
    const item=await this.find(sid,q.id,signal)
    const prepared=await this.material(sid,item,signal)
    if(op==='preview'){
      const existing=this.match(prepared.body)
      return {...prepared,saved:!!existing&&!existing.archived,category:existing?.category??prepared.category}
    }
    return this.save(sid,prepared,q,signal)
  }
}
