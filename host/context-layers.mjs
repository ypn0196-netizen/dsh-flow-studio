import {randomUUID} from 'node:crypto'
import {CONTEXT_LIMIT,MAX_ACTIVE,MAX_SOURCES,SCOPES} from '../shared/context.mjs'
import {isPrompt,activeRow,annotate,deliveryInfo,deliveryKey} from './prompt-policy.mjs'

const columns='(sid TEXT NOT NULL, key TEXT NOT NULL, rev TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, spec TEXT NOT NULL, digest TEXT NOT NULL, chars INTEGER NOT NULL, mode TEXT NOT NULL, changed INTEGER NOT NULL, status TEXT NOT NULL, used INTEGER NOT NULL, PRIMARY KEY(sid,key))'
export function setupContextTables(db,links){
  db.exec([
    'CREATE TABLE IF NOT EXISTS context_sources'+columns,
    'CREATE INDEX IF NOT EXISTS input_context ON context_sources(sid,mode)',
    'CREATE TABLE IF NOT EXISTS context_paused(sid TEXT PRIMARY KEY)',
    'CREATE TABLE IF NOT EXISTS context_defaults'+columns,
    'CREATE TABLE IF NOT EXISTS context_receipts(sid TEXT NOT NULL,rev TEXT NOT NULL,status TEXT NOT NULL,used INTEGER NOT NULL,PRIMARY KEY(sid,rev))',
    'CREATE INDEX IF NOT EXISTS receipts_revision ON context_receipts(rev)',
    'CREATE TABLE IF NOT EXISTS context_sets(id TEXT PRIMARY KEY, rev TEXT NOT NULL, name TEXT UNIQUE NOT NULL, items TEXT NOT NULL, updated INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS context_usage(sid TEXT PRIMARY KEY, at INTEGER NOT NULL, items TEXT NOT NULL)'
  ].join(';'))
  pinOldPromptPolicies(db,links)
}
// Freeze the old 1.4.0 budget decision before the user edits other items.
// For shared defaults, keep a resource lazy if it overflowed in any workspace.
function pinOldPromptPolicies(db,links){
  const read=table=>db.prepare("SELECT * FROM "+table+" WHERE mode='auto' AND kind='prompt' AND json_extract(spec,'$._index.policy') IS NULL ORDER BY changed,rowid").all()
  const perChat=read('context_sources'),common=read('context_defaults')
  if(!perChat.length&&!common.length)return
  const defaults=group(common.map(r=>({...r,scope:r.sid?'project':'global'})),r=>r.sid)
  const byChat=group(perChat.map(r=>({...r,scope:'session'})),r=>r.sid)
  const frozen=new Map()
  const collect=(workspace,local=[])=>{
    for(const r of overlay(defaults.get('')||[],workspace&&defaults.get(workspace)||[],local)){
      if(frozen.get(r.rev)!=='lazy')frozen.set(r.rev,r.policy)
    }
  }
  for(const workspace of defaults.keys())collect(workspace)
  for(const [sid,rows] of byChat)collect(common.length?links?.library.sessionProject(sid):'',rows)
  db.exec('BEGIN IMMEDIATE')
  try{
    for(const [table,rows] of [['context_defaults',common],['context_sources',perChat]]){
      const write=db.prepare('UPDATE '+table+' SET spec=? WHERE sid=? AND key=? AND rev=?')
      for(const row of rows){
        const spec=JSON.parse(row.spec)
        spec._index={...spec._index,policy:frozen.get(row.rev)||'lazy'}
        write.run(JSON.stringify(spec),row.sid,row.key,row.rev)
      }
    }
    db.exec('COMMIT')
  }catch(error){db.exec('ROLLBACK');throw error}
}
export function validateScope(value='session'){
  if(typeof value!=='string'||!Object.hasOwn(SCOPES,value))throw Error('未知的作用范围')
  return value
}
export function parseRow(row){
  const {sid,digest,spec,...item}=row
  const {_index,...clean}=JSON.parse(spec)
  return {...item,...deliveryInfo(row),spec:clean,aliases:_index?.aliases||[],scene:_index?.scene||'',summary:_index?.summary||'',source:_index?.source||'',sensitive:!!_index?.sensitive}
}
export function limits(items){
  const active=items.filter(r=>r.mode==='always'||r.mode==='once')
  const prompts=items.filter(r=>isPrompt(r)&&activeRow(r)&&r.policy!=='lazy')
  if(prompts.length&&(prompts.length+active.length>MAX_ACTIVE||[...prompts,...active].reduce((n,i)=>n+i.chars,0)>CONTEXT_LIMIT))
    return '直接发送的提示词与旧版启用项合计最多 '+MAX_ACTIVE+' 条、16,000 字符。请精简提示词或把长内容作为文档加入。'
  for(const scope of ['session','global','project'])if(items.filter(r=>r.scope===scope).length>MAX_SOURCES)return '每个范围最多关联 '+MAX_SOURCES+' 项资料'
  if(active.length>MAX_ACTIVE||active.reduce((n,i)=>n+i.chars,0)>CONTEXT_LIMIT)
    return '每次最多注入 '+MAX_ACTIVE+' 项、合计 '+CONTEXT_LIMIT.toLocaleString('en-US')+' 字符。请减少勾选或改用文档选段。'
  return ''
}
export function checkTotals(items){
  const err=limits(items)
  if(err)throw Error(err)
}
// Apply broad rules first. A local "linked" row deliberately overrides an
// inherited "always". Removing this local override reveals the default again.
function overlay(global,project,local,receipt){
  const result=new Map()
  for(const row of [...global,...project,...local]){
    const seen=row.scope!=='session'?receipt?.get(row.rev):null
    const lower=result.get(row.key)
    result.set(row.key,{...row,...seen?{status:seen.status,used:seen.used,...seen.status==='skipped'?{mode:'linked'}:{}}:{},
      ...lower?{overrides:lower.scope}:{}})
  }
  return annotate([...result.values()])
}
function group(items,key){
  const result=new Map()
  for(const item of items){
    const id=key(item)
    if(!result.has(id))result.set(id,[])
    result.get(id).push(item)
  }
  return result
}
// Metadata only. One batched read for sidebars with hundreds of conversations.
export function mergeContextCounts(db,byId,links){
  const fields="sid,key,rev,mode,status,chars,kind,CASE WHEN kind='prompt' THEN json_extract(spec,'$._index.policy') END AS policy"
  const defaults=group(db.prepare('SELECT '+fields+' FROM context_defaults').all().map(r=>({...r,scope:r.sid?'project':'global'})),r=>r.sid)
  const local=group(db.prepare('SELECT '+fields+' FROM context_sources').all().map(r=>({...r,scope:'session'})),r=>r.sid)
  const paused=new Set(db.prepare('SELECT sid FROM context_paused').all().map(r=>r.sid))
  const receipts=group(db.prepare('SELECT sid,rev,status FROM context_receipts').all(),r=>r.sid)
  const workspaces=new Map()
  if(defaults.size)for(const w of links?.ctx?.workspaceRegistry?.list?.()||[]){
    for(const id of w.sessionIds||[])workspaces.set(id,String(w.id))
  }
  const ids=new Set([...local.keys(),...workspaces.keys(),...paused])
  for(const sid of ids){
    const workspace=workspaces.get(sid)??(defaults.size?links?.library.sessionProject(sid):'')
    const seen=new Map((receipts.get(sid)||[]).map(r=>[r.rev,r]))
    const items=overlay(defaults.get('')||[],workspace&&defaults.get(workspace)||[],local.get(sid)||[],seen)
    if(!items.length&&!paused.has(sid))continue
    if(!byId.has(sid))byId.set(sid,{id:sid,count:0,titles:[],resources:0})
    Object.assign(byId.get(sid),{contexts:items.length,auto:items.filter(r=>r.mode==='auto'&&activeRow(r)).length,
      promptPending:items.filter(r=>isPrompt(r)&&r.policy==='once'&&activeRow(r)).length,retry:items.filter(r=>r.status==='retry').length,once:items.filter(r=>r.mode==='once').length,
      always:items.filter(r=>r.mode==='always').length,paused:paused.has(sid),skipped:items.filter(r=>r.status==='skipped').length,
      ...limits(items)?{overLimit:true}:{}})
  }
}
export class ContextLayers {
  constructor(links){this.links=links}
  get db(){return this.links.db}
  project(sid){return this.links.library.sessionProject(sid)||''}
  owner(sid,scope){
    validateScope(scope)
    if(scope==='session')return sid
    if(scope==='global')return ''
    const key=this.project(sid)
    if(!key)throw Error('此会话未关联工作区，无法设置项目默认值')
    return key
  }
  own(sid,scope='session'){
    const id=this.owner(sid,scope)
    const table=scope==='session'?'context_sources':'context_defaults'
    return this.db.prepare('SELECT * FROM '+table+' WHERE sid=? ORDER BY changed ASC,rowid ASC').all(id).map(r=>({...r,scope}))
  }
  rows(sid,scope='session'){
    const rows=this.own(sid,scope)
    if(scope!=='session'||!this.db.prepare('SELECT 1 FROM context_defaults LIMIT 1').get())return annotate(rows)
    const seen=new Map(this.db.prepare('SELECT rev,status,used FROM context_receipts WHERE sid=?').all(sid).map(r=>[r.rev,r]))
    return overlay(this.own(sid,'global'),this.project(sid)?this.own(sid,'project'):[],rows,seen)
  }
  match(sid,ref,scope='session'){
    const row=this.rows(sid,scope).find(r=>r.key===ref?.key&&r.rev===ref?.rev)
    if(!row)throw Error('关联资料已变化，请刷新后重新确认')
    return row
  }
  put(sid,scope,item,mode,previous,rearm=false){
    const id=this.owner(sid,scope)
    if(scope!=='session'&&(mode==='once'||['flow','chat'].includes(item.spec.type)))throw Error('聊天摘录、编排和下次用一次仅支持本会话')
    if(scope==='global'&&item.spec.type==='project'&&item.spec.relation==='current'&&!Object.hasOwn(item.spec,'start'))throw Error('当前项目不能设为全局默认，请使用项目默认')
    const table=scope==='session'?'context_sources':'context_defaults'
    const rev=randomUUID()
    const old=previous&&isPrompt(previous)?JSON.parse(previous.spec):null
    const keep=!rearm&&old&&mode==='auto'&&previous.policy===item.spec._index?.policy&&
      (previous.digest===item.digest||item.spec.type==='prompt'&&old.body===item.spec.body||
        item.spec._index?.promptStamp&&old._index?.promptStamp===item.spec._index.promptStamp)&&previous.status!=='skipped'
    if(keep)item.spec._index.delivery=deliveryKey(previous)
    if(previous?.scope===scope&&scope!=='session'){
      if(keep)this.db.prepare('UPDATE context_receipts SET rev=? WHERE rev=?').run(rev,previous.rev)
      else this.db.prepare('DELETE FROM context_receipts WHERE rev=?').run(previous.rev)
    }
    this.db.prepare('INSERT OR REPLACE INTO '+table+' VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(
      id,item.key,rev,item.title,item.kind,JSON.stringify(item.spec),item.digest,item.chars,mode,previous?.changed||Date.now(),
      keep&&scope==='session'?previous.status:'',keep&&scope==='session'?previous.used:0)
  }
  remove(sid,scope,row){
    if(row.scope!==scope)throw Error('继承项可在本会话设为仅保存，或前往对应默认范围解除')
    const table=scope==='session'?'context_sources':'context_defaults'
    this.db.prepare('DELETE FROM '+table+' WHERE sid=? AND key=? AND rev=?').run(this.owner(sid,scope),row.key,row.rev)
    if(scope!=='session')this.db.prepare('DELETE FROM context_receipts WHERE rev=?').run(row.rev)
  }
  mark(sid,row,status){
    if(row.scope==='session'){
      if(status==='skipped')this.db.prepare("UPDATE context_sources SET status='skipped',mode='linked',rev=? WHERE sid=? AND rev=?").run(randomUUID(),sid,row.rev)
      else if(status==='retry')this.db.prepare("UPDATE context_sources SET status='retry' WHERE sid=? AND rev=?").run(sid,row.rev)
      else this.db.prepare("UPDATE context_sources SET mode=CASE WHEN mode='once' THEN 'linked' ELSE mode END,rev=CASE WHEN mode='once' THEN ? ELSE rev END,status=?,used=? WHERE sid=? AND rev=? AND mode<>'linked'").run(randomUUID(),status,Date.now(),sid,row.rev)
    }else{
      this.db.prepare('INSERT OR REPLACE INTO context_receipts VALUES(?,?,?,?)').run(sid,row.rev,status,Date.now())
    }
  }
}
