import {realpath,stat} from 'node:fs/promises'
import path from 'node:path'
import {readProjectFile} from './projects.mjs'

const MAX_VIA=5,MAX_NOTE=1200,MAX_PATH=1024
const lineControls=/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u
const noteControls=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u
const relations={
  related:'当前项目与目标项目相关',
  depends:'当前项目依赖目标项目（上游）',
  consumer:'目标项目依赖当前项目（下游）',
  peer:'当前项目与目标项目并列协作',
  current:'目标项目是当前会话所在项目'
}
const joiners={related:' — ',depends:' → ',consumer:' ← ',peer:' — '}
const fixedRelations={
  related:'起点项目与目标项目相关',
  depends:'起点项目依赖目标项目（上游）',
  consumer:'目标项目依赖起点项目（下游）',
  peer:'起点项目与目标项目并列协作',
  current:'项目自身说明'
}
const shortRelations={related:'相关',depends:'上游依赖',consumer:'下游依赖',peer:'同级协作',current:'项目说明'}
const validLine=value=>typeof value==='string'&&value.isWellFormed()&&value.trim()&&!lineControls.test(value)
const validId=value=>validLine(value)&&value.length<=320
const validPath=value=>validLine(value)&&value.length<=MAX_PATH&&path.isAbsolute(value)&&
  (process.platform!=='win32'||/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(value))
