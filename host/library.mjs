import {randomUUID,createHash} from 'node:crypto'
import {mkdir} from 'node:fs/promises'
import path from 'node:path'
import {cleanCategory,includeParents,cleanTags,isUnder,words,normalized,rank,excerpt,LIB_KINDS,MAX_BODY,MAX_PICKS,TITLE_LIMIT,LIB_BASE_CATEGORIES,combineContent,paragraphs,pickKey,shortened,own} from '../shared/library.mjs'
import {plain} from '../shared/template.mjs'
import {decodeImport} from './library-import.mjs'

const copy=value=>structuredClone(value)
const okText=(raw,limit,field,empty=false)=>{
  if(typeof raw!=='string'||raw.includes('\0')||(!empty&&!raw.trim())||raw.length>limit)throw Error(field+'应为'+(empty?'不超过':'1 至 ')+limit+' 字的文本')
  return field==='正文'?raw:raw.trim()
}
const idOf=id=>{
  if(typeof id!=='string'||!/^r-[a-f0-9-]{36}$/.test(id))throw Error('无效的收藏标识')
  return id
}
const sidOf=v=>okText(v,320,'会话标识')
const now=()=>Date.now()
const json=JSON.stringify
function origin(input) {
  if(!input)return undefined
  if(!plain(input)||!['draft','skill','message','selection','file','workspace','flow'].includes(input.type))throw Error('资源来源无效')
  const s={type:input.type}
  for(const k of ['sessionId','messageId','workspace','role','name','provider','revision','flow','project','artifact','format','turn']){
    if(input[k])s[k]=okText(input[k],400,'来源字段')
  }
  return s
}
function meta(row){
  const {content,searchable,...rest}=row
  return {...rest,tags:JSON.parse(row.tags),source:row.source?JSON.parse(row.source):null,
    pins:JSON.parse(row.pins),archived:!!row.archived}
}
function unfold(row){
  const item=meta(row)
  const content=JSON.parse(row.content)
  return {...item,...content}
}
const metadata='id,kind,title,category,tags,source,pins,created,updated,version,archived,used,uses,preview,chars,stamp'
const stampOf=(kind,title,body)=>createHash('sha256').update(json([kind,title,body])).digest('hex').slice(0,24)
const releaseRows='SELECT '+metadata+',content FROM resources'
export class Library {
  constructor(store,adapter,ctx){
    this.store=store
    this.adapter=adapter
    this.ctx=ctx
    this.directory=path.join(store.root,'favorites')
    this.closed=false
  }
  async open(){
    if(this.closed)throw Error('资源库已关闭')
    if(this.db)return this.db
    this.opening??=this.connect().catch(e=>{this.opening=undefined;throw e})
    return this.opening
  }
  async connect(){
    const {DatabaseSync}=await import('node:sqlite')
    await mkdir(this.directory,{recursive:true,mode:0o700})
    if(this.closed)throw Error('资源库已关闭')
    const db=new DatabaseSync(path.join(this.directory,'library.sqlite'))
    try{
      db.exec('PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;')
      db.exec('CREATE TABLE IF NOT EXISTS resources (id TEXT PRIMARY KEY,kind TEXT NOT NULL,title TEXT NOT NULL,category TEXT NOT NULL,tags TEXT NOT NULL,source TEXT,pins TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL,version INTEGER NOT NULL,archived INTEGER NOT NULL,used INTEGER NOT NULL,uses INTEGER NOT NULL,preview TEXT NOT NULL,chars INTEGER NOT NULL,content TEXT NOT NULL,searchable TEXT NOT NULL); CREATE INDEX IF NOT EXISTS recent ON resources(archived, used DESC); CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK (id=1),rev INTEGER NOT NULL,folders TEXT NOT NULL);')
      db.exec('BEGIN IMMEDIATE')
      db.exec("CREATE INDEX IF NOT EXISTS knowledge_length ON resources(chars,archived) WHERE kind='doc'")
      if(!db.prepare('PRAGMA table_info(resources)').all().some(c=>c.name==='stamp')){
        db.exec("ALTER TABLE resources ADD COLUMN stamp TEXT NOT NULL DEFAULT ''")
        const update=db.prepare('UPDATE resources SET stamp=? WHERE id=?')
        for(const row of db.prepare('SELECT id,kind,title,content FROM resources').all())update.run(stampOf(row.kind,row.title,JSON.parse(row.content).body),row.id)
      }
      db.prepare('INSERT OR IGNORE INTO state VALUES(1,0,?)').run(json(LIB_BASE_CATEGORIES))
      db.exec('COMMIT')
      this.db=db
      return db
    }catch(e){db.close();throw e}
  }
  async close(){
    this.closed=true
    await this.opening?.catch(()=>{})
    this.db?.close();this.db=null
  }
  change(operation){
    this.db.exec('BEGIN IMMEDIATE')
    try{
      const result=operation()
      this.db.exec('UPDATE state SET rev=rev+1 WHERE id=1; COMMIT')
      return result
    }catch(e){this.db.exec('ROLLBACK');throw e}
  }
  state(){return this.db.prepare('SELECT rev, folders FROM state WHERE id=1').get()}
  folders(){return JSON.parse(this.state().folders)}
  putFolders(paths){
    const values=includeParents(paths)
    if(values.length>600)throw Error('分类数量超过 600')
    this.db.prepare('UPDATE state SET folders=? WHERE id=1').run(json(values))
  }
  workspaces(){
    const roots=this.adapter.rootsNow()
    const workspaces=new Map()
    for(const w of roots)if(!workspaces.has(String(w.id)))workspaces.set(String(w.id),{id:String(w.id),name:String(w.title||path.basename(w.path)),path:w.path})
    return [...workspaces.values()]
  }
  sessionProject(sessionId){
    const list=this.workspaces()
    if(!this.ctx)return list[0]?.id||''
    if(!sessionId)return ''
    const w=this.ctx.workspaceRegistry?.list?.().find(x=>x.sessionIds?.includes(sessionId))
    if(w)return String(w.id)
    const cwd=this.ctx.sessions?.get?.(sessionId)?.header?.cwd||this.ctx.agents?.get?.(sessionId)?.session?.header?.cwd
    return list.find(x=>x.path===cwd)?.id||''
  }
  checkWorkspace(id){
    if(!id||!this.workspaces().some(w=>w.id===id))throw Error('请先选择已登记的 DSH 工作区')
    return id
  }
  pinSet(pins,existing=[]){
    if(!Array.isArray(pins)||pins.length>250)throw Error('固定项目列表无效')
    const known=new Set([...this.workspaces().map(w=>w.id),...existing])
    if(pins.some(p=>typeof p!=='string'||!known.has(p)))throw Error('目标工作区已失效，请刷新')
    return [...new Set(pins)]
  }
  read(id,archived=false){
    const raw=this.db.prepare(releaseRows+' WHERE id=?').get(idOf(id))
    if(!raw||raw.archived&&!archived)throw Error('该收藏不存在或已移至回收站')
    return unfold(raw)
  }
  resolve(picks){
    if(!Array.isArray(picks)||!picks.length||picks.length>MAX_PICKS)throw Error('请选取 1 至 '+MAX_PICKS+' 个资源')
    const out=[],seen=new Set()
    for(const pick of picks){
      if(!plain(pick))throw Error('无效的资源引用')
      const row=this.read(pick.id)
      if(pick.stamp?pick.stamp!==row.stamp:pick.version!=null&&row.version!==pick.version)throw Error('「'+row.title+'」已经更新，请重新选择')
      const key=pickKey(pick)
      if(seen.has(key))continue
      seen.add(key)
      if(pick.section!=null){
        if(row.kind!=='doc'||!Number.isInteger(pick.section)||pick.section<0||!pick.stamp&&pick.version!==row.version)throw Error('段落选择无效，请重新预览')
        const part=paragraphs(row.body)[pick.section]
        if(!part)throw Error('原文段落已改变')
        out.push({...row,title:row.title+' · 第 '+(pick.section+1)+' 段',body:part,section:pick.section})
      }else out.push(row)
    }
    return out
  }
  prepare(picks,raw=false){
    const parts=this.resolve(picks)
    const text=raw&&parts.length===1?parts[0].body:combineContent(parts)
    if(text.length>64000)throw Error('本次内容超过 64,000 字符，请改用文档选段')
    return {text,title:parts.length===1?parts[0].title:'组合引用 · '+parts.length+' 项',
      items:parts.map(({id,version,stamp,title,kind,section})=>({id,version,stamp,title,kind,section}))}
  }
  save(input){
    if(!plain(input)||!own(LIB_KINDS,input.kind))throw Error('请选择资源类型')
    const prior=input.id?this.read(input.id):null
    if(prior&&(input.version!==prior.version||prior.kind!==input.kind))throw Error('收藏已在其他窗口更新，或类型不匹配。请刷新后再编辑')
    const id=prior?.id||'r-'+randomUUID()
    const title=okText(input.title,TITLE_LIMIT,'名称')
    const category=cleanCategory(input.category??'')
    const tags=cleanTags(input.tags||[])
    const source=origin(input.source)
    const pins=this.pinSet(input.pins??prior?.pins??[],prior?.pins)
    const kind=input.kind
    const content={}
    if(kind==='bundle'){
      if(input.picks){
        const selected=this.resolve(input.picks)
        if(selected.some(x=>x.kind==='bundle'))throw Error('组合不能嵌套其他组合，请选择单项')
        content.members=selected.map(({id,kind,title,body,version,stamp,section})=>({id,kind,title,body,version,stamp,...(section==null?{}:{section})}))
      }else if(prior){
        content.members=copy(prior.members)
      }else throw Error('请选择要保存的组合成员')
      if(input.appendPicks){
        const more=this.resolve(input.appendPicks)
        let added=0
        for(const {id,kind,title,body,version,stamp,section} of more){
          if(kind==='bundle')throw Error('组合不能嵌套其他组合')
          const next={id,kind,title,body,version,stamp,...(section==null?{}:{section})}
          const old=content.members.findIndex(m=>m.id===id&&m.section===section)
          if(old<0){content.members.push(next);added++}
          else if(content.members[old].body!==body||content.members[old].title!==title){
            if(input.updateSnapshot!==true)throw Error('组合中有同名旧版，请确认更新快照')
            content.members[old]=next;added++
          }
        }
        if(!added)throw Error('所选内容已在该组合中，无需重复添加')
      }
      if(input.order){
        const used=new Set(input.order)
        if(!Array.isArray(input.order)||used.size!==input.order.length||input.order.some(n=>!Number.isInteger(n)||!content.members[n]))throw Error('组合排序无效')
        content.members=input.order.map(i=>content.members[i])
      }
      content.body=combineContent(content.members)
    }else{
      content.body=okText(input.body,MAX_BODY,'正文')
    }
    if(kind==='project'&&input.target){
      if(prior?.target!==input.target)this.checkWorkspace(input.target)
      content.target=input.target
    }
    const version=(prior?.version||0)+1,time=now()
    if(category&&!this.folders().includes(category))this.putFolders([...this.folders(),category])
    const data=[id,kind,title,category,json(tags),source?json(source):null,json(pins),prior?.created||time,time,version,0,prior?.used||0,prior?.uses||0,
      shortened(content.body,94),content.body.length,json(content),normalized(content.body),stampOf(kind,title,content.body)]
    this.db.prepare('INSERT OR REPLACE INTO resources VALUES('+data.map(()=>'?').join(',')+')').run(...data)
    return meta(this.db.prepare('SELECT '+metadata+' FROM resources WHERE id=?').get(id))
  }
  query(params){
    const projects=this.workspaces(),active=this.sessionProject(params.sessionId)
    const project=projects.some(x=>x.id===params.workspace)?params.workspace:active
    const q=words(String(params.q||'').slice(0,300))
    const kind=params.kind||'all'
    const filter=params.filter||'all'
    const cat=params.category||''
    const limit=Math.max(1,Math.min(100,Number(params.limit)||30))
    const offset=Math.max(0,Math.floor(Number(params.offset)||0))
    // Search the normalized text in SQLite. Only snippets from the selected page are decoded in JS.
    const terms=q.map((_,i)=>'instr(searchable,?) AS hit'+i)
    const rows=this.db.prepare('SELECT '+[metadata,...terms].join(',')+' FROM resources WHERE archived=? ORDER BY updated DESC,rowid DESC').all(...q,filter==='trash'?1:0)
    const counts={},matched=[]
    for(const row of rows){
      const item=meta(row),pinned=!!project&&item.pins.includes(project)
      const bodyTerms=[]
      for(let i=0;i<q.length;i++){
        if(item['hit'+i]>0)bodyTerms.push(q[i])
        delete item['hit'+i]
      }
      if(filter==='pinned'&&!pinned||filter==='recent'&&!item.used||filter==='knowledge'&&!item.source?.artifact)continue
      if(cat==='@none'?!!item.category:cat&&!isUnder(item.category,cat))continue
      let score=0
      if(q.length){
        score=rank(item,q,bodyTerms.join(' '))
        if(score<0)continue
        if(bodyTerms.length)item.match=bodyTerms[0]
      }
      counts[item.kind]=(counts[item.kind]||0)+1
      if(kind!=='all'&&item.kind!==kind)continue
      matched.push({...item,pinned,score})
    }
    matched.sort((a,b)=>b.score-a.score||(filter==='recent'?b.used-a.used:Number(b.pinned)-Number(a.pinned)||b.used-a.used)||b.updated-a.updated)
    const saved=this.state(),items=matched.slice(offset,offset+limit)
    if(q.length){
      const snippet=this.db.prepare('SELECT substr(searchable,max(instr(searchable,?)-20,1),105) AS preview FROM resources WHERE id=?')
      for(const item of items)if(item.match){
        if(!normalized(item.preview).includes(item.match))item.preview='…'+snippet.get(item.match,item.id).preview+'…'
        delete item.match
      }
    }
    return {items,total:matched.length,counts,rev:saved.rev,folders:JSON.parse(saved.folders),workspace:project,active,projects}
  }
  categories({op,path:original,to,revision}){
    if(revision!==this.state().rev)throw Error('收藏库已更新，请刷新后重试')
    const folder=cleanCategory(original)
    if(!folder)throw Error('请填写分类名称')
    const folders=this.folders()
    if(op==='create'){
      if(folders.includes(folder))throw Error('分类已存在')
      this.putFolders([...folders,folder]);return folder
    }
    if(!folders.includes(folder))throw Error('分类不存在')
    const affected=this.db.prepare('SELECT id,category FROM resources').all().filter(row=>isUnder(row.category,folder))
    if(op==='remove'){
      if(affected.length||folders.some(c=>c!==folder&&isUnder(c,folder)))throw Error('请先移动分类中的资源（含回收站）和子分类')
      this.putFolders(folders.filter(c=>c!==folder));return ''
    }
    if(op!=='rename')throw Error('分类操作无效')
    const target=cleanCategory(to)
    if(!target||target===folder||isUnder(target,folder)||folders.includes(target))throw Error('请使用一个不同且未占用的分类路径')
    const move=c=>isUnder(c,folder)?target+c.slice(folder.length):c
    this.putFolders(folders.map(move))
    const stmt=this.db.prepare('UPDATE resources SET category=?,version=version+1,updated=? WHERE id=?')
    for(const row of affected)stmt.run(move(row.category),now(),row.id)
    return target
  }
  async message({sessionId,messageId,role}){
    const get=this.ctx?.sessionQuery
    if(!get?.readSession)throw Error('需要在 DSH 聊天中选择一条消息')
    const {events}=await get.readSession(sidOf(sessionId))
    sidOf(messageId)
    for(const e of events){
      const user=e.type==='user/message'&&e.data?.source?.kind==='user'
      const assistant=e.type==='assistant/message'&&!e.data?.interrupted
      if(!user&&!assistant)continue
      const data=user?e.data:e.data.message
      if(data.id!==messageId||role!==(user?'user':'assistant'))continue
      const text=(data.content||[]).filter(b=>b.type==='text').map(b=>b.text).join('\n')
      if(!text.trim())throw Error('此消息没有可收藏的文字')
      if(text.length>MAX_BODY)throw Error('消息过长，请选中需要的段落再收藏')
      return {text,source:{type:'message',role,sessionId,messageId,workspace:this.sessionProject(sessionId)}}
    }
    throw Error('找不到指定消息，请选中文字收藏')
  }
  async resources({workspace,flow},signal){
    const all=this.workspaces()
    if(flow){
      const {document}=await this.store.get(flow)
      return {blocks:document.blocks.map(b=>({id:b.id,title:b.title,body:b.body})),skills:document.skills.map(s=>({id:s.id,title:s.name,body:s.body})),
        projects:document.projects.map(p=>({id:p.id,title:p.name,body:[p.rule,p.depends?.length?'上游项目 '+p.depends.join('、'):'',p.files?.length?'参考文件 '+p.files.join('、'):''].filter(Boolean).join('\n')||p.name}))}
    }
    const hit=all.find(x=>x.id===workspace)
    if(!hit)throw Error('请先选择来源工作区')
    const data=await this.adapter.inventory({projects:[{id:'source',root:hit.path}]})
    signal.throwIfAborted()
    return data.skills.filter(s=>s.available!==false).map(s=>({id:s.id,name:s.name,description:s.description,provider:s.provider,source:s.source}))
  }
  async call(method,q,signal){
    await this.open();signal.throwIfAborted()
    if(method==='query')return this.query(q)
    if(method==='revision')return this.state().rev
    if(method==='read')return this.read(q.id,!!q.archived)
    if(method==='prepare')return this.prepare(q.picks,q.raw===true)
    if(method==='message')return this.message(q)
    if(method==='resources')return this.resources(q,signal)
    if(method==='skill'){
      this.checkWorkspace(q.workspace)
      const selected=this.workspaces().find(w=>w.id===q.workspace)
      return this.adapter.skill(q.id,{root:selected.path},signal)
    }
    if(method==='decode')return decodeImport(q,signal)
    return this.change(()=>{
      if(method==='save'){
        const saved=this.save(q.item)
        if(q.bundle){
          const parent=this.read(q.bundle.id)
          if(parent.kind!=='bundle'||parent.version!==q.bundle.version||q.item.id)throw Error('目标组合已更新，请重新选择')
          this.save({...parent,appendPicks:[{id:saved.id,version:saved.version}]})
        }
        return saved
      }
      if(method==='category')return this.categories(q)
      if(method==='used'){
        const stmt=this.db.prepare('UPDATE resources SET used=?,uses=uses+1 WHERE id=? AND archived=0')
        for(const id of new Set((q.ids||[]).slice(0,MAX_PICKS)))stmt.run(now(),idOf(id))
        return true
      }
      if(method==='pin'){
        const item=this.read(q.id)
        if(item.version!==q.version)throw Error('资源已变化，请刷新后重试')
        const workspace=this.checkWorkspace(q.workspace)
        const pins=new Set(item.pins)
        if(q.on)pins.add(workspace);else pins.delete(workspace)
        this.db.prepare('UPDATE resources SET pins=?,version=version+1 WHERE id=?').run(json([...pins]),item.id)
        return {id:item.id,version:item.version+1,pins:[...pins]}
      }
      if(method==='archive'||method==='restore'||method==='purge'){
        const item=this.read(q.id,true)
        if(item.version!==q.version)throw Error('资源已变化，请刷新后重试')
        if(method==='purge'){
          if(!item.archived||q.confirmTitle!==item.title)throw Error('请在回收站确认要彻底删除的收藏')
          this.db.prepare('DELETE FROM resources WHERE id=?').run(item.id)
        }else this.db.prepare('UPDATE resources SET archived=?,version=version+1,updated=? WHERE id=?').run(method==='archive'?1:0,now(),item.id)
        return true
      }
      throw Error('不支持的收藏操作')
    })
  }
}
