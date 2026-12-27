import {createHash} from 'node:crypto'
import {clipMessage,chatBody,recommended,MAX_MESSAGES,contextKey} from '../shared/context.mjs'
import {normalized,fieldsOf,isSensitive,LIB_KINDS,shortened,MAX_BODY} from '../shared/library.mjs'
import {safeId} from './store.mjs'
import {resolveProject} from './context-projects.mjs'
import {resolveSkill} from './context-skill.mjs'
import {deriveSummary} from '../shared/context-search.mjs'

export const fingerprint=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex')
export function identifier(id){
  if(typeof id!=='string'||!id.trim()||id.length>320||/[\x00-\x1f]/.test(id))throw Error('来源标识无效')
  return id
}
function selected(messages,ids){
  if(!Array.isArray(ids)||ids.length>MAX_MESSAGES)throw Error('每个聊天最多选 '+MAX_MESSAGES+' 条消息')
  const wanted=new Set(ids.map(identifier))
  const rows=messages.filter(m=>wanted.has(m.id))
  if(rows.length!==wanted.size)throw Error('所选消息已不可用，请重新选择')
  return rows
}
function rangesFor(input,ids){
  if(input==null)return new Map()
  if(!Array.isArray(input)||input.length>MAX_MESSAGES||!Array.isArray(ids))throw Error('摘录范围无效')
  const ranges=new Map()
  for(const r of input){
    if(!r||!ids.includes(identifier(r.id))||ranges.has(r.id)||!Number.isSafeInteger(r.from)||!Number.isSafeInteger(r.to)||
        r.from<0||r.to<=r.from||r.to-r.from>16000)throw Error('摘录范围无效，最多选取 16,000 字符')
    ranges.set(r.id,{id:r.id,from:r.from,to:r.to})
  }
  return ranges
}
export function conversation(events,{fullId,ranges=new Map(),terms=[],whole=false,through}={}){
  const messages=[],seen=new Set()
  for(const e of events){
    if(e.surfaceOp&&e.surfaceOp!=='append')continue
    const user=e.type==='user/message'&&e.data?.source?.kind==='user'
    const assistant=e.type==='assistant/message'&&!e.data?.interrupted
    if(!user&&!assistant)continue
    const m=user?e.data:e.data?.message
    if(!m?.id||seen.has(m.id)||!Array.isArray(m.content))continue
    const body=m.content.filter(b=>b?.type==='text'&&typeof b.text==='string').map(b=>b.text).join('\n').replace(/\r\n?/g,'\n')
    if(!body.trim())continue
    seen.add(m.id)
    const range=ranges.get(m.id)
    if(m.id===fullId&&body.length>MAX_BODY)throw Error('原消息过长，请在来源聊天中选中文字后收藏')
    const text=range?body.slice(range.from,range.to):whole||m.id===fullId?body:clipMessage(body)
    if(range&&(range.to>body.length||!text.trim()||/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(text)))throw Error('文字选区已经失效，请重新摘录')
    const match=terms.length?normalized(body):''
    messages.push({id:m.id,number:messages.length+1,role:user?'user':'assistant',text,time:e.time,
      ...(range?{range}:{}),match:terms.every(t=>match.includes(t)),clipped:!range&&body.length!==text.length,sensitive:isSensitive(text)})
    if(whole&&through===m.id)break
  }
  return messages
}
export class ContextSources {
  constructor(links){this.links=links}
  async read(sid,id,options){
    if(this.links.validate(id)===sid)throw Error('不能把会话关联到自身')
    const query=this.links.ctx?.sessionQuery
    if(!query?.readSession)throw Error('请在 DSH 中选择来源会话')
    let result
    try{result=await query.readSession(id)}catch{throw Object.assign(Error('暂时无法读取来源聊天，请重试'),{transient:true})}
    if(!result||!Array.isArray(result.events)||result.session?.id&&result.session.id!==id)throw Error('来源聊天不匹配')
    return conversation(result.events,options)
  }
  async original(sid,{id,message}){
    const fullId=identifier(message)
    const item=(await this.read(sid,id,{fullId})).find(row=>row.id===fullId)
    if(!item)throw Error('该消息已不可用')
    return item
  }
  async messages(sid,{id,ids,q,offset,ranges}){
    const terms=normalized(q).slice(0,150).split(' ').filter(Boolean)
    const messages=await this.read(sid,id,{terms,ranges:rangesFor(ranges,ids)})
    const start=Number.isSafeInteger(offset)&&offset>=0?offset:0
    const results=messages.filter(m=>m.match).reverse()
    const suggested=recommended(messages)
    return {total:messages.length,matched:results.length,items:results.slice(start,start+24),
      suggested,chosen:selected(messages,ids??suggested)}
  }
  async flowParts(sid,id){
    const flow=safeId(id)
    if(!this.links.db.prepare('SELECT 1 FROM chat_flows WHERE sid=? AND flow=?').get(sid,flow))throw Error('本聊天未关联该编排')
    const {document:d,archived}=await this.links.store.get(flow)
    if(archived)throw Error('编排已归档')
    const entries=[]
    const add=(kind,id,title,body)=>entries.push({spec:{type:'flow',flow,kind,id},title,kind,body})
    for(const p of d.projects){
      const chain=(p.depends||[]).map(id=>d.projects.find(o=>o.id===id)?.name||id)
      const body=[p.rule,chain.length?'依赖项目 '+chain.join('、'):'',p.files?.length?'参考文件 '+p.files.join('、'):''].filter(Boolean).join('\n')
      add('project',p.id,p.name||p.id,body||p.name||p.id)
    }
    for(const b of d.blocks)if(b.body?.trim())add('prompt',b.id,b.title||b.id,b.body)
    for(const sk of d.skills)if(sk.body?.trim())add('skill',sk.id,sk.name||sk.id,sk.body)
    return entries
  }
  async resolve(sid,input,signal){
    if(!input||typeof input!=='object')throw Error('请选择关联来源')
    const id=identifier(input.id)
    let title,body,kind,spec,category,identity,provider,origin,summary,source,stamp,aliases=[]
    if(input.type==='prompt'){
      if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))throw Error('提示词标识无效')
      if(typeof input.title!=='string'||!input.title.trim()||input.title.length>80||/[\x00-\x1f]/.test(input.title))throw Error('提示词名称应为 1 至 80 字')
      if(typeof input.body!=='string'||!input.body.trim()||input.body.length>16000||input.body.includes('\0')||!input.body.isWellFormed())throw Error('提示词内容应为 1 至 16,000 字符')
      kind='prompt';title=input.title.trim();body=input.body;category='个人提示词'
      spec={type:'prompt',id,title,body}
    }else if(input.type==='project'){
      ;({spec,kind,title,body,category,summary}=await resolveProject(this.links,sid,input,signal))
      identity=spec
    }else if(input.type==='skill'){
      ;({spec,kind,title,body,category,identity,provider,origin,summary}=await resolveSkill(this.links,input,signal,sid))
      source=origin
    }else if(input.type==='chat'&&input.whole===true){
      const through=input.through==null?undefined:identifier(input.through)
      const rows=await this.read(sid,id,{whole:true,through})
      if(!rows.length||through&&rows.at(-1).id!==through)throw Error('来源会话已变化，请重新选择')
      kind='chat';title=shortened(input.title,80)||'会话 '+id.slice(-6)
      spec={type:'chat',id,title,whole:true,through:rows.at(-1).id,count:rows.length}
      body=chatBody(rows)
      if(body.length>1200000)throw Error('此聊天超过 120 万字符，请改用关键消息或摘录')
      source='截至加入时的 '+rows.length+' 条文字消息'
    }else if(input.type==='chat'){
      const ranges=rangesFor(input.ranges,input.ids)
      const rows=selected(await this.read(sid,id,{ranges}),input.ids)
      if(!rows.length)throw Error('请至少选择一条消息')
      kind='chat';title=shortened(input.title,80)||'会话 '+id.slice(-6)
      spec={type:'chat',id,ids:rows.map(m=>m.id),title,...ranges.size?{ranges:[...ranges.values()]}:{}}
      body=chatBody(rows)
      source=rows.length+' 条指定消息'
    }else if(input.type==='library'){
      const library=this.links.library
      await library.open()
      const row=library.read(id)
      const section=input.section??null
      const item=library.resolve([{id,stamp:row.stamp,section}])[0]
      spec={type:'library',id,section}
      ;({kind,body,title}=item)
      source=shortened(row.category||'快捷收藏',75)
      if(kind==='doc'&&section===null)stamp=row.stamp
      aliases=(row.tags||[]).map(t=>shortened(t,32)).slice(0,12)
    }else if(input.type==='flow'){
      const item=(await this.flowParts(sid,input.flow)).find(p=>p.kind===input.kind&&p.spec.id===id)
      if(!item)throw Error('该编排内容已不存在')
      ;({kind,body,title,spec}=item)
      source='编排资料'
    }else throw Error('未知的关联来源')
    if(!body?.trim())throw Error('该来源没有可用正文')
    const key=contextKey(spec)
    const digest=fingerprint([key,kind,title,body,...identity?[identity]:[]])
    const sensitive=isSensitive([title,body,source,summary,...aliases].join('\n'))
    const description=sensitive?'':summary||deriveSummary(kind,body,{limit:140})
    return {spec,key,title,kind,digest,chars:body.length,body,sensitive,aliases,source:source||'',summary:shortened(description,180),...stamp?{stamp}:{},
      needsInput:kind!=='chat'&&spec.type!=='skill'&&fieldsOf(body).length>0,
      category:category||(kind==='chat'?'聊天摘录':kind==='prompt'&&spec.type==='library'?'个人提示词':LIB_KINDS[kind]),
      ...(origin?{origin,provider}:{})}
  }
}