const escapeMarkup=value=>value.replace(/[<>{}]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
const short=(value,limit)=>value.length>limit?value.slice(0,limit-1).toWellFormed()+'…':value
const directoryKey=directory=>process.platform==='win32'?directory.toLowerCase():directory

export function projectCatalog(links,sid){
  const selected=links.library.sessionProject(sid)
  const items=links.library.workspaces().filter(w=>validId(w.id)&&validPath(w.path)).map(w=>({
    id:w.id,
    name:(validLine(w.name)?w.name.trim():path.basename(w.path)||w.id).slice(0,120).toWellFormed(),
    path:w.path,
    current:w.id===selected
  }))
  return {current:items.find(w=>w.current)?.id||'',items}
}

async function availableDirectory(directory){
  try{
    const actual=await realpath(directory)
    if(validPath(actual)&&(await stat(actual)).isDirectory())return actual
  }catch{}
  throw Error('关联项目的工作区目录不可用，请重新选择')
}

export async function resolveProject(links,sid,input,signal){
  signal?.throwIfAborted()
  if(!input||typeof input!=='object'||Array.isArray(input)||input.type!=='project')throw Error('无效的关联项目来源')
  const {id,relation='related',via=[],note=''}=input
  if(!validId(id))throw Error('项目标识无效')
  if(typeof relation!=='string'||!Object.hasOwn(relations,relation))throw Error('未知的项目关系')
  if(!Array.isArray(via)||via.length>MAX_VIA||Array.from(via).some(value=>!validId(value)))throw Error('关联路径最多选择 '+MAX_VIA+' 个有效的中间项目')
  if(typeof note!=='string'||note.length>MAX_NOTE||!note.isWellFormed()||noteControls.test(note))throw Error('项目说明最多 '+MAX_NOTE+' 个字符，且不能含有控制字符')

  const {current,items}=projectCatalog(links,sid)
  const byId=new Map(items.map(item=>[item.id,item]))
  // Earlier versions used the destination session as the starting point. Preserve their
  // stored key and preview text until the chain is edited with an explicit start.
  const legacy=!Object.hasOwn(input,'start')
  const start=legacy?current:input.start
  if(start!==''&&!validId(start))throw Error('项目起点标识无效')
  if(relation==='current'&&(start!==id||via.length)){
    throw Error(legacy?'当前项目关系只能直接指向本会话所在的工作区':'项目自身说明只能包含同一个起点和目标项目')
  }
  const participants=[...via,id]
  if(start&&relation!=='current')participants.unshift(start)
  if(new Set(participants).size!==participants.length)throw Error('关联路径不能形成环路或重复经过同一项目')
  if(participants.some(key=>!byId.has(key)))throw Error('所选 DSH 项目已失效，请从已登记的工作区重新选择')

  // Resolve only the directories named as endpoints or intermediate projects.
  const entries=await Promise.all(participants.map(async key=>{
    const item=byId.get(key)
    return {...item,actual:await availableDirectory(item.path)}
  }))
  signal?.throwIfAborted()
  const directories=new Set(entries.map(w=>directoryKey(w.actual)))
  if(directories.size!==entries.length)throw Error('关联路径不能重复经过同一工作区目录')

  const target=entries.at(-1)
  const intermediate=entries.slice(-via.length-1,-1)
  const origin=start?entries[0]:null
  const title=escapeMarkup(target.name)
  const label=w=>'「'+escapeMarkup(w.name)+'」'
  const location=w=>escapeMarkup(w.path)+(w.path===w.actual?'':'（实际目录 '+escapeMarkup(w.actual)+'）')
  const text=note.replace(/\r\n?/g,'\n').trim()
  const originLabel=origin?label(origin):'未登记起点'
  const lines=['关系：'+(legacy?relations:fixedRelations)[relation]]
  if(relation!=='current')lines.push('路径：'+[legacy?'当前项目':originLabel,...intermediate.map(label),label(target)].join(joiners[relation]))
  if(!legacy&&origin&&relation!=='current')lines.push('起点项目：'+originLabel+' · '+location(origin))
  lines.push('目标项目：'+label(target)+' · '+location(target))
  for(const [index,item] of intermediate.entries())lines.push('中间项目 '+(index+1)+'：'+label(item)+' · '+location(item))
  if(text)lines.push('用户说明（引用）：'+escapeMarkup(JSON.stringify(text)))
  lines.push('按本轮任务需要，在当前权限允许的范围内使用 DSH 已有工具查看相关目录。')

  const summaryNames=relation==='current'?[target.name]:[legacy?'当前项目':origin?.name||'未登记起点',...intermediate.map(w=>w.name),target.name]
  const chain=summaryNames.map(name=>'「'+short(name,24)+'」').join(joiners[relation]||'')
  const description=text.replace(/\s+/gu,' ')
  const summary=shortRelations[relation]+' · '+chain+(description?' · '+short(description,72):'')
  const spec={type:'project',id,relation,via:[...via],note:text,...legacy?{}:{start}}
  return {spec,kind:'project',title,body:lines.join('\n'),category:'关联项目',summary}
}

const MAX_ANALYSIS_PROJECTS=64,MAX_SUGGESTIONS_PER_DIRECTION=12
const manifestFields=['dependencies','devDependencies','optionalDependencies','peerDependencies']
const packageName=/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i

async function dependencyManifest(project,signal){
  try{
    signal?.throwIfAborted()
    const root=await availableDirectory(project.path)
    const manifest=JSON.parse(await readProjectFile(root,'package.json'))
    signal?.throwIfAborted()
    if(!manifest||typeof manifest!=='object'||Array.isArray(manifest))return null
    const name=typeof manifest.name==='string'&&manifest.name.length<=214&&packageName.test(manifest.name)?manifest.name:''
    return {project,root,name,manifest}
  }catch{
    signal?.throwIfAborted()
    return null
  }
}

function matchesDeclaration(range,consumer,provider){
  if(typeof range!=='string'||!range.trim())return false
  const value=range.trim()
  if(/^(?:file|link):/.test(value)){
    const reference=value.slice(value.indexOf(':')+1)
    if(!reference||lineControls.test(reference))return false
    const resolved=directoryKey(path.resolve(consumer.root,reference))
    return resolved===directoryKey(provider.root)||resolved===directoryKey(path.resolve(provider.project.path))
  }
  // Registry ranges and workspace ranges refer to the declared package name.
  // Other protocols and aliases may refer to different code even with the same key.
  if(value.startsWith('workspace:'))return /^workspace:[~^*0-9<>=][^:/\\]*$/.test(value)
  return !/[:/\\]/.test(value)
}

function dependencyEdges(manifests){
  const owners=new Map()
  for(const item of manifests){
    if(item.name)owners.set(item.name,owners.has(item.name)?null:item)
  }
  const upstream=new Map(),downstream=new Map()
  for(const consumer of manifests){
    const providers=new Set()
    for(const field of manifestFields){
      const deps=consumer.manifest[field]
      if(!deps||typeof deps!=='object'||Array.isArray(deps))continue
      for(const [name,range] of Object.entries(deps)){
        const provider=owners.get(name)
        if(!provider||provider===consumer||providers.has(provider.project.id)||!matchesDeclaration(range,consumer,provider))continue
        const from=consumer.project,to=provider.project
        const evidence='「'+escapeMarkup(from.name)+'」的 package.json 在 '+field+' 声明 '+name+'（「'+escapeMarkup(to.name)+'」）'
        providers.add(to.id)
        if(!upstream.has(from.id))upstream.set(from.id,[])
        if(!downstream.has(to.id))downstream.set(to.id,[])
        upstream.get(from.id).push({id:to.id,evidence})
        downstream.get(to.id).push({id:from.id,evidence})
      }
    }
  }
  return {upstream,downstream}
}

function suggestChains(start,relation,edges){
  const items=[]
  const pending=[{ids:[start],evidence:[]}]
  for(const chain of pending){
    for(const edge of edges.get(chain.ids.at(-1))||[]){
      if(chain.ids.includes(edge.id))continue
      const evidence=[...chain.evidence,edge.evidence]
      const via=chain.ids.slice(1)
      const spec={type:'project',start,id:edge.id,relation,via,note:''}
      items.push({spec,evidence})
      if(items.length>=MAX_SUGGESTIONS_PER_DIRECTION)return items
      if(via.length<MAX_VIA)pending.push({ids:[...chain.ids,edge.id],evidence})
    }
  }
  return items
}

export async function projectSuggestions(links,sid,input,signal){
  signal?.throwIfAborted()
  const start=input?.start
  if(!validId(start))throw Error('请先选择已登记的起点工作区')
  const {items}=projectCatalog(links,sid)
  const origin=items.find(item=>item.id===start)
  if(!origin)throw Error('起点工作区已失效，请重新选择')
  const workspaces=[origin,...items.filter(item=>item.id!==start)].slice(0,MAX_ANALYSIS_PROJECTS)
  const manifests=[]
  for(let index=0;index<workspaces.length;index+=6){
    const batch=await Promise.all(workspaces.slice(index,index+6).map(project=>dependencyManifest(project,signal)))
    manifests.push(...batch.filter(Boolean))
  }
  signal?.throwIfAborted()
  const {upstream,downstream}=dependencyEdges(manifests)
  const suggestions=[...suggestChains(start,'depends',upstream),...suggestChains(start,'consumer',downstream)]
  suggestions.sort((a,b)=>a.spec.via.length-b.spec.via.length)
  return {items:suggestions,scanned:workspaces.length,total:items.length}
}
