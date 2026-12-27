// Shared between the DSH panel and its owner-only library service.
export const LIB_KINDS={prompt:'提示词',skill:'Skill',project:'关联项目',doc:'文档',clip:'聊天片段',bundle:'上下文组合'}
export const LIB_BASE_CATEGORIES=['接口文档','开发规范','联调记录','技术方案']
export const MAX_BODY=360000
export const MAX_QUOTE=64000
export const MAX_PICKS=32
export const TITLE_LIMIT=90
export const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key)
export function libraryError(message){throw Error(message)}
export function cleanCategory(value){
  if(typeof value!=='string')throw Error('分类需要文本')
  if(!value.trim())return ''
  const parts=value.replaceAll('／','/').split('/').map(p=>p.trim())
  if(parts[0]==='@none')throw Error('请使用其他分类名称，@none 已保留给未分类筛选')
  if(parts.some(p=>!p||p.length>40||p==='.'||p==='..'||/[\x00-\x1f\\]/.test(p))||parts.length>6)throw Error('分类用 / 分隔，最多六层，每层 1 至 40 字')
  return parts.join('/')
}
export function includeParents(categories){
  const result=new Set()
  for(const raw of categories){
    const path=cleanCategory(raw)
    if(!path)continue
    const parts=path.split('/')
    for(let i=1;i<=parts.length;i++)result.add(parts.slice(0,i).join('/'))
  }
  return [...result].sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true}))
}
export const isUnder=(path,category)=>path===category||!!category&&path?.startsWith(category+'/')
export const collapse=t=>String(t??'').replace(/\s+/g,' ').trim()
export const shortened=(t,n=70)=>{const text=collapse(t);return text.length>n?text.slice(0,n-1)+'…':text}
export const autoTitle=(t,fallback='未命名')=>shortened(String(t??'').split(/\r?\n/).find(l=>l.trim())?.replace(/^\s*(?:#{1,6}|[-*])\s*/,''),36)||fallback
export const normalized=t=>String(t??'').normalize('NFKC').toLocaleLowerCase('zh-CN').replace(/\s+/g,' ').trim()
export function cleanTags(value){
  const items=Array.isArray(value)?value:String(value||'').split(/[，,、\n]/)
  if(items.some(t=>typeof t!=='string'||t.length>50))throw Error('每个搜索别名最多 50 字')
  const result=[...new Set(items.map(s=>s.trim()).filter(Boolean))]
  if(result.length>24)throw Error('每项最多 24 个别名')
  return result
}
export function paragraphs(text){
  const parts=String(text??'').replaceAll('\r\n','\n').trim().split(/\n[ \t]*\n+|(?=^#{1,5} )/gm).filter(p=>p.trim())
  const result=[]
  let heading=''
  for(const part of parts){
    let s=part.trim()
    if(/^#{1,5} [^\n]*$/.test(s)&&!heading){heading=s;continue}
    if(heading){s=heading+'\n'+s;heading=''}
    while(s.length>3000){
      let end=s.lastIndexOf('\n',3000)
      if(end<800)end=3000
      if(/[\uD800-\uDBFF]/.test(s[end-1]))end--
      result.push(s.slice(0,end));s=s.slice(end).trimStart()
    }
    if(s)result.push(s)
  }
  if(heading)result.push(heading)
  return result
}
export function words(q){return normalized(q).split(' ').filter(Boolean).slice(0,12)}
export function rank(item,terms,content){
  let score=0
  const title=normalized(item.title),tags=normalized((item.tags||[]).join(' ')),category=normalized(item.category),type=normalized(LIB_KINDS[item.kind])
  for(const term of terms){
    if(title===term)score+=100
    else if(title.startsWith(term))score+=60
    else if(title.includes(term))score+=45
    else if(tags.includes(term))score+=33
    else if(category.includes(term)||type.includes(term))score+=18
    else if(content.includes(term))score+=10
    else return -1
  }
  return score
}
export function excerpt(body,terms,max=86){
  const text=collapse(body)
  const simple=normalized(text)
  const hit=terms.map(term=>simple.indexOf(term)).find(i=>i>=0)
  const start=Math.max(0,(hit||0)-18)
  return (start?'…':'')+text.slice(start,start+max)+(text.length>start+max?'…':'')
}
export function sourceLabel(s){
  if(!s)return ''
  if(s.format==='link')return '聊天链接'
  if(s.format==='attachment')return '聊天附件'
  if(s.format==='file')return '项目文档'
  if(s.format==='document')return '聊天文档'
  return s.type==='message'?(s.role==='user'?'我的消息':'DSH 回复'):s.type==='selection'?'选中文字':s.type==='draft'?'会话草稿':
    s.type==='file'?'本地文件':s.type==='skill'?'DSH 技能':s.type==='workspace'?'DSH 工作区':s.type==='flow'?'工作流':''
}
export function singleContent(item){
  const text=String(item.body||'').trim()
  if(!text)throw Error('该资源没有可用内容')
  if(item.kind==='skill')return '请在本次任务中遵循「'+item.title+'」的技能说明。\n'+text
  if(item.kind==='project')return '关联项目「'+item.title+'」\n'+text
  if(item.kind==='doc'||item.kind==='clip')return '【'+LIB_KINDS[item.kind]+' · '+item.title+'】\n'+text
  return text
}
export function combineContent(items){
  if(!items.length)throw Error('请至少选一项资源')
  if(items.length>MAX_PICKS)throw Error('一次最多组合 '+MAX_PICKS+' 项')
  let result=''
  for(const item of items){
    const part=singleContent(item)
    const prefix=items.length>1&&item.kind==='prompt'?'【提示词 · '+item.title+'】\n':''
    result+=(result?'\n\n':'')+prefix+part
    if(result.length>MAX_QUOTE)throw Error('本次内容超过 64,000 字符，请改用文档选段或减少引用')
  }
  return result
}
// Only named, explicit placeholders are expanded. Literal code and DSH templates are preserved.
export function fieldsOf(text){
  return [...new Set([...text.matchAll(/\{\{\s*填入[：:]\s*([^{}\n]{1,36}?)\s*\}\}/gu)].map(m=>m[1].trim()).filter(Boolean))]
}
export function fillFields(text,values){
  return text.replace(/\{\{\s*填入[：:]\s*([^{}\n]{1,36}?)\s*\}\}/gu,(_,key)=>{
    const answer=own(values,key.trim())?String(values[key.trim()]??'').trim():''
    if(!answer)throw Error('请填写「'+key.trim()+'」')
    return answer
  })
}
export function pickKey(p){
  return p.id+(p.section!=null?':'+p.section+':'+(p.stamp||p.version):'')
}
export function isSensitive(s){
  return /(?:BEGIN [A-Z ]*PRIVATE KEY|(?:authorization|password|api[-_]?key|access[-_]?token|secret|cookie)\s*["']?\s*[:=]\s*["']?[^\s"']{5,}|(?:sk-|ghp_|github_pat_)[a-zA-Z0-9_-]{12,})/i.test(s)
}
export function typedResource(kind,title,body,extra={}){
  return {kind,title:title||autoTitle(body),body:body||'',tags:[],category:'',...extra}
}
