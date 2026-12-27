import {randomUUID} from 'node:crypto'
import {MAX_SOURCES,CONTEXT_LIMIT} from '../shared/context.mjs'
import {checkTotals} from './context-layers.mjs'
import {describe} from './context-discovery.mjs'

const nameKey=name=>name.trim().normalize('NFKC').toLowerCase()
function checkPicks(items){
  if(!Array.isArray(items)||!items.length||items.length>MAX_SOURCES||
    items.some(i=>typeof i?.key!=='string')||new Set(items.map(i=>i.key)).size!==items.length)throw Error('请选择有效且不重复的组合成员')
}
function stored(row){
  // Only owner-authored inline prompts/notes are snapshots. No document body,
  // retrieved skill text or chat transcript is copied into a saved set.
  const {key,kind,title,mode,digest,spec}=row
  const source=JSON.parse(spec)
  if(kind==='prompt'&&row.policy){
    source._index={...source._index,policy:row.policy}
    delete source._index.delivery
  }
  return {key,kind,title,mode,digest,spec:source}
}
function metadata({id,rev,name,updated,items}){
  const members=JSON.parse(items)
  return {id,rev,name,updated,count:members.length,titles:members.map(m=>m.title)}
}
function assertSet(db,q){
  if(typeof q.id!=='string'||typeof q.rev!=='string')throw Error('请选择已有组合')
  const record=db.prepare('SELECT * FROM context_sets WHERE id=? AND rev=?').get(q.id,q.rev)
  if(!record)throw Error('该组合已变更或移除，请刷新后重试')
  return {...record,items:JSON.parse(record.items)}
}
export class ContextSets {
  constructor(chat){this.chat=chat}
  get db(){return this.chat.db}
  list(){
    return this.db.prepare('SELECT * FROM context_sets ORDER BY updated DESC,rowid DESC').all().map(metadata)
  }
  save(sid,q){
    checkPicks(q.items)
    if(typeof q.name!=='string'||!q.name.trim()||q.name.trim().length>60||/[\x00-\x1f]/.test(q.name))throw Error('组合名称应为 1 至 60 字符')
    return this.chat.atomic(()=>{
      const name=q.name.trim()
      const entries=this.db.prepare('SELECT name FROM context_sets').all()
      if(entries.length>=300)throw Error('最多保存 300 个组合，请先整理不用的组合')
      if(entries.some(r=>nameKey(r.name)===nameKey(name)))throw Error('组合已存在，请换一个名称')
      const rows=this.chat.rows(sid)
      const items=q.items.map(pick=>{
        const row=rows.find(i=>i.key===pick.key&&i.rev===pick.rev)
        if(!row||row.status==='skipped')throw Error('关联内容已变化，请刷新后确认')
        return stored(row)
      })
      const record={id:randomUUID(),rev:randomUUID(),name,items:JSON.stringify(items),updated:Date.now()}
      this.db.prepare('INSERT INTO context_sets VALUES(?,?,?,?,?)').run(record.id,record.rev,name,record.items,record.updated)
      return metadata(record)
    })
  }
  async resolve(sid,source,signal){
    const item=await this.chat.sources.resolve(sid,source.spec,signal)
    if(item.digest!==source.digest||item.key!==source.key)throw Error('来源已变化，请重新选择并另存组合')
    const index=source.spec._index||{}
    const legacy=item.kind==='prompt'&&source.mode==='auto'&&!index.policy
    return describe(item,legacy?{...index,policy:'lazy'}:index)
  }
  async preview(sid,q,signal){
    const {id,rev,name,items}=assertSet(this.db,q)
    const prior=new Map(this.chat.rows(sid).map(r=>[r.key,r]))
    const result=[]
    // Limit fanout when a saved set contains multiple long chat histories.
    for(let i=0;i<items.length;i+=4){
      const group=await Promise.all(items.slice(i,i+4).map(async source=>{
        const {key,kind,title,mode}=source,old=prior.get(key)
        const existing=old?{rev:old.rev,mode:old.mode,title:old.title,scope:old.scope,policy:old.policy}:null
        const base={key,kind,title,mode,existing,policy:source.spec._index?.policy}
        try{
          const {chars,body,sensitive,needsInput,spec}=await this.resolve(sid,source,signal)
          if(kind==='prompt')base.policy=spec._index.policy
          const limit=Math.min(CONTEXT_LIMIT,Math.floor(1500000/items.length))
          const text=chars>limit?body.slice(0,limit).toWellFormed()+'\n… 预览已截取，可在加入后查看全文。':body
          return {...base,chars,body:text,sensitive,needsInput,unavailable:''}
        }catch(e){
          signal.throwIfAborted()
          return {...base,chars:0,body:'',unavailable:e.message||'来源已失效'}
        }
      }))
      signal.throwIfAborted()
      result.push(...group)
    }
    return {id,rev,name,items:result}
  }
  async apply(sid,q,signal){
    checkPicks(q.items)
    if(typeof q.linkedOnly!=='boolean')throw Error('请选择组合的使用方式')
    const {items}=assertSet(this.db,q)
    const chosen=[]
    for(const pick of q.items){
      const source=items.find(o=>o.key===pick.key)
      if(!source)throw Error('该项不在所选组合中')
      const item=await this.resolve(sid,source,signal)
      signal.throwIfAborted()
      const mode=q.linkedOnly?'linked':'auto'
      if(mode!=='linked')this.chat.canArm(item,q.ack===true)
      chosen.push({item,mode,previous:pick.previous})
    }
    return this.chat.atomic(()=>{
      assertSet(this.db,q)
      const old=new Map(this.chat.rows(sid).map(r=>[r.key,r]))
      for(const {item,mode,previous} of chosen){
        const current=old.get(item.key)
        if((current?.rev??null)!==previous)throw Error('目标会话已变更，请重新预览组合')
        this.chat.layers.put(sid,'session',item,mode,current)
      }
      checkTotals(this.chat.rows(sid))
      return this.chat.summary(sid)
    })
  }
  call(op,sid,q,signal){
    if(op==='setList')return this.list()
    if(op==='setSave')return this.save(sid,q)
    if(op==='setDelete'){
      const row=assertSet(this.db,q)
      this.db.prepare('DELETE FROM context_sets WHERE id=? AND rev=?').run(row.id,row.rev)
      return true
    }
    if(op==='setPreview')return this.preview(sid,q,signal)
    if(op==='setApply')return this.apply(sid,q,signal)
    throw Error('未知的组合操作')
  }
}
